import 'package:material_ui/material_ui.dart';

import '../../app/theme.dart';
import '../../core/utils/word_utils.dart';
import '../story/story.dart';
import 'learning_api.dart';
import 'learning_models.dart';
import 'learning_scope.dart';
import 'memo_page.dart';

const markColors = {
  'forget': AppColors.red,
  'vague': AppColors.warning,
  'due': Color(0xff734895),
  'saved': AppColors.green,
  'exam': Color(0xff235b90),
};

Future<void> showReadingMarks(
  BuildContext context,
  Set<String> enabled,
  VoidCallback changed,
) => showModalBottomSheet<void>(
  context: context,
  useSafeArea: true,
  showDragHandle: true,
  builder: (_) => StatefulBuilder(
    builder: (context, update) => SafeArea(
      child: SingleChildScrollView(
        padding: const EdgeInsets.fromLTRB(20, 0, 20, 22),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text('词汇标记', style: Theme.of(context).textTheme.titleLarge),
            const SizedBox(height: 14),
            Wrap(
              spacing: 10,
              runSpacing: 6,
              children: [
                for (final entry in readingMarks.entries)
                  FilterChip(
                    selected: enabled.contains(entry.key),
                    label: Text(
                      entry.value,
                      style: TextStyle(
                        decoration: TextDecoration.underline,
                        decorationColor: markColors[entry.key],
                        decorationThickness: 2,
                      ),
                    ),
                    onSelected: (on) {
                      update(() {
                        if (on) {
                          enabled.add(entry.key);
                        } else {
                          enabled.remove(entry.key);
                        }
                      });
                      changed();
                    },
                  ),
              ],
            ),
          ],
        ),
      ),
    ),
  ),
);

class ReadingReview extends StatefulWidget {
  const ReadingReview({
    super.key,
    required this.story,
    required this.index,
    required this.elapsed,
    required this.onSaved,
    required this.practice,
    required this.selection,
    required this.newWords,
  });
  final Story story;
  final ReadingIndex index;
  final Duration elapsed;
  final ValueChanged<Set<(String, int)>> onSaved;
  final Future<void> Function(Story) practice;
  final Set<String> selection;
  final int newWords;
  @override
  State<ReadingReview> createState() => _ReadingReviewState();
}

class _ReadingReviewState extends State<ReadingReview> {
  final _search = TextEditingController();

  @override
  void dispose() {
    _search.dispose();
    super.dispose();
  }

  String _filter = '全部', _query = '';
  bool _busy = false;
  String? _problem;
  Map<String, String>? _statuses;
  Set<String>? _repeated;
  late int _newWords = widget.newWords;
  Set<String> get _selected => widget.selection;
  Iterable<ReadingWord> get _words => widget.index.words.values;

  bool _match(ReadingWord word) {
    if (!word.key.contains(_query) &&
        !word.forms.any((s) => s.contains(_query))) {
      return false;
    }
    return switch (_filter) {
      '全部' => true,
      '已选' => _selected.contains(word.key),
      '目标词' => word.target,
      '反复错' => _repeated?.contains(word.key) == true,
      '已学' => _statuses?[word.key] == 'learned',
      '未学' => _statuses?[word.key] == 'unlearned',
      '未知' => !const {'learned', 'unlearned'}.contains(_statuses?[word.key]),
      _ => word.marks.any((key) => readingMarks[key] == _filter),
    };
  }

