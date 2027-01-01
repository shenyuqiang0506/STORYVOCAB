import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:storyvocab_flutter/core/models/session.dart';
import 'package:storyvocab_flutter/core/models/study_goal.dart';
import 'package:storyvocab_flutter/core/storage/study_draft_store.dart';
import 'package:storyvocab_flutter/features/learning/learning_api.dart';
import 'package:storyvocab_flutter/features/story/story.dart';
import 'package:storyvocab_flutter/features/study/data/today.dart';

import 'exam_study_flow.dart';
import 'fakes.dart';
import 'generation_flow.dart';
import 'learning_flow.dart';

Future<void> _back(WidgetTester t) async {
  await t.binding.handlePopRoute();
  await t.pumpAndSettle();
}

Future<void> runTranslation(WidgetTester t) async {
  final fixture = LearningFixture();
  final drafts = MemoryStudyDraftStore();
  final stories = FakeStoryApi()
    ..result = Story.fromJson(LearningFixture.article);
  final posts = <Object?>[];
  await t.pumpWidget(
    buildApp(
      controller: buildController(api: FakeAuthApi()..loggedIn = true),
      drafts: drafts,
      storyApi: stories,
      learning: LearningApi(
        FixtureClient((path, body) async {
          if (path == '/generations/entry/feedback') {
            posts.add(body);
            return {'ok': true};
          }
          return fixture.handle(path, body);
        }),
      ),
    ),
  );
  await t.pumpAndSettle();
  Future<void> tap(String label) => hit(t, find.text(label));
  await tap('阅读');
  await hit(t, find.byTooltip('写作翻译'));
  expect(find.text('最近练习'), findsOneWidget);
  await tap('A second look');
  expect(find.text('天色已晚。'), findsNothing);
  final input = find.byKey(const ValueKey('translation-input'));
  await t.enterText(input, '时间很晚了。');
  await t.pumpAndSettle();
  await tap('查看参考译文');
  expect(find.text('天色已晚。'), findsOneWidget);
  await tap('下一句');
  expect(find.text('2 / 2'), findsOneWidget);
  expect(find.text('隐藏参考译文'), findsNothing);
  await _back(t);
  expect(find.textContaining('继续自译'), findsOneWidget);
  await tap('A second look');
  expect(find.text('2 / 2'), findsOneWidget);
  await tap('上一句');
  expect(t.widget<TextField>(input).controller!.text, '时间很晚了。');
  expect(find.text('天色已晚。'), findsNothing);
  expect(
    drafts.practiceKeys(generationScope).single,
    startsWith('translation:entry:'),
  );
  await hit(t, find.byTooltip('报错与反馈'));
  await tap('其他');
  await tap('提交反馈');
  expect(find.text('请填写问题描述。'), findsOneWidget);
  expect(posts, isEmpty);
  await tap('译文有误');
  Future<void> writeNote(String value) async {
    final field = find.byType(TextField);
    // 发送后键盘收起，设备上再次输入前先点回描述框。
    await hit(t, field);
    await t.enterText(field, value);
    FocusManager.instance.primaryFocus?.unfocus();
    await t.pumpAndSettle();
    expect(t.widget<TextField>(field).controller!.text, value);
  }

  await writeNote(' 首句 ');
  await tap('提交反馈');
  expect(find.text('已收到反馈'), findsOneWidget);
  await writeNote('第一句的时间');
  expect(find.text('更新反馈'), findsOneWidget);
  await tap('更新反馈');
  expect(find.text('已收到反馈'), findsOneWidget);
  expect(posts, [
    {'category': 'translation', 'note': '首句'},
    {'category': 'translation', 'note': '第一句的时间'},
  ]);
  expect(stories.submissions, isEmpty);
  await _back(t);
  await tap('下一句');
  await tap('完成练习');
  expect(find.text('最近练习'), findsOneWidget);
}

class ReportFixture extends ExamStudyFixture {
  @override
  Future<MemoProgress> progress() async => MemoProgress(
    dayKey(beijingDay()),
    12,
    20,
    const Duration(minutes: 5),
    fixture: true,
  );
}

Widget reportApp(LearningFixture fixture, {SharedPreferences? preferences}) =>
    buildApp(
      controller: buildController(
        api: FakeAuthApi(
          session: const Session(
            mode: 'fixture',
            email: 'reader@example.com',
            announcement: '本周阅读安排',
            studyGoal: {
              'exam': '考研英语一',
              'topics': ['科技'],
            },
          ),
        ),
      ),
      studyApi: ReportFixture(),
      learning: LearningApi(FixtureClient(fixture.handle)),
      preferences: preferences,
    );

Future<void> runReport(WidgetTester t) async {
  await t.pumpWidget(reportApp(LearningFixture()));
  await t.pumpAndSettle();
  Future<void> tap(String label) => hit(t, find.text(label));
  await tap('我的');
  await tap('学习报告');
  expect(find.textContaining('2026-12-27 至 2026-12-29'), findsOneWidget);
  expect(find.text('50.0%'), findsNWidgets(2));
  expect(find.textContaining('已完成 12 / 20'), findsOneWidget);
  expect(find.textContaining('已练 3 词'), findsOneWidget);
  await t.ensureVisible(find.text('考研英语一词表'));
  await t.pumpAndSettle();
  expect(find.textContaining('稳定掌握 1 词'), findsOneWidget);
  await _back(t);
  expect(find.text('新功能'), findsOneWidget);
  await tap('更新记录');
  expect(find.text('本周阅读安排'), findsOneWidget);
  await tap('练习记录');
  expect(find.textContaining('比较两轮成绩'), findsOneWidget);
  await _back(t);
  expect(find.text('新功能'), findsNothing);
  await tap('更新记录');
  expect(find.text('以往更新'), findsOneWidget);
}
