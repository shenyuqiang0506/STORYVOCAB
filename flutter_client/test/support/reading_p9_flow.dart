import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:storyvocab_flutter/core/network/api_exception.dart';
import 'package:storyvocab_flutter/features/story/story_page.dart';

import 'learning_flow.dart';

class ReadingFixture extends LearningFixture {
  static const questions = [
    {
      'stem': 'When was the art recalled?',
      'options': ['In the morning', 'At noon', 'At night', 'In winter'],
    },
    {
      'stem': 'What seemed new?',
      'options': ['The book', 'The art', 'The room', 'The street'],
    },
    {
      'stem': 'What was the first scene like?',
      'options': ['Snowy', 'Bright', 'Late', 'Busy'],
    },
  ];
  static const answers = ['A', 'B', 'C'];
  static const stamp = '2026-06-01T01:02:03.000Z';
  bool failed = false, conflict = false;
  Map<String, dynamic>? score;
  final submissions = <Map>[];
  final batches = <Map>[];
  final history = <Map>[];
  Map? practice;

  Map<String, dynamic> grade(List selected, String version) => {
    'checked_at': version,
    'correct': [
      for (final (i, letter) in selected.indexed)
        if (letter == answers[i]) i,
    ].length,
    'items': [
      for (final (i, letter) in selected.indexed)
        {
          'selected': letter,
          'answer': answers[i],
          'explanation': '第 ${i + 1} 题依据',
          'evidence': i == 2 ? 1 : 2,
        },
    ],
  };

  @override
  Future<Map<String, dynamic>> handle(String path, Object? payload) async {
    final body = payload as Map? ?? {};
    switch (path) {
      case '/generations/entry':
        return {
          ...LearningFixture.article,
          'story': {
            ...LearningFixture.article['story'] as Map,
            'questions': questions,
          },
          'comprehension': score,
          'reading_marks': {
            'recalled': ['forget', 'due'],
            'art': ['exam'],
          },
        };
      case '/generations/entry/comprehension':
        submissions.add(body);
        if (conflict) {
          score = grade(answers, '2026-06-01T01:02:05.000Z');
          throw ApiException('作答记录已更新', code: 'score_changed', status: 409);
        }
        return score = body.containsKey('retry')
            ? grade([
                answers.first,
                body['answers'].single,
                answers.last,
              ], '2026-06-01T01:02:04.000Z')
            : grade(body['answers'], stamp);
      case '/reading/history':
        history.add(body);
        return {
          'items': [
            {
              'id': 'entry',
              'title': 'A second look',
              'date': '2026-06-01',
              'publication': 'Paper',
              'level': '四级',
              'difficulty': '基础',
              'sentence': body['q'] == 'art' ? 2 : 0,
              if (body['q'] == 'art') 'excerpt': LearningFixture.passage,
              'errors': [
                if (score != null)
                  {
                    ...questions[1],
                    'selected': 'A',
                    'answer': 'B',
                    'number': 2,
                    'explanation': '第 2 题依据',
                    'evidence': 2,
                    'quote': LearningFixture.passage,
                    'resolved': score!['correct'] == 3,
                  },
              ],
            },
          ],
          'has_more': false,
        };
      case '/generations/entry/words':
        batches.add(body);
        if (failed) throw ApiException('收藏失败');
        return {
          'origins': [
            for (final word in body['words'])
              {'word': word, 'story_id': 'entry', 'sentence': 2},
          ],
        };
      case '/generations/entry/practice':
        practice = body;
        return {
          'attempt_id': body['attempt_id'],
          'total_count': 2,
          'correct_count': 2,
          'answer_items': [
            for (final group in [1, 2])
              {
                'group_id': group,
                'answer': body['answers']['$group'],
                'correct': true,
              },
          ],
        };
      default:
        return super.handle(path, payload);
    }
  }
}

Future<void> backReading(WidgetTester tester) async {
  await tester.pageBack();
  await tester.pumpAndSettle();
}

Future<void> openReading(WidgetTester tester, LearningFixture fixture) async {
  await tester.pumpWidget(fixture.app());
  await tester.pumpAndSettle();
  await hit(tester, find.text('阅读'));
  await hit(tester, find.text('A second look'));
}

