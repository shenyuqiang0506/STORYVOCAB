import 'package:material_ui/material_ui.dart';

import '../../app/theme.dart';
import '../../core/models/vocabulary.dart';
import '../../core/utils/word_utils.dart';
import '../learning/flash_page.dart';
import '../learning/learning_scope.dart';
import 'exam_models.dart';
import 'exam_widgets.dart';

class PaperWordsPage extends StatefulWidget {
  const PaperWordsPage({
    super.key,
    this.paper,
    this.queue = false,
    this.privateLibrary = false,
    this.exam = '',
  });
  final Paper? paper;
  final bool queue, privateLibrary;
  final String exam;
  @override
  State<PaperWordsPage> createState() => _PaperWordsPageState();
}

class _PaperWordsPageState extends State<PaperWordsPage> {
  late String _scope = widget.queue
      ? 'queue'
      : widget.paper?.library ?? (widget.privateLibrary ? 'private' : 'public');
  bool get _queue => _scope == 'queue';
  bool _busy = false;
  int _reload = 0;
  final _selected = <PaperWord>{};
  late PaperFilter _filter = (
    exam: widget.exam,
    year: null,
    kind: '',
    query: '',
  );

  String? _examFor(Iterable<PaperWord> words) {
    if (widget.paper != null) return widget.paper!.exam;
    if (_filter.exam.isNotEmpty) return _filter.exam;
    final ids = {
      for (final word in words)
        for (final stat in word.stats) stat['exam'],
    };
    return ids.length == 1 ? ids.single as String? : null;
  }

  Map<String, String> _status = {};
  String _query = '', _category = 'all', _state = '';
  Set<String>? _familiar;

