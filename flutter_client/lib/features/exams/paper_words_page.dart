import 'package:material_ui/material_ui.dart';

import '../../app/theme.dart';
import '../learning/flash_page.dart';
import '../learning/learning_scope.dart';
import 'exam_models.dart';
import 'exam_widgets.dart';

class PaperWordsPage extends StatefulWidget {
  const PaperWordsPage({super.key, this.paper, this.queue = false});
  final Paper? paper;
  final bool queue;
  @override
  State<PaperWordsPage> createState() => _PaperWordsPageState();
}

class _PaperWordsPageState extends State<PaperWordsPage> {
  late String _scope = widget.queue
      ? 'queue'
      : widget.paper?.library ?? 'public';
  bool get _queue => _scope == 'queue';
  bool _busy = false;
  int _reload = 0;
  final _selected = <PaperWord>{};
  PaperFilter _filter = noFilters;
  Map<String, String> _status = {};
  String _query = '', _category = 'all';

  void _reset() {
    _selected.clear();
    _status = {};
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
      '仅发送单词和词形，不含试卷名称、题号和原句。',
      '查询',
    )) {
      return;
    }
    if (!mounted || _busy) return;
    setState(() {
      _busy = true;
      _status = {};
    });
    try {
      _status = await LearningScope.of(context).api.exams.statuses(words);
    } catch (e) {
      if (mounted) notifyLearner(context, learningError(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  void _flash() {
    final list = _selected.toList();
    Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => FlashPage(
          words: list.map((w) => w.word).toList(),
          sources: list.map((w) => w.ref).toList(),
        ),
      ),
    );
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
                              ? '原句复练 · ${_selected.length}'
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
                  final visible = list.items
                      .where(
                        (w) =>
                            (_category == 'all' ||
                                (_category == 'wrong'
                                    ? w.wrong > 0
                                    : w.pending > 0)) &&
                            (_query.isEmpty ||
                                w.word.contains(_query) ||
                                w.meaning.contains(_query) ||
                                w.forms.any((s) => s.contains(_query))),
                      )
                      .toList();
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
                                'wrong': '错题词',
                                'pending': '待订正',
                              },
                              _category,
                              (v) => setState(() => _category = v),
                            ),
                            Wrap(
                              crossAxisAlignment: WrapCrossAlignment.center,
                              children: [
                                Text(
                                  '${list.papers} 份试卷 · ${visible.length} 词',
                                  style: Theme.of(context).textTheme.bodySmall,
                                ),
                                if (scope.canWrite && visible.isNotEmpty)
                                  TextButton(
                                    onPressed: _busy
                                        ? null
                                        : () => _lookup(visible),
                                    child: const Text('查询墨墨状态'),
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
                      final limit = _queue ? 10 : 1000;
                      if (v == true && _selected.length >= limit) {
                        notifyLearner(context, '最多选择 $limit 个词。');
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