Future<void> runReadingQuiz(WidgetTester tester) async {
  final fixture = ReadingFixture();
  Future<void> tap(String label) => hit(tester, find.text(label));
  Future<void> select(String letter) =>
      hit(tester, find.byKey(ValueKey('reading-option-$letter')));
  await openReading(tester, fixture);
  await tap('阅读理解');
  expect(find.byKey(const ValueKey('exam-divider')), findsOneWidget);
  expect(find.textContaining('题依据'), findsNothing);
  await select('A');
  await backReading(tester);
  await tap('阅读理解');
  expect(find.text('2. What seemed new?'), findsOneWidget);
  await select('A');
  await tap('下一题');
  await select('C');
  await tap('提交答案');
  expect(fixture.submissions.single, {
    'answers': ['A', 'A', 'C'],
  });
  expect(find.text('答案解析  2 / 3'), findsOneWidget);
  await tap('下一题');
  expect(find.text('第 2 题依据'), findsOneWidget);
  expect(find.text('早晨再想起那幅作品，感觉焕然一新。'), findsOneWidget);
  await backReading(tester);
  await backReading(tester);
  await tap('A second look');
  await tap('查看解析 · 2 / 3');
  expect(find.text('第 1 题依据'), findsOneWidget);
  await backReading(tester);
  await backReading(tester);
  await hit(tester, find.byTooltip('外刊错题本'));
  expect(fixture.history.last['mistakes'], isTrue);
  await tap('第 2 题 · 待复练');
  await tap('定位原句 · 第 2 句');
  expect(tester.widget<StoryPage>(find.byType(StoryPage)).initialSentence, 2);
  await backReading(tester);
  await tap('只练错题');
  expect(find.text('2. What seemed new?'), findsOneWidget);
  await select('B');
  await tap('提交答案');
  expect(fixture.submissions.last, {
    'answers': ['B'],
    'retry': ReadingFixture.stamp,
  });
  expect(find.text('答案解析  3 / 3'), findsOneWidget);
  await backReading(tester);
  expect(find.text('第 2 题 · 已订正'), findsOneWidget);
  expect(find.text('只练错题'), findsNothing);
}

Future<void> runReadingWords(WidgetTester tester) async {
  final fixture = ReadingFixture()..failed = true;
  Future<void> tap(String label) => hit(tester, find.text(label));
  await openReading(tester, fixture);
  await tap('词汇标记');
  await tap('考纲词');
  await tester.binding.handlePopRoute();
  await tester.pumpAndSettle();
  await tap('阅读总结');
  await tap('目标词');
  await tap('全选当前');
  await tap('收藏 2 词');
  expect(find.text('收藏失败'), findsOneWidget);
  fixture.failed = false;
  await tap('收藏 2 词');
  expect(fixture.batches.last, {
    'words': ['recall', 'art'],
  });
  expect(fixture.batches.length, 2);
  await tap('原文挖空');
  await tester.enterText(find.byKey(const ValueKey('answer-1')), 'Recalled');
  await tester.enterText(find.byKey(const ValueKey('answer-2')), 'art');
  await tester.testTextInput.receiveAction(TextInputAction.done);
  await tester.pumpAndSettle();
  await tap('提交答案  2 / 2');
  expect(fixture.practice?['positions'], [4, 9]);
  expect(find.text('2 / 2'), findsOneWidget);
  await tap('返回阅读');
  await hit(tester, find.byTooltip('定位 recall 第 2 句'));
  expect(find.text('精读'), findsOneWidget);
  await backReading(tester);
  await hit(tester, find.byTooltip('阅读历史'));
  await tester.enterText(find.byType(TextField), 'art');
  await tester.testTextInput.receiveAction(TextInputAction.search);
  await tester.pumpAndSettle();
  await hit(tester, find.byTooltip('筛选'));
  await tap('四级');
  await tap('基础');
  await tap('应用筛选');
  expect(fixture.history.last, {
    'q': 'art',
    'level': '四级',
    'difficulty': '基础',
    'date': '',
    'page': 1,
    'mistakes': false,
  });
  await tap(LearningFixture.passage);
  expect(tester.widget<StoryPage>(find.byType(StoryPage)).initialSentence, 2);
}