  Future<void> _chooseCategory(String value) async {
    if (_busy) return;
    if (value != 'new' || _familiar != null) {
      setState(() => _category = value);
      return;
    }
    setState(() => _busy = true);
    try {
      _familiar = await LearningScope.of(context).api.exams.familiarWords();
      _category = value;
    } catch (_) {
      if (mounted) notifyLearner(context, '未能读取掌握度，点「生词候选」重试。');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  bool _matches(PaperWord word) {
    final status = _status[word.word] ?? '未知';
    if (_state.isNotEmpty && _state != status) return false;
    final matches = switch (_category) {
      'new' =>
        status == '未学' ||
            status == '未知' &&
                _familiar != null &&
                !_familiar!.contains(normalizeWord(word.word)),
      'selected' => _selected.contains(word),
      'pending' => word.pending > 0,
      'wrong' => word.wrong > 0,
      _ => true,
    };
    return matches &&
        (_query.isEmpty ||
            word.word.contains(_query) ||
            word.meaning.contains(_query) ||
            word.forms.any((s) => s.contains(_query)));
  }

  static const _limit = 1000;

  Widget _groupAction(List<PaperWord> visible, {int count = _limit}) {
    final batch = visible.take(count);
    final remove = batch.every(_selected.contains);
    return TextButton(
      onPressed: _busy
          ? null
          : () {
              if (!remove && {..._selected, ...batch}.length > _limit) {
                notifyLearner(context, '最多选择 $_limit 个词，请先清空或调整已选词。');
                return;
              }
              setState(() {
                if (remove) {
                  _selected.removeAll(batch);
                } else {
                  _selected.addAll(batch);
                }
              });
            },
      child: Text(
        visible.length > count
            ? '${remove ? '取消' : '选'}前 $count 词'
            : remove
            ? '取消本组'
            : '全选本组',
      ),
    );
  }

  void _reset() {
    _selected.clear();
    _status = {};
    _state = '';
    _familiar = null;
    _query = '';
    _category = 'all';
    _reload++;
  }

  Future<void> _changeQueue() async {
    final words = _selected.toList();
    if (_queue &&
        !await examConfirm(
          context,
          '移除 ${words.length} 个词？',
          '会移除这些词的全部试卷来源，保留成绩。',
          '移除',
        )) {
      return;
    }
    if (!mounted || _busy) return;
    setState(() => _busy = true);
    try {
      await LearningScope.of(context).api.exams.queue(words, remove: _queue);
      if (mounted) {
        notifyLearner(context, _queue ? '已移出复练清单' : '已加入复练清单');
        setState(_reset);
      }
    } catch (e) {
      if (mounted) notifyLearner(context, learningError(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _lookup(List<PaperWord> words) async {
    if (!await examConfirm(
      context,
      '查询墨墨学习状态？',
      '查询当前词表的 ${words.length} 个词。仅发送单词和词形，不含试卷名称、题号和原句。',
      '查询',
    )) {
      return;
    }
    if (!mounted || _busy) return;
    setState(() => _busy = true);
    try {
      _status = await LearningScope.of(context).api.exams.statuses(words);
    } catch (e) {
      if (mounted) notifyLearner(context, learningError(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _flash() async {
    if (_busy || ModalRoute.isCurrentOf(context) != true) return;
    final list = _selected.take(10).toList();
    await Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => FlashPage(
          words: list.map((w) => w.word).toList(),
          sources: list.map((w) => w.ref).toList(),
          exam: _examFor(list),
        ),
      ),
    );
    if (mounted && _familiar != null) {
      _familiar = null;
      if (_category == 'new') await _chooseCategory('new');
    }
  }

  @override
  Widget build(BuildContext context) {
    final scope = LearningScope.of(context);
    final api = scope.api.exams;
    final one = widget.paper != null;
    return Scaffold(
      appBar: AppBar(
        title: Text(
          one
              ? '本卷词频'
              : _queue
              ? '复练清单'
              : '真题词频',
        ),
        actions: [
          if (one)
            IconButton(
              tooltip: '复练清单',
              onPressed: () => Navigator.push(
                context,
                MaterialPageRoute(
                  builder: (_) => const PaperWordsPage(queue: true),
                ),
              ),
              icon: const Icon(Icons.playlist_play),
            ),
          IconButton(
            tooltip: '刷新词频',
            onPressed: _busy ? null : () => setState(_reset),
            icon: const Icon(Icons.refresh),
          ),
        ],
      ),
      bottomNavigationBar:
          _selected.isEmpty || MediaQuery.viewInsetsOf(context).bottom > 0
          ? null
          : SafeArea(
              child: Padding(
                padding: const EdgeInsets.all(14),
                child: Row(
                  children: [
                    if (scope.returnWords case final send?)
                      TextButton(
                        style: TextButton.styleFrom(
                          padding: const EdgeInsets.symmetric(horizontal: 6),
                        ),
                        onPressed: _busy
                            ? null
                            : () => send([
                                for (final word in _selected)
                                  VocabularyEntry(
                                    word: word.word,
                                    meaning: word.meaning,
                                  ),
                              ], exam: _examFor(_selected)),
                        child: const Text('带回选词'),
                      ),
                    if (_queue)
                      IconButton(
                        tooltip: '移出清单',
                        onPressed: _busy ? null : _changeQueue,
                        icon: const Icon(Icons.playlist_remove),
                      ),
                    Expanded(
                      child: ElevatedButton(
                        onPressed: _busy
                            ? null
                            : _queue
                            ? _flash
                            : _changeQueue,
                        child: Text(
                          _queue
                              ? _selected.length > 10
                                    ? '练前 10 词'
                                    : '原句复练 · ${_selected.length}'
                              : '加入复练清单 · ${_selected.length}',
                        ),
                      ),
                    ),
                    TextButton(
                      onPressed: _busy ? null : () => setState(_selected.clear),
                      child: const Text('清空'),
                    ),
                  ],
                ),
              ),
            ),
      body: SafeArea(
        child: Column(
          children: [
            if (!one && MediaQuery.viewInsetsOf(context).bottom == 0)
              SingleChildScrollView(
                scrollDirection: Axis.horizontal,
                padding: const EdgeInsets.symmetric(horizontal: 12),
                child: Row(
                  children: [
                    for (final e in {...libraries, 'queue': '清单'}.entries)
                      TextButton(
                        onPressed: _busy
                            ? null
                            : () => setState(() {
                                ScaffoldMessenger.of(context)
                                    .removeCurrentSnackBar();
                                _scope = e.key;
                                _filter = noFilters;
                                _reset();
                              }),
                        style: TextButton.styleFrom(
                          backgroundColor: e.key == _scope
                              ? AppColors.tint
                              : null,
                        ),
                        child: Text(e.value),
                      ),
                  ],
                ),
              ),
            Expanded(
              child: ExamLoad<WordList>(
                key: ValueKey(_reload),
                load: () => api.words(
                  _scope,
                  paper: widget.paper,
                  exam: _filter.exam,
                  year: _filter.year,
                ),
                builder: (list, _) {
                  final visible = list.items.where(_matches).toList();
                  return ListView.builder(
                    padding: const EdgeInsets.fromLTRB(18, 10, 18, 24),
                    itemCount: visible.isEmpty ? 2 : visible.length + 1,
                    itemBuilder: (context, i) {
                      if (i == 0) {
                        return Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Row(
                              children: [
                                Expanded(
                                  child: TextField(
                                    decoration: const InputDecoration(
                                      hintText: '单词、词形或释义',
                                      prefixIcon: Icon(Icons.search),
                                    ),
                                    onChanged: (v) => setState(
                                      () => _query = v.trim().toLowerCase(),
                                    ),
                                  ),
                                ),
                                if (!one)
                                  IconButton(
                                    tooltip: '筛选词频',
                                    onPressed: _busy
                                        ? null
                                        : () async {
                                            final value = await filterPapers(
                                              context,
                                              _filter,
                                              years: list.years,
                                            );
                                            if (mounted && value != null) {
                                              setState(() {
                                                _filter = value;
                                                _reset();
                                              });
                                            }
                                          },
                                    icon: const Icon(Icons.tune),
                                  ),
                              ],
                            ),
                            if (_filter != noFilters)
                              Text(filterLabel(_filter)),
                            const SizedBox(height: 10),
                            ExamChoices(
                              const {
                                'all': '全部',
                                'new': '生词候选',
                                'wrong': '错题词',
                                'pending': '待订正',
                                'selected': '已选',
                              },
                              _category,
                              _chooseCategory,
                            ),
                            if (_status.isNotEmpty)
                              ExamChoices(
                                const {
                                  '': '全部状态',
                                  '已学': '已学',
                                  '未学': '未学',
                                  '未知': '未知',
                                },
                                _state,
                                (v) => setState(() => _state = v),
                              ),
                            Wrap(
                              crossAxisAlignment: WrapCrossAlignment.center,
                              children: [
                                Text(
                                  '${list.papers} 份试卷 · ${visible.length} 词${_selected.isEmpty ? '' : ' · 已选 ${_selected.length}'}',
                                  style: Theme.of(context).textTheme.bodySmall,
                                ),
                                if (_queue && visible.length > 10)
                                  _groupAction(visible, count: 10),
                                if (visible.isNotEmpty) _groupAction(visible),
                                if (scope.canQuery && list.items.isNotEmpty)
                                  TextButton(
                                    onPressed: _busy
                                        ? null
                                        : () => _lookup(list.items),
                                    child: Text(
                                      _status.isEmpty ? '查询墨墨状态' : '重新查询墨墨',
                                    ),
                                  ),
                              ],
                            ),
                            if (_busy) const LinearProgressIndicator(),
                          ],
                        );
                      }
                      if (visible.isEmpty) {
                        return Padding(
                          padding: const EdgeInsets.symmetric(vertical: 40),
                          child: Center(
                            child: Text(
                              list.items.isNotEmpty
                                  ? '没有符合条件的词'
                                  : _queue
                                  ? '清单暂无可复练的词'
                                  : '暂无已交卷的词频记录',
                            ),
                          ),
                        );
                      }
                      return _row(visible[i - 1]);
                    },
                  );
                },
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _row(PaperWord item) {
    final source = item.source;
    final selected = _selected.contains(item);
    final status = _status[item.word];
    return Column(
      children: [
        const Divider(height: 20),
        Row(
          children: [
            Checkbox(
              value: selected,
              semanticLabel: '选择 ${item.word}',
              onChanged: _busy
                  ? null
                  : (v) {
                      if (v == true && _selected.length >= _limit) {
                        notifyLearner(context, '最多选择 $_limit 个词。');
                        return;
                      }
                      setState(() {
                        if (v == true) {
                          _selected.add(item);
                        } else {
                          _selected.remove(item);
                        }
                      });
                    },
            ),
            Expanded(
              child: ExpansionTile(
                key: PageStorageKey(item.word),
                shape: const Border(),
                tilePadding: EdgeInsets.zero,
                title: Text(item.word, style: readingStyle),
                subtitle: Text(
                  [
                    '出现 ${item.frequency} 次',
                    if (item.pending > 0) '待订正 ${item.pending} 题',
                    if (!_queue && item.queued) '已入清单',
                    ?status,
                  ].join(' · '),
                ),
                expandedCrossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  if (item.meaning.isNotEmpty) Text(item.meaning),
                  Text(
                    item.forms.join(' · '),
                    style: Theme.of(context).textTheme.bodySmall,
                  ),
                  const SizedBox(height: 12),
                  Text(
                    source['en'],
                    style: readingStyle.copyWith(fontSize: 17),
                  ),
                  Text(
                    [
                      source['title'],
                      source['section'],
                      source['label'],
                      if (source['number'] != null) '第 ${source['number']} 题',
                    ].join(' · '),
                    style: Theme.of(context).textTheme.bodySmall,
                  ),
                  const SizedBox(height: 10),
                  for (final stat in item.stats)
                    Text(
                      '${exams[stat['exam']]}  ${stat['year']} 年   ${stat['count']} 次',
                    ),
                ],
              ),
            ),
          ],
        ),
      ],
    );
  }
}
