import 'dart:math';

class PracticeDraft {
  PracticeDraft({Map<String, String> answers = const {}, this.attemptId})
    : answers = Map.unmodifiable(answers);

  final Map<String, String> answers;
  final String? attemptId;

  PracticeDraft edit(int group, String answer) {
    if ((answers['$group'] ?? '') == answer) return this;
    return PracticeDraft(answers: {...answers, '$group': answer});
  }

  PracticeDraft forSubmission() {
    if (attemptId != null) return this;
    final random = Random.secure();
    final id = List.generate(
      16,
      (_) => random.nextInt(256).toRadixString(16).padLeft(2, '0'),
    ).join();
    return PracticeDraft(answers: answers, attemptId: id);
  }

  Map<String, dynamic> toJson() => {
    'attempt_id': attemptId,
    'answers': answers,
  };

  factory PracticeDraft.fromJson(Map json) => PracticeDraft(
    answers: Map<String, String>.from(json['answers'] as Map),
    attemptId: json['attempt_id'] as String?,
  );
}
