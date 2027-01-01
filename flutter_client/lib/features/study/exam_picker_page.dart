import 'package:material_ui/material_ui.dart';

import '../../app/theme.dart';
import '../../core/models/exam_target.dart';
import '../../core/utils/word_utils.dart';
import '../exams/paper_words_page.dart';
import '../learning/exam_word_index.dart';
import '../learning/learning_scope.dart';
import 'data/study_api.dart';
import 'data/today.dart';
import 'exam_selection.dart';
import 'study_desk_controller.dart';

class ExamPickerPage extends StatefulWidget {
  const ExamPickerPage({
    super.key,
    required this.desk,
    required this.api,
    required this.initial,
    required this.onTarget,
  });
  final StudyDeskController desk;
  final StudyApi api;
  final ExamTarget initial;
  final ValueChanged<ExamTarget> onTarget;
  @override
  State<ExamPickerPage> createState() => _ExamPickerPageState();
}

class _ExamPickerPageState extends State<ExamPickerPage> {
  StudyDeskController get desk => widget.desk;
  late ExamTarget target = widget.initial;
  late Future<ExamWordIndex> index = ExamWordIndex.load();
  List<ReviewWord>? records;
  bool retry = false;
  final search = TextEditingController();
  String query = '';
  ExamSelection? _selection;

  @override
  void initState() {
    super.initState();
    _reviews();
  }

  Future<void> _reviews() async {
    try {
      final reviews = await widget.api.reviews();
      if (mounted) {
        setState(() {
          records = reviews.mastery;
          _selection = null;
        });
      }
    } catch (_) {
      if (mounted) setState(() => retry = true);
    }
  }

  @override
  void dispose() {
    search.dispose();
    super.dispose();
  }

  void _add(List<String> words) {
    if (words.isEmpty) {
      notifyLearner(context, '没有可抽取的词了');
      return;
    }
    if (desk.addWords(words)) widget.onTarget(target);
  }

