import '../../core/models/practice_draft.dart';
import '../../core/network/api_exception.dart';
import '../story/story.dart';

typedef AnswerItem = ({int group, String answer, bool correct});

class PracticeResult {
  PracticeResult._(this.correct, this.items);
  final int correct;
  final List<AnswerItem> items;
  bool get hasMistakes => correct < items.length;
  PracticeDraft retryMistakes() => PracticeDraft(
    answers: {
      for (final item in items)
        if (item.correct) '${item.group}': item.answer,
    },
    kept: {
      for (final item in items)
        if (item.correct) item.group,
    },
  );

  int get percent => (100 * correct / items.length).round();

  factory PracticeResult.fromJson(
    Map json, {
    required String attemptId,
    required int total,
  }) {
    final rows = json['answer_items'];
    final correct = json['correct_count'];
    if (json['attempt_id'] != attemptId ||
        total < 1 ||
        json['total_count'] != total ||
        rows is! List ||
        rows.length != total ||
        correct is! int) {
      throw ApiException('未收到完整成绩，请重试。');
    }
    final items = <AnswerItem>[];
    final seen = <int>{};
    for (final row in rows) {
      if (row is! Map) throw ApiException('成绩明细有误，请重试。');
      final id = row['group_id'];
      if (id is! int ||
          id < 1 ||
          id > total ||
          !seen.add(id) ||
          row['correct'] is! bool ||
          row['answer'] is! String) {
        throw ApiException('成绩明细有误，请重试。');
      }
      items.add((
        group: id,
        answer: row['answer'] as String,
        correct: row['correct'] as bool,
      ));
    }
    if (items.where((item) => item.correct).length != correct) {
      throw ApiException('成绩与明细不一致，请重试。');
    }
    return PracticeResult._(correct, items);
  }
}

class PracticeRound {
  const PracticeRound(this.id, this.checkedAt, this.story, this.score);
  final String id;
  final DateTime checkedAt;
  final Story story;
  final PracticeResult score;

  static List<PracticeRound> parse(Story source, Object? rows) {
    if (rows is! List) throw ApiException('练习记录格式有误。');
    final seen = <String>{};
    final rounds = <PracticeRound>[];
    final variants = <String, Story>{};
    for (final row in rows) {
      if (row is! Map) throw ApiException('练习记录格式有误。');
      final id = row['attempt_id'];
      final time = DateTime.tryParse(row['checked_at']?.toString() ?? '');
      if (id is! String || id.isEmpty || time == null) {
        throw ApiException('练习记录缺少编号或时间。');
      }
      if (!seen.add(id)) continue;
      final positions = row['positions'];
      var story = source;
      if (positions != null) {
        if (positions is! List || positions.any((n) => n is! int)) {
          throw ApiException('挖空位置有误。');
        }
        story = variants.putIfAbsent(
          positions.join(','),
          () => source.withBlanks(positions.cast<int>()),
        );
      }
      final score = PracticeResult.fromJson(
        row,
        attemptId: id,
        total: story.vocabulary.length,
      );
      rounds.add(PracticeRound(id, time.toLocal(), story, score));
    }
    rounds.sort((a, b) => b.checkedAt.compareTo(a.checkedAt));
    return rounds;
  }
}
