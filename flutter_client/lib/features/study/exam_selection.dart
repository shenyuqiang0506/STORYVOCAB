import 'dart:math';

import '../../core/models/exam_target.dart';
import '../../core/utils/word_utils.dart';
import '../learning/exam_word_index.dart';
import 'data/study_models.dart';
import 'data/today.dart';

/// 仅按词头统计覆盖。派生形式不能把未练过的词标为已掌握。
class ExamSelection {
  ExamSelection(this.index, this.target, this.mastery);
  final ExamWordIndex index;
  final ExamTarget target;
  final List<ReviewWord>? mastery;
  List<String> get pool => index.pool(target.pool);

  late final coverage = _coverage();
  ({int practiced, int mastered})? _coverage() {
    final records = mastery;
    if (records == null) return null;
    final seen = <String>{}, mastered = <String>{};
    for (final record in records) {
      final word = normalizeWord(record.word);
      if (!index.contains(target.pool, word)) continue;
      seen.add(word);
      if (record.level == 'mastered') mastered.add(word);
    }
    return (practiced: seen.length, mastered: mastered.length);
  }

  int batchSize(Set<String> selected) =>
      (maxTargetWords - selected.length).clamp(0, 10);

  List<String> suggest(
    Iterable<StudyItem> today,
    Set<String> selected,
    Set<String> recent,
    bool skipRecent,
  ) {
    final ranks = <String, int>{};
    void consider(String raw, int rank) {
      final word = normalizeWord(raw);
      if (selected.contains(word) ||
          !index.contains(target.pool, word) ||
          !isSelectableWord(word) ||
          (skipRecent && recent.contains(word))) {
        return;
      }
      if (recent.contains(word)) rank += 10;
      ranks[word] = min(rank, ranks[word] ?? rank);
    }

    for (final item in today) {
      if (item.firstResponse == 'FORGET') consider(item.spelling, 0);
      if (item.firstResponse == 'VAGUE') consider(item.spelling, 1);
    }
    for (final item in mastery ?? const <ReviewWord>[]) {
      if (item.due || item.level == 'struggling' || item.level == 'learning') {
        consider(item.word, 2);
      }
    }
    // 保留同等级词的原始次序。
    return [
      for (final rank in [0, 1, 2, 10, 11, 12])
        for (final entry in ranks.entries)
          if (entry.value == rank) entry.key,
    ].take(batchSize(selected)).toList();
  }

  List<String> draw(Set<String> selected, Set<String> skip) {
    final words =
        pool.where((w) => !selected.contains(w) && !skip.contains(w)).toList()
          ..shuffle();
    return words.take(batchSize(selected)).toList();
  }
}
