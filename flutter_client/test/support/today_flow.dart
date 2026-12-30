import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:storyvocab_flutter/core/models/study_goal.dart';
import 'package:storyvocab_flutter/features/study/data/today.dart';
import 'package:storyvocab_flutter/features/study/data/study_models.dart';

import 'fakes.dart';
import 'generation_flow.dart';

class TodayFixture extends FakeStudyApi {
  TodayFixture()
    : super(
        snapshot: StudySnapshot(
          studyDate: dayKey(beijingDay()),
          status: 'ready',
          items: connectedSnapshot().items,
        ),
      );
  int loads = 0;
  bool fail = false;
  @override
  Future<MemoProgress> progress() async {
    loads++;
    if (fail) throw StateError('offline');
    return MemoProgress(
      dayKey(beijingDay()),
      18,
      40,
      const Duration(minutes: 7, seconds: 25),
      fixture: true,
    );
  }

  @override
  Future<List<DifficultWord>> difficult() async => [
    for (final word in ['campus', 'library', 'sketch'])
      DifficultWord(
        word,
        dayKey(beijingDay().subtract(const Duration(days: 1))),
        word != 'library',
      ),
  ];
  @override
  Future<ReviewSummary> reviews() async =>
      const ReviewSummary([1, 2, 3, 4], ['future', 'voice'], 0, null);
}

Future<void> tapToday(WidgetTester tester, Finder target) async {
  await tester.ensureVisible(target);
  await tester.pumpAndSettle();
  await tester.tap(target);
  await tester.pumpAndSettle();
}

Future<void> runTodayFlow(WidgetTester tester) async {
  final api = FakeAuthApi()
    ..loggedIn = true
    ..sessionMode = 'fixture';
  final auth = buildController(api: api);
  final study = TodayFixture();
  await tester.pumpWidget(
    buildApp(
      controller: auth,
      studyApi: study,
      storyApi: FakeStoryApi()..result = generatedStory(),
    ),
  );
  await tester.pumpAndSettle();
  Future<void> tap(String s) => tapToday(tester, find.text(s));
  expect(find.text('18 / 40 词 · 7 分 25 秒'), findsOneWidget);
  await tap('设置学习目标');
  await tap('考研英语一');
  for (final topic in ['科技', '校园', '文化']) {
    await tap(topic);
  }
  expect(
    tester.widget<FilterChip>(find.widgetWithText(FilterChip, '健康')).onSelected,
    isNull,
  );
  await tap('保存目标');
  expect(auth.session!.topics, ['科技', '校园', '文化']);
  expect(auth.session!.goalVersion, 1);
  await tap('考研英语一');
  api.session = api.session.withGoal(const GoalUpdate(StudyGoal('英语六级'), 2));
  await tap('保存目标');
  expect(find.textContaining('其他设备'), findsOneWidget);
  await tap('重新加载');
  expect(
    tester.widget<ChoiceChip>(find.widgetWithText(ChoiceChip, '英语六级')).selected,
    isTrue,
  );
  await tap('清除目标');
  expect(auth.session!.goal, isNull);
  expect(auth.session!.goalVersion, 3);
  await tap('选入前 3 词');
  expect(find.text('已选 3 / 30'), findsOneWidget);
  expect(find.text('待复练 2 词'), findsOneWidget);
  await tap('选入 2 词');
  expect(find.text('已选 5 / 30'), findsOneWidget);
  expect(find.text('词汇掌握度 · 10 词'), findsOneWidget);
  expect(study.loads, 1);
  await tap('The Art Room');
  expect(find.text('开始挖空练习'), findsOneWidget);
  await tester.pageBack();
  await tester.pumpAndSettle();
  expect(study.loads, 2);
  expect(find.text('已选 5 / 30'), findsOneWidget);
}
