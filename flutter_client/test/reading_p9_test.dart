import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:storyvocab_flutter/core/network/api_exception.dart';
import 'package:storyvocab_flutter/features/learning/learning_api.dart';
import 'package:storyvocab_flutter/features/story/story.dart';
import 'package:storyvocab_flutter/features/story/story_api.dart';

import 'package:storyvocab_flutter/core/storage/study_draft_store.dart';
import 'package:storyvocab_flutter/features/learning/learning_scope.dart';
import 'package:storyvocab_flutter/features/learning/reading_quiz_page.dart';

import 'support/fakes.dart';
import 'support/learning_flow.dart';
import 'support/reading_p9_flow.dart';

void main() {
  for (final flow in {
    '阅读理解续答、复盘与错题本订正': runReadingQuiz,
    '外刊词形、收藏重试、原文挖空和历史检索': runReadingWords,
  }.entries) {
    testWidgets('360dp 大字 ${flow.key}', (tester) async {
      tester.view.physicalSize = const Size(360, 740);
      tester.view.devicePixelRatio = 1;
      tester.platformDispatcher.textScaleFactorTestValue = 1.3;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
      await flow.value(tester);
    });
  }

  testWidgets('无配套题目时不显示答题入口', (tester) async {
    await openReading(tester, LearningFixture());
    expect(find.text('阅读理解'), findsNothing);
    expect(find.text('开始挖空练习'), findsOneWidget);
  });

  testWidgets('成绩冲突后刷新远端记录，不重复判分', (tester) async {
    final fixture = ReadingFixture()..conflict = true;
    fixture.score = fixture.grade(['A', 'A', 'C'], ReadingFixture.stamp);
    await openReading(tester, fixture);
    for (final label in ['查看解析 · 2 / 3', '只练错题', 'The room', '提交答案']) {
      await hit(tester, find.text(label));
    }
    expect(fixture.submissions.length, 1);
    expect(find.text('答案解析  3 / 3'), findsOneWidget);
  });

  test('批量收藏必须覆盖选词并且来源正确，拒绝不完整判分', () async {
    final fixture = ReadingFixture();
    final story = Story.fromJson(
      await fixture.handle('/generations/entry', null),
    );
    final api = LearningApi(
      FixtureClient(
        (path, body) async => path.endsWith('/words')
            ? {
                'origins': [
                  {'word': 'art', 'story_id': 'entry', 'sentence': 2},
                ],
              }
            : fixture.grade(['A', 'B'], ReadingFixture.stamp),
      ),
    );
    await expectLater(
      api.saveReadingWords('entry', {'recall', 'art'}, 2),
      throwsA(isA<ApiException>()),
    );
    await expectLater(
      api.saveReadingWords('other', {'art'}, 2),
      throwsA(isA<ApiException>()),
    );
    await expectLater(
      api.gradeReading('entry', story.reading, ['A', 'A', 'C']),
      throwsA(isA<ApiException>()),
    );
  });

  testWidgets('关闭分栏后单栏续答，草稿按账号隔离', (tester) async {
    final fixture = ReadingFixture();
    final drafts = MemoryStudyDraftStore();
    final client = FixtureClient(fixture.handle);
    final story = Story.fromJson(
      await fixture.handle('/generations/entry', null),
    );
    Future<void> open(String scope) async {
      await tester.pumpWidget(
        LearningScope(
          api: LearningApi(client),
          canWrite: false,
          child: MaterialApp(
            key: ValueKey(scope),
            home: ReadingQuizPage(
              story: story,
              api: HttpStoryApi(client),
              drafts: drafts,
              scope: scope,
              lines: story.reading.lines,
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      final context = tester.element(find.byType(ReadingQuizPage));
      await LearningScope.of(context).examPreferences.setSplit(false);
      await tester.pumpAndSettle();
      expect(find.byKey(const ValueKey('exam-divider')), findsNothing);
    }

    await open('account1');
    await hit(tester, find.text('In the morning'));
    await open('account2');
    expect(find.text('1. When was the art recalled?'), findsOneWidget);
    await open('account1');
    expect(find.text('2. What seemed new?'), findsOneWidget);
    await hit(tester, find.text('下一题'));
    expect(find.text('第 2 题未答'), findsOneWidget);
    expect(fixture.submissions, isEmpty);
  });

  test('墨墨只发送去重拼写，每千词分批，反复错只取两次及以上', () async {
    final sizes = <int>[];
    final api = LearningApi(
      FixtureClient((path, body) async {
        if (path == '/reviews') {
          return {
            'mastery': [
              {'key': 'art', 'wrong_count': 1},
              {'key': 'recall', 'wrong_count': 2},
            ],
          };
        }
        expect(path, '/study/word-status');
        final spellings = (body as Map)['spellings'] as List;
        sizes.add(spellings.length);
        return {
          'items': [
            for (final spelling in spellings)
              {'spelling': spelling, 'status': 'learned'},
          ],
        };
      }),
    );
    expect(await api.repeatedReadingWords(), {'recall'});
    final statuses = await api.readingStatuses({
      for (int i = 0; i < 1001; i++) 'word$i',
      'word0',
    });
    expect(sizes, [1000, 1]);
    expect(statuses.length, 1001);
  });

  test('挖空位置跳过数字、合并相同词元、保留原形和标点，草稿单独存放', () {
    final story = Story.fromJson({
      'id': 'demo',
      'story': {
        'vocabulary': [
          {
            'word': 'run',
            'forms': ['Ran'],
          },
        ],
        'paragraphs': [
          {'en': '2026: Ran, run.'},
          {'en': "We don’t run."},
        ],
      },
    });
    final index = ReadingIndex(story);
    expect(index.total, 5);
    expect(index.words['run']?.frequency, 3);
    expect(index.words["don't"]?.position, 4);
    final practice = story.withBlanks([1, 4]);
    expect(practice.vocabulary.map((w) => w.word), ['Ran', 'don’t']);
    expect(practice.draftId, isNot(story.draftId));
    expect(
      practice.paragraphs.first.segments.map((s) => s.text).join(),
      '2026: Ran, run.',
    );
    for (final positions in [
      [2, 1],
      [1, 2],
      [6],
      [0],
    ]) {
      expect(() => story.withBlanks(positions), throwsA(isA<ApiException>()));
    }
  });
}
