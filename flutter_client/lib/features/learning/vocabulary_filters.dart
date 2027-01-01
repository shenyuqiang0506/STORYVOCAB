import 'package:material_ui/material_ui.dart';

import '../study/data/today.dart' show ReviewSummary;
import 'exam_word_index.dart';
import 'learning_models.dart';

const _levels = {'new': '未练习', ...ReviewSummary.labels};

class VocabularyFilters {
  const VocabularyFilters({this.level = '', this.source = '', this.exam = ''});
  final String level, source, exam;

  String get label =>
      [?_levels[level], ?wordSources[source], ?examLists[exam]].join(' · ');

  bool matches(WordInfo row, ExamWordIndex? index) {
    if (level.isNotEmpty && level != (row.mastery?.level ?? 'new')) {
      return false;
    }
    if (source.isNotEmpty && !row.sources.contains(source)) return false;
    return exam.isEmpty ||
        index?.tags(row.word, row.headword).contains(exam) == true;
  }

  Future<VocabularyFilters?> edit(BuildContext context) async {
    var currentLevel = level, currentSource = source, currentExam = exam;
    var examIndex = ExamWordIndex.load();
    return showModalBottomSheet<VocabularyFilters>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      showDragHandle: true,
      builder: (context) => StatefulBuilder(
        builder: (context, update) {
          Widget choices(
            String title,
            Map<String, String> options,
            String current,
            ValueChanged<String> onChanged,
          ) {
            return Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text(title, style: Theme.of(context).textTheme.titleMedium),
                const SizedBox(height: 6),
                Wrap(
                  spacing: 8,
                  runSpacing: 4,
                  children: [
                    for (final option in options.entries)
                      ChoiceChip(
                        label: Text(option.value),
                        selected: option.key == current,
                        onSelected: (on) =>
                            update(() => onChanged(on ? option.key : '')),
                      ),
                  ],
                ),
                const SizedBox(height: 20),
              ],
            );
          }

          return SafeArea(
            top: false,
            child: SingleChildScrollView(
              padding: const EdgeInsets.fromLTRB(20, 0, 20, 18),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  choices(
                    '掌握度',
                    _levels,
                    currentLevel,
                    (v) => currentLevel = v,
                  ),
                  choices(
                    '词汇来源',
                    wordSources,
                    currentSource,
                    (v) => currentSource = v,
                  ),
                  FutureBuilder<ExamWordIndex>(
                    future: examIndex,
                    builder: (context, snap) {
                      if (snap.hasError) {
                        return TextButton(
                          onPressed: () =>
                              update(() => examIndex = ExamWordIndex.load()),
                          child: const Text('备考词表加载失败，重试'),
                        );
                      }
                      if (!snap.hasData) return const LinearProgressIndicator();
                      return choices(
                        '考试词表',
                        examLists,
                        currentExam,
                        (v) => currentExam = v,
                      );
                    },
                  ),
                  Row(
                    children: [
                      TextButton(
                        onPressed: () => update(() {
                          currentLevel = '';
                          currentSource = '';
                          currentExam = '';
                        }),
                        child: const Text('重置'),
                      ),
                      const Spacer(),
                      FilledButton(
                        onPressed: () => Navigator.pop(
                          context,
                          VocabularyFilters(
                            level: currentLevel,
                            source: currentSource,
                            exam: currentExam,
                          ),
                        ),
                        child: const Text('应用筛选'),
                      ),
                    ],
                  ),
                ],
              ),
            ),
          );
        },
      ),
    );
  }
}
