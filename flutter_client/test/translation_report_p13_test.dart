import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:storyvocab_flutter/core/models/practice_draft.dart';
import 'package:storyvocab_flutter/core/network/api_exception.dart';
import 'package:storyvocab_flutter/core/storage/study_draft_store.dart';
import 'package:storyvocab_flutter/features/learning/exam_word_index.dart';
import 'package:storyvocab_flutter/features/learning/learning_api.dart';
import 'package:storyvocab_flutter/features/learning/learning_models.dart';
import 'package:storyvocab_flutter/features/learning/translation_page.dart';
import 'package:storyvocab_flutter/features/story/story.dart';

import 'support/fakes.dart';
import 'support/learning_flow.dart';
import 'support/p13_flow.dart';

class _Partial extends LearningFixture {
  int attempts = 0;
  @override
  Future<Map<String, dynamic>> handle(String path, Object? payload) async {
    if (path == '/stats/forget?days=30' && ++attempts == 1) {
      throw ApiException('反馈统计加载失败');
    }
    return super.handle(path, payload);
  }
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  setUpAll(() async {
    await ExamWordIndex.load();
  });
  for (final flow in {
    '逐句自译和报错更新': runTranslation,
    '学习报告及以往更新': runReport,
  }.entries) {
    testWidgets('360dp 大字 ${flow.key}', (t) async {
      t.view.physicalSize = const Size(360, 740);
      t.view.devicePixelRatio = 1;
      t.platformDispatcher.textScaleFactorTestValue = 1.3;
      addTearDown(t.view.resetPhysicalSize);
      addTearDown(t.view.resetDevicePixelRatio);
      addTearDown(t.platformDispatcher.clearTextScaleFactorTestValue);
      await flow.value(t);
    });
  }
  testWidgets('写作翻译导入后直接自译，返回刷新最近练习', (t) async {
    final stories = FakeStoryApi();
    await t.pumpWidget(
      buildApp(
        controller: buildController(api: FakeAuthApi()..loggedIn = true),
        storyApi: stories,
        learning: LearningApi(FixtureClient(LearningFixture().handle)),
      ),
    );
    await t.pumpAndSettle();
    Future<void> tap(String label) => hit(t, find.text(label));
    Future<void> key(String name) => hit(t, find.byKey(ValueKey(name)));
    await tap('阅读');
    await tap('写作翻译');
    await tap('导入双语短文');
    await t.enterText(
      find.byKey(const ValueKey('import-en')),
      'Birds fly home.',
    );
    await t.enterText(find.byKey(const ValueKey('import-zh')), '鸟儿飞回家。');
    await t.pumpAndSettle();
    await key('choose-targets');
    await key('target-birds');
    await key('target-fly');
    await tap('确定  2 / 30');
    await tap('导入并自译');
    expect(find.text('逐句自译'), findsOneWidget);
    expect(find.text('鸟儿飞回家。'), findsNothing);
    await tap('查看参考译文');
    expect(find.text('鸟儿飞回家。'), findsOneWidget);
    await tap('完成练习');
    expect(find.text('The Saturday Sketch'), findsOneWidget);
    expect(stories.importCount, 1);
  });
  test('整段翻译和无译文的旧短文不拆错句对', () {
    final story = Story.fromJson({
      'id': 'intro',
      'story': {
        'title': 'At sea',
        'paragraphs': [
          {'en': 'The sun rose. We left.', 'zh': '日出后我们离开了。'},
          {'en': 'At last.'},
        ],
      },
    });
    expect(translationUnits(story), [
      (en: 'The sun rose. We left.', zh: '日出后我们离开了。', paragraph: true),
      (en: 'At last.', zh: '', paragraph: false),
    ]);
  });
  testWidgets('同篇原文修改不套用旧译稿，同一句补译后保留译稿', (t) async {
    final drafts = MemoryStudyDraftStore();
    final story = Story.fromJson(LearningFixture.article);
    final input = find.byKey(const ValueKey('translation-input'));
    Future<void> open(String en, String zh) async {
      await t.pumpWidget(
        MaterialApp(
          home: TranslationPage(
            key: UniqueKey(),
            story: story,
            drafts: drafts,
            scope: 'account',
            lines: [
              [(en: en, zh: zh)],
            ],
          ),
        ),
      );
      await t.pumpAndSettle();
    }

    await open('It was late.', '');
    expect(find.text('暂无参考译文'), findsOneWidget);
    await t.enterText(input, '天晚了');
    await open('Time passed.', '时间过去了。');
    expect(t.widget<TextField>(input).controller!.text, isEmpty);
    await open('It was late.', '天色已晚。');
    expect(t.widget<TextField>(input).controller!.text, '天晚了');
    await hit(t, find.text('查看参考译文'));
    expect(find.text('天色已晚。'), findsOneWidget);
    await hit(t, find.text('隐藏参考译文'));
    expect(find.text('天色已晚。'), findsNothing);
  });
  test('按账号和文章隔离，自译游标只写入本机', () async {
    SharedPreferences.setMockInitialValues({});
    final prefs = await SharedPreferences.getInstance();
    final store = SharedPreferencesStudyDraftStore(prefs);
    final draft = PracticeDraft(answers: {'0': '我的译文'}, cursor: 1);
    expect(draft.toJson(), isNot(contains('cursor')));
    for (final account in ['one', 'two']) {
      for (final id in ['abc', 'abcd']) {
        await store.savePractice(account, 'translation:$id:hash', draft);
      }
    }
    await store.clearStoryDrafts('one', 'abc');
    expect(store.practiceKeys('one'), ['translation:abcd:hash']);
    await store.clearHistoryDrafts('one');
    expect(store.practiceKeys('one'), isEmpty);
    final restored = SharedPreferencesStudyDraftStore(prefs)
        .readPractice('two', 'translation:abc:hash');
    expect(restored?.cursor, 1);
    expect(restored?.answers['0'], '我的译文');
    await store.clearAccountDrafts('two');
    expect(store.practiceKeys('two'), isEmpty);
  });
  test('反馈类型、长度、失败回执', () async {
    final calls = <Object?>[];
    final api = LearningApi(
      FixtureClient((path, body) async {
        calls.add(body);
        return {'ok': calls.length > 1};
      }),
    );
    final error = throwsA(isA<ApiException>());
    await expectLater(api.feedback('id', FeedbackKind.other, ' '), error);
    await expectLater(
      api.feedback('id', FeedbackKind.answer, 'a' * 501),
      error,
    );
    expect(calls, isEmpty);
    await expectLater(api.feedback('id', FeedbackKind.answer, ''), error);
    await api.feedback('id', FeedbackKind.meaning, '词义');
    expect(calls, [
      {'category': 'answer', 'note': ''},
      {'category': 'meaning', 'note': '词义'},
    ]);
  });
  test('首次反馈排除未分类，空样本不显示占比，拒绝冲突日期和总量', () {
    final json = {
      'dates': ['2026-12-30'],
      'counts': {'FORGET': 1, 'VAGUE': 2},
      'sample_count': 3,
      'missing': 9,
      'difficult': [],
    };
    expect(StudyReport(json).percentage('FORGET'), '33.3%');
    expect(StudyReport(json).range, '2026-12-30');
    expect(
      StudyReport({...json, 'counts': {}, 'sample_count': 0})
          .percentage('FORGET'),
      '—',
    );
    for (final invalid in [
      {'sample_count': 4},
      {
        'dates': ['2026-02-30'],
      },
      {
        'dates': ['2026-12-30', '2026-12-30'],
      },
    ]) {
      expect(
        () => StudyReport({...json, ...invalid}),
        throwsA(isA<ApiException>()),
      );
    }
  });
  testWidgets('未同步墨墨记录时仍显示本地账号的累计掌握度', (t) async {
    final study = ReportFixture();
    await t.pumpWidget(
      buildApp(
        controller: buildController(api: FakeAuthApi()..loggedIn = true),
        studyApi: study,
        learning: LearningApi(
          FixtureClient(
            (path, body) async => {
              'dates': [],
              'counts': {},
              'sample_count': 0,
              'missing': 0,
              'difficult': [],
            },
          ),
        ),
      ),
    );
    await t.pumpAndSettle();
    await hit(t, find.text('我的'));
    await hit(t, find.text('学习报告'));
    expect(find.text('近 30 天还没有同步记录'), findsOneWidget);
    expect(find.text('今日墨墨进度'), findsNothing);
    expect(find.textContaining('已练 3 词'), findsOneWidget);
    expect(find.textContaining('%'), findsNothing);
  });