  Future<void> _run(Future<void> Function() action) async {
    if (_busy) return;
    setState(() {
      _busy = true;
      _problem = null;
    });
    try {
      await action();
    } catch (e) {
      if (mounted) _problem = learningError(e);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _choose(String filter) async {
    if (filter == '反复错' && _repeated == null) {
      await _run(() async {
        _repeated = await LearningScope.of(context).api.repeatedReadingWords();
      });
      if (!mounted || _repeated == null) return;
    }
    setState(() => _filter = filter);
  }

  Future<void> _queryStatus() => _run(() async {
    _statuses = await LearningScope.of(context).api
        .readingStatuses(widget.index.words.keys.toSet());
  });

  Future<void> _save() => _run(() async {
    final api = LearningScope.of(context).api;
    final story = widget.story;
    final words = _words
        .where(
          (w) =>
              _selected.contains(w.key) &&
              !widget.index.savedHere.contains(w.key),
        )
        .map((w) => w.key)
        .toList();
    for (int i = 0; i < words.length; i += 1000) {
      final saved = await api.saveReadingWords(
        story.summary.id,
        words.skip(i).take(1000).toSet(),
        story.reading.sentenceCount,
      );
      if (!mounted) return;
      widget.onSaved(saved);
      setState(() => _newWords += saved.length);
    }
  });

  Widget _stats() {
    final duration = widget.elapsed;
    final score = widget.story.reading.comprehension;
    final forgotten = _words.where((w) => w.marks.contains('forget')).length;
    final stats = {
      '本次阅读':
          '${duration.inMinutes}:${(duration.inSeconds % 60).toString().padLeft(2, "0")}',
      '全文词数': '${widget.index.total}',
      '不同词': '${_words.length}',
      '新收藏': '$_newWords',
      if (forgotten > 0) '遗忘词': '$forgotten',
      if (score != null) '答对': score.label,
    };
    return Wrap(
      spacing: 22,
      runSpacing: 10,
      children: [
        for (final entry in stats.entries)
          Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                entry.value,
                style: readingStyle.copyWith(
                  fontSize: 23,
                  fontWeight: FontWeight.w600,
                ),
              ),
              Text(
                entry.key,
                style: const TextStyle(fontSize: 13, color: AppColors.muted),
              ),
            ],
          ),
      ],
    );
  }

  Widget _row(ReadingWord word) {
    final key = word.key;
    final selected = _selected.contains(key);
    final extra = [
      ...word.forms.where((f) => f != key),
      if (word.frequency > 1) '${word.frequency} 次',
      if (widget.index.savedHere.contains(key)) '已收藏原句',
      if (_statuses != null)
        switch (_statuses![key]) {
          'learned' => '已学',
          'unlearned' => '未学',
          _ => '未知',
        },
    ];
    void toggle() => setState(() {
      if (!_selected.add(key)) _selected.remove(key);
    });
    return ListTile(
      key: ValueKey('reading-word-$key'),
      contentPadding: EdgeInsets.zero,
      leading: Checkbox(
        value: selected,
        onChanged: _busy ? null : (_) => toggle(),
      ),
      title: Text(key, style: readingStyle.copyWith(height: 1.25)),
      subtitle: extra.isEmpty ? null : Text(extra.join(' · ')),
      trailing: word.sentence == 0
          ? null
          : IconButton(
              tooltip: '定位 $key 第 ${word.sentence} 句',
              onPressed: _busy
                  ? null
                  : () => Navigator.pop(context, word.sentence),
              icon: const Icon(Icons.format_quote),
            ),
      onTap: _busy ? null : toggle,
    );
  }

  @override
  Widget build(BuildContext context) {
    final scope = LearningScope.of(context);
    final matches = _words.where(_match).toList();
    final selected = _words.where((w) => _selected.contains(w.key)).toList();
    final saveCount = selected
        .where((w) => !widget.index.savedHere.contains(w.key))
        .length;
    final all =
        matches.isNotEmpty && matches.every((w) => _selected.contains(w.key));
    return PopScope(
      canPop: !_busy,
      child: Scaffold(
        appBar: AppBar(
          title: const Text('阅读总结'),
          actions: [
            if (scope.canQuery)
              TextButton(
                onPressed: _busy ? null : _queryStatus,
                child: Text(_statuses == null ? '查询墨墨状态' : '重新查询'),
              ),
          ],
        ),
        body: SafeArea(
          child: Column(
            children: [
              if (_busy) const LinearProgressIndicator(),
              if (_problem != null)
                Padding(
                  padding: const EdgeInsets.all(8),
                  child: Text(
                    _problem!,
                    style: const TextStyle(color: AppColors.red),
                  ),
                ),
              Expanded(
                child: ListView.builder(
                  keyboardDismissBehavior:
                      ScrollViewKeyboardDismissBehavior.onDrag,
                  padding: const EdgeInsets.symmetric(horizontal: 20),
                  itemCount: matches.length + 1,
                  itemBuilder: (context, i) {
                    if (i > 0) return _row(matches[i - 1]);
                    return Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        const SizedBox(height: 8),
                        _stats(),
                        const SizedBox(height: 24),
                        TextField(
                          controller: _search,
                          onChanged: (value) =>
                              setState(() => _query = normalizeWord(value)),
                          decoration: const InputDecoration(
                            hintText: '搜索单词或文中词形',
                            prefixIcon: Icon(Icons.search),
                          ),
                        ),
                        const SizedBox(height: 8),
                        SingleChildScrollView(
                          scrollDirection: Axis.horizontal,
                          child: Row(
                            children: [
                              for (final label in [
                                '全部',
                                '已选',
                                '目标词',
                                '反复错',
                                if (_statuses != null) ...['已学', '未学', '未知'],
                                ...readingMarks.values,
                              ])
                                Padding(
                                  padding: const EdgeInsets.only(right: 8),
                                  child: ChoiceChip(
                                    label: Text(label),
                                    selected: _filter == label,
                                    onSelected: _busy
                                        ? null
                                        : (_) => _choose(label),
                                  ),
                                ),
                            ],
                          ),
                        ),
                        Wrap(
                          alignment: WrapAlignment.spaceBetween,
                          crossAxisAlignment: WrapCrossAlignment.center,
                          children: [
                            Text('${matches.length} 词 · 已选 ${selected.length}'),
                            TextButton(
                              onPressed: _busy || matches.isEmpty
                                  ? null
                                  : () => setState(() {
                                      final keys = matches.map((w) => w.key);
                                      if (all) {
                                        _selected.removeAll(keys);
                                      } else {
                                        _selected.addAll(keys);
                                      }
                                    }),
                              child: Text(all ? '取消全选' : '全选当前'),
                            ),
                            if (selected.isNotEmpty)
                              TextButton(
                                onPressed: _busy
                                    ? null
                                    : () => setState(_selected.clear),
                                child: const Text('清空'),
                              ),
                          ],
                        ),
                        if (matches.isEmpty)
                          const Center(child: Text('没有匹配的词')),
                      ],
                    );
                  },
                ),
              ),
              if (selected.isNotEmpty)
                Padding(
                  padding: const EdgeInsets.symmetric(
                    vertical: 8,
                    horizontal: 12,
                  ),
                  child: Wrap(
                    spacing: 10,
                    crossAxisAlignment: WrapCrossAlignment.center,
                    children: [
                      if (scope.canWrite)
                        TextButton(
                          onPressed: _busy
                              ? null
                              : () => openMemo(context, _selected.toList()),
                          child: const Text('墨墨操作'),
                        ),
                      TextButton(
                        onPressed: _busy
                            ? null
                            : () {
                                if (selected.length > maxTargetWords) {
                                  notifyLearner(
                                    context,
                                    '原文挖空最多选 $maxTargetWords 个词。',
                                  );
                                  return;
                                }
                                widget.practice(
                                  widget.story.withBlanks([
                                    for (final word in selected) word.position,
                                  ]),
                                );
                              },
                        child: const Text('原文挖空'),
                      ),
                      FilledButton(
                        onPressed: _busy || saveCount == 0 ? null : _save,
                        child: Text(saveCount == 0 ? '已收藏' : '收藏 $saveCount 词'),
                      ),
                    ],
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }
}
