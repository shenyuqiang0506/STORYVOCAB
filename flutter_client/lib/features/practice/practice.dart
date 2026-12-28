import '../../core/network/api_exception.dart';

typedef AnswerItem = ({int group, String answer, bool correct});

class PracticeResult {
  PracticeResult._(this.correct, this.items);
  final int correct;
  final List<AnswerItem> items;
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