  testWidgets('首次反馈请求失败可单独重试，掌握度仍可查看', (t) async {
    final fixture = _Partial();
    await t.pumpWidget(reportApp(fixture));
    await t.pumpAndSettle();
    await hit(t, find.text('我的'));
    await hit(t, find.text('学习报告'));
    expect(find.text('反馈统计加载失败'), findsOneWidget);
    expect(find.textContaining('已练 3 词'), findsOneWidget);
    await hit(t, find.text('重试'));
    expect(find.textContaining('覆盖 3 天'), findsOneWidget);
    expect(fixture.attempts, 2);
  });
  testWidgets('重启后仍可回看更新，已读不再提示', (t) async {
    SharedPreferences.setMockInitialValues({});
    final prefs = await SharedPreferences.getInstance();
    for (final first in [true, false]) {
      await t.pumpWidget(reportApp(LearningFixture(), preferences: prefs));
      await t.pumpAndSettle();
      await hit(t, find.text('我的'));
      expect(find.text('新功能'), first ? findsOneWidget : findsNothing);
      await hit(t, find.text('更新记录'));
      expect(find.text('以往更新'), findsOneWidget);
      await t.binding.handlePopRoute();
      await t.pumpAndSettle();
      await t.pumpWidget(const SizedBox.shrink());
      await t.pumpAndSettle();
    }
  });
}
