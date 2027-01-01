import 'dart:math';

class PracticeDraft {
  PracticeDraft({
    Map<String, String> answers = const {},
    this.attemptId,
    this.cursor,
    Set<int> kept = const {},
  }) : answers = Map.unmodifiable(answers),
       kept = Set.unmodifiable(kept);

  // 本机重练时锁定的正确答案。判分接口仍只接收完整答案和提交编号。
  final Set<int> kept;

  final Map<String, String> answers;
  final String? attemptId;
  final int? cursor;

  PracticeDraft edit(int group, String answer) {
    if (kept.contains(group)) return this;
    if ((answers['$group'] ?? '') == answer) return this;
    return PracticeDraft(kept: kept, answers: {...answers, '$group': answer});
  }

  PracticeDraft forSubmission() {
    if (attemptId != null) return this;
    final random = Random.secure();
    final id = List.generate(
      16,
      (_) => random.nextInt(256).toRadixString(16).padLeft(2, '0'),
    ).join();
    return PracticeDraft(answers: answers, attemptId: id, kept: kept);
  }

  Map<String, dynamic> toJson() => {
    'attempt_id': attemptId,
    'answers': answers,
  };

  Map<String, dynamic> toStorage() => {
    ...toJson(),
    if (cursor != null) 'cursor': cursor,
    if (kept.isNotEmpty) 'kept': kept.toList(),
  };

  factory PracticeDraft.fromJson(Map json) => PracticeDraft(
    cursor: json['cursor'] as int?,
    kept: Set<int>.from(json['kept'] as List? ?? const []),
    answers: Map<String, String>.from(json['answers'] as Map),
    attemptId: json['attempt_id'] as String?,
  );
}
