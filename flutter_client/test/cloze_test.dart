import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:storyvocab_flutter/features/practice/practice.dart';
import 'package:storyvocab_flutter/features/story/story.dart';

void main() {
  final samples =
      jsonDecode(File('test/fixtures/cloze.json').readAsStringSync()) as List;
  for (final sample in samples) {
    test('与 shared/cloze.mjs 一致 · ${sample['name']}', () {
      final words = [
        for (final item in sample['vocabulary']) StoryWord.fromJson(item),
      ];
      final segments = Cloze(words).segment(sample['text']);
      expect([
        for (final s in segments) {'text': s.text, 'group_id': ?s.group},
      ], sample['segments']);
      final score = PracticeResult.fromJson(
        {...sample['result'] as Map, 'attempt_id': 'test-001'},
        attemptId: 'test-001',
        total: words.length,
      );
      expect(score.correct, sample['result']['correct_count']);
      for (final item in score.items) {
        final row = sample['result']['answer_items'][item.group - 1];
        expect((item.answer, item.correct), (row['answer'], row['correct']));
      }
    });
  }
}