  Widget _header(ExamSelection list, Set<String> selected) {
    final recent = desk.recentKeys;
    final picks = list.suggest(
      desk.snapshot?.items ?? const [],
      selected,
      recent,
      desk.skipRecent,
    );
    final count = list.batchSize(selected);
    final theme = Theme.of(context).textTheme;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        LayoutBuilder(
          builder: (context, size) => Wrap(
            spacing: 8,
            runSpacing: 6,
            children: [
              for (final item in ExamTarget.values)
                SizedBox(
                  width: (size.maxWidth - 8) / 2,
                  child: ChoiceChip(
                    label: Center(child: Text(item.goal)),
                    showCheckmark: false,
                    selected: target == item,
                    onSelected: (_) {
                      setState(() {
                        target = item;
                        _selection = null;
                        query = '';
                        search.clear();
                      });
                      widget.onTarget(item);
                    },
                  ),
                ),
            ],
          ),
        ),
        const SizedBox(height: 20),
        Wrap(
          alignment: WrapAlignment.spaceBetween,
          crossAxisAlignment: WrapCrossAlignment.center,
          children: [
            Text(
              '${target.label}词表 · ${list.pool.length} 词',
              style: theme.titleMedium,
            ),
            TextButton.icon(
              onPressed: () => Navigator.push<void>(
                context,
                MaterialPageRoute(
                  builder: (_) => PaperWordsPage(exam: target.name),
                ),
              ),
              icon: const Icon(Icons.description_outlined, size: 18),
              label: const Text('真题词频'),
            ),
          ],
        ),
        if (list.coverage case final c?) ...[
          LinearProgressIndicator(
            value: list.pool.isEmpty ? 0 : c.practiced / list.pool.length,
            minHeight: 5,
            backgroundColor: AppColors.line,
            color: AppColors.green,
            semanticsLabel: '已练词表占比',
          ),
          const SizedBox(height: 8),
          Text(
            '已练 ${c.practiced}    已掌握 ${c.mastered}',
            style: theme.bodySmall,
          ),
        ] else if (retry)
          TextButton(
            onPressed: () {
              setState(() => retry = false);
              _reviews();
            },
            child: const Text('重新加载掌握进度'),
          ),
        if (recent.isNotEmpty)
          SwitchListTile.adaptive(
            contentPadding: EdgeInsets.zero,
            title: const Text('跳过近 7 天已选用的词'),
            value: desk.skipRecent,
            onChanged: desk.setSkipRecent,
          ),
        if (picks.isNotEmpty) ...[
          const SizedBox(height: 12),
          Wrap(
            spacing: 6,
            children: [
              for (final word in picks)
                ActionChip(label: Text(word), onPressed: () => _add([word])),
            ],
          ),
        ],
        const SizedBox(height: 12),
        Wrap(
          spacing: 10,
          runSpacing: 6,
          children: [
            if (picks.isNotEmpty)
              ElevatedButton(
                onPressed: () => _add(picks),
                child: const Text('选入推荐词'),
              ),
            OutlinedButton.icon(
              onPressed: count == 0
                  ? null
                  : () => _add(
                      list.draw(selected, desk.skipRecent ? recent : const {}),
                    ),
              icon: const Icon(Icons.shuffle, size: 18),
              label: Text(count > 0 ? '随机抽 $count 词' : '已选满'),
            ),
          ],
        ),
        const SizedBox(height: 20),
        TextField(
          controller: search,
          decoration: InputDecoration(
            prefixIcon: const Icon(Icons.search),
            hintText: '搜索${target.label}词表',
            suffixIcon: search.text.isEmpty
                ? null
                : IconButton(
                    tooltip: '清空搜索',
                    icon: const Icon(Icons.close),
                    onPressed: () => setState(() {
                      search.clear();
                      query = '';
                    }),
                  ),
          ),
          autocorrect: false,
          onChanged: (value) => setState(() => query = normalizeWord(value)),
        ),
        const SizedBox(height: 6),
      ],
    );
  }

  Widget _words(ExamSelection list, Set<String> selected) {
    final words = query.isEmpty
        ? list.pool
        : list.pool.where((w) => w.contains(query)).toList();
    return ListView.builder(
      keyboardDismissBehavior: ScrollViewKeyboardDismissBehavior.onDrag,
      padding: const EdgeInsets.fromLTRB(22, 8, 22, 24),
      itemCount: words.isEmpty ? 2 : words.length + 1,
      itemBuilder: (context, i) {
        if (i == 0) return _header(list, selected);
        if (words.isEmpty) {
          return const Padding(
            padding: EdgeInsets.all(18),
            child: Center(child: Text('未找到匹配词')),
          );
        }
        final word = words[i - 1];
        final checked = selected.contains(word);
        return CheckboxListTile(
          key: ValueKey('exam-word-$word'),
          contentPadding: EdgeInsets.zero,
          title: Text(word),
          value: checked,
          onChanged: !checked && selected.length >= maxTargetWords
              ? null
              : (_) {
                  desk.toggleWord(word);
                  widget.onTarget(target);
                },
        );
      },
    );
  }

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: desk,
    builder: (context, _) => Scaffold(
      appBar: AppBar(title: const Text('备考词表')),
      body: SafeArea(
        child: FutureBuilder<ExamWordIndex>(
          future: index,
          builder: (context, state) {
            if (state.hasError) {
              return LoadProblem(
                state.error!,
                () => setState(() {
                  index = ExamWordIndex.load();
                }),
              );
            }
            if (!state.hasData) {
              return const Center(child: CircularProgressIndicator());
            }
            final list = _selection ??= ExamSelection(
              state.requireData,
              target,
              records,
            );
            return _words(list, desk.selectedKeys);
          },
        ),
      ),
      bottomNavigationBar: MediaQuery.viewInsetsOf(context).bottom > 0
          ? null
          : SafeArea(
              minimum: const EdgeInsets.fromLTRB(22, 10, 22, 12),
              child: ElevatedButton(
                onPressed: () {
                  widget.onTarget(target);
                  Navigator.pop(context, true);
                },
                child: Text('完成选词 · ${desk.selectedCount} / $maxTargetWords'),
              ),
            ),
    ),
  );
}
