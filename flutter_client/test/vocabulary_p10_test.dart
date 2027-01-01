import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:storyvocab_flutter/core/network/api_exception.dart';
import 'package:storyvocab_flutter/features/learning/exam_word_index.dart';
import 'package:storyvocab_flutter/features/learning/learning_api.dart';
import 'package:storyvocab_flutter/features/learning/learning_models.dart';
import 'package:storyvocab_flutter/features/learning/vocabulary_filters.dart';
import 'package:storyvocab_flutter/features/story/story.dart';

import 'support/fakes.dart';
import 'support/learning_flow.dart';
import 'support/vocabulary_flow.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  setUpAll(() async {
    await ExamWordIndex.load();
  });
  for (final flow in {
    '查词、原形查询与跨篇返回': runDictionaryFlow,
    '收藏、原句复练、只练错词、近期难词': runVocabularyFlow,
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
  testWidgets('长列表从词典返回后保留原滚动位置和已收藏筛选', (tester) async {
    final fixture = VocabularyFixture()..saved = true;
    fixture.extra.addAll('abcdefghijklmnop'.split('').map((v) => 'term$v'));
    await openBook(tester, fixture);
    await hit(tester, find.text('已收藏'));
    final list = find.byType(ListView);
    final target = find.text('recall');
    await tester.dragUntilVisible(target, list, const Offset(0, -220));
    await tester.ensureVisible(target);
    await tester.pumpAndSettle();
    final scroll = tester.widget<ListView>(list).controller!;
    final before = scroll.offset;
    expect(before, greaterThan(0));
    await tester.tap(target);
    await tester.pumpAndSettle();
    await hit(tester, find.text('A different day'));
    await tester.pageBack();
    await tester.pumpAndSettle();
    await closeVocabularySheet(tester);
    expect(
      tester
          .widget<ChoiceChip>(find.widgetWithText(ChoiceChip, '已收藏'))
          .selected,
      isTrue,
    );
    expect(scroll.offset, closeTo(before, .1));
  });

  testWidgets('无原句的勾选保留给墨墨操作，原句复练只提交有出处的词', (tester) async {
    final fixture = VocabularyFixture();
    await openBook(tester, fixture);
    for (final word in ['recall', 'quiet']) {
      await hit(
        tester,
        find.descendant(
          of: find.byKey(ValueKey('vocab-$word')),
          matching: find.byType(Checkbox),
        ),
      );
    }
    expect(find.text('墨墨操作'), findsOneWidget);
    await hit(tester, find.text('原句复练 · 1'));
    expect(fixture.bodies('/vocabulary/flash').single, {
      'words': ['recall'],
    });
    await tester.pageBack();
    await tester.pumpAndSettle();
    expect(
      tester
          .widgetList<Checkbox>(find.byType(Checkbox))
          .where((c) => c.value == true),
      hasLength(2),
    );
  });
  testWidgets('独立查词不会向空词库自动写入', (tester) async {
    final fixture = VocabularyFixture()..empty = true;
    await openBook(tester, fixture);
    await tester.enterText(find.byType(TextField), 'recall');
    await tester.testTextInput.receiveAction(TextInputAction.search);
    await tester.pumpAndSettle();
    expect(find.text('回想；召回'), findsOneWidget);
    expect(find.text('2 篇 · 2 条原句'), findsOneWidget);
    expect(fixture.requests.where((r) => r.path.endsWith('/word')), isEmpty);
  });
  testWidgets('词库不可用也能查词，邮箱账号不查询墨墨', (tester) async {
    final fixture = VocabularyFixture()..failBook = true;
    await openBook(tester, fixture, mode: 'email');
    expect(find.text('词库暂时不可用'), findsOneWidget);
    await tester.enterText(find.byType(TextField), ' Unlisted ');
    await tester.testTextInput.receiveAction(TextInputAction.search);
    await tester.pumpAndSettle();
    expect(find.text('暂无释义和例句'), findsOneWidget);
    expect(find.text('查看墨墨学习记录'), findsNothing);
    expect(fixture.bodies('/study/records'), isEmpty);
  });
  testWidgets('墨墨查询独立重试，词库例句和同篇词典例句去重，按来源收藏', (tester) async {
    final fixture = VocabularyFixture()..failRecords = true;
    await openBook(tester, fixture);
    await hit(tester, find.text('recall'));
    expect(find.text('2 篇 · 2 条原句'), findsOneWidget);
    await hit(tester, find.text('查看墨墨学习记录'));
    expect(find.text('记录查询失败'), findsOneWidget);
    fixture.failRecords = false;
    await hit(tester, find.text('重试查询'));
    expect(fixture.bodies('/study/records').last, {
      'spellings': ['recall'],
    });
    expect(fixture.bodies('/dictionary?word=recall').length, 1);
    expect(find.text('暂无安排'), findsOneWidget);
    await hit(tester, find.byTooltip('收藏 recall 和原句').last);
    expect(fixture.bodies('/generations/second/word').single['sentence'], 2);
    expect(find.byTooltip('已收藏此原句'), findsOneWidget);
  });
  testWidgets('只匹配标题和释义时不自动提交查词，待复习与错词分开筛选', (tester) async {
    await openBook(tester, VocabularyFixture());
    await hit(tester, find.text('待复习'));
    expect(find.text('art'), findsNothing);
    await hit(tester, find.text('错词'));
    expect(find.text('quiet'), findsNothing);
    for (final query in ['A second', '想起']) {
      await tester.enterText(find.byType(TextField), query);
      await tester.pumpAndSettle();
      expect(find.text('recall'), findsOneWidget);
      expect(find.textContaining('查词 '), findsNothing);
    }
  });
  test('ECDICT 词表按原形和拼写匹配，未练习与来源交叉筛选', () async {
    final index = await ExamWordIndex.load();
    expect(index.license, contains('MIT License'));
    final row = WordInfo({
      'word': 'recalled',
      'headword': 'recall',
      'sources': ['import'],
    });
    expect(
      const VocabularyFilters(
        source: 'import',
        level: 'new',
        exam: 'ky',
      ).matches(row, index),
      isTrue,
    );
    expect(
      const VocabularyFilters(level: 'mastered').matches(row, index),
      isFalse,
    );
    expect(
      const VocabularyFilters(source: 'reading').matches(row, index),
      isFalse,
    );
  });

  test('匹配双语复句、词形高亮、相同文本跨篇保留、无关句不误跳', () {
    final detail = Story.fromJson({
      'id': 'story',
      'story': {
        'paragraphs': [
          {
            'sentences': [
              {'en': 'She left. He ran.', 'zh': '她走了，他跑了。'},
            ],
          },
        ],
      },
    }).reading;
    final example = Example({
      'story_id': 'story',
      'segments': [
        {'text': 'He '},
        {'text': 'ran', 'hit': true},
        {'text': '.'},
      ],
    });
    expect(example.locate(detail), 1);
    expect(example.hits, {'ran'});
    expect(Example({'en': 'He walked.', 'sentence': 1}).locate(detail), 0);
    expect(
      mergeExamples(
        [example],
        [
          Example({'story_id': 'other', 'en': example.en}),
        ],
      ),
      hasLength(2),
    );
  });
  test('拒绝其他拼写的学习记录、无效输入和错位的原句复练', () async {
    final api = LearningApi(
      FixtureClient((path, body) async {
        if (path == '/study/records') {
          return {
            'records': [],
            'feedback': [
              {
                'spelling': 'someone',
                'study_date': '2026-12-20',
                'first_response': 'FORGET',
              },
            ],
          };
        }
        if (path == '/vocabulary/flash') {
          return {
            'items': [
              {
                'word': 'other',
                'story_id': 'id',
                'surface': 'other',
                'sentence': 1,
                'segments': [
                  {'hit': true, 'text': 'other'},
                ],
                'options': ['other'],
              },
            ],
          };
        }
        fail('无效输入不应发出请求');
      }),
    );
    await expectLater(
      api.studyRecords('art', 'art'),
      throwsA(isA<ApiException>()),
    );
    await expectLater(
      api.dictionary('two words'),
      throwsA(isA<ApiException>()),
    );
    await expectLater(api.flash(['art']), throwsA(isA<ApiException>()));
  });
}
