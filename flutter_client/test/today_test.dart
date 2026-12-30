import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:storyvocab_flutter/core/models/session.dart';
import 'package:storyvocab_flutter/core/models/study_goal.dart';
import 'package:storyvocab_flutter/core/network/api_exception.dart';
import 'package:storyvocab_flutter/features/auth/data/auth_api.dart';
import 'package:storyvocab_flutter/features/mobile/mobile_tools.dart';
import 'package:storyvocab_flutter/features/study/data/study_api.dart';
import 'package:storyvocab_flutter/features/study/data/today.dart';
import 'package:storyvocab_flutter/features/study/study_navigation.dart';
import 'package:storyvocab_flutter/features/learning/learning_api.dart';

import 'support/fakes.dart';
import 'support/learning_flow.dart';
import 'support/today_flow.dart';

class _FlashToday extends TodayFixture {
  int reviewsLoaded = 0;
  @override
  Future<ReviewSummary> reviews() async {
    reviewsLoaded++;
    return reviewsLoaded == 1
        ? const ReviewSummary([1, 0, 0, 0], ['recall'], 1, null)
        : const ReviewSummary([0, 1, 0, 0], [], 0, '2027-01-01');
  }
}

void main() {
  test('北京时间跨日、闰日、考试当日与已结束', () {
    const goal = StudyGoal('英语四级', date: '2028-02-29');
    expect(
      goal.caption(beijingDay(DateTime.utc(2028, 2, 28, 15, 59))),
      '英语四级 · 还有 1 天',
    );
    expect(
      goal.caption(beijingDay(DateTime.utc(2028, 2, 28, 16))),
      '英语四级 · 今天考试',
    );
    expect(
      goal.caption(beijingDay(DateTime.utc(2028, 2, 29, 16))),
      '英语四级 · 已结束',
    );
    expect(StudyGoal.parse({...goal.toJson(), 'date': '2027-02-29'}), isNull);
    expect(
      StudyGoal.parse({
        ...goal.toJson(),
        'topics': ['教育', '教育'],
      }),
      isNull,
    );
    expect(
      StudyGoal.parse({
        ...goal.toJson(),
        'topics': ['教育', '科技', '文化', '校园'],
      }),
      isNull,
    );
  });
  test('按版本保存和清空，保留邮箱、连接状态和主题', () async {
    const goal = StudyGoal('考研英语二', topics: ['科技']);
    var version = 4;
    final client = FixtureClient((path, body) async {
      expect(path, '/account/study-goal');
      expect(body, {
        'goal': version == 4 ? goal.toJson() : null,
        'version': version,
      });
      return {'study_goal': (body as Map)['goal'], 'goal_version': ++version};
    });
    final api = HttpAuthApi(client);
    final session = Session.fromJson({
      'email': 'test@example.test',
      'mode': 'token',
      'goal_version': 4,
    });
    final saved = session.withGoal(
      await api.saveGoal(goal, session.goalVersion),
    );
    expect(saved.topics, ['科技']);
    expect(saved.mode, 'token');
    final cleared = saved.withGoal(await api.saveGoal(null, saved.goalVersion));
    expect(cleared.goalVersion, 6);
    expect(cleared.topics, isEmpty);
    expect(cleared.email, session.email);
  });
  test('进度缺少计划数不显示百分比，难词按词形去重，掌握度取四级计数', () async {
    final api = HttpStudyApi(
      FixtureClient(
        (path, _) async => switch (path) {
          '/study/progress' => {
            'finished': 7,
            'total': null,
            'study_time_ms': 500,
            'study_date': '2026-12-30',
            'source': 'token',
          },
          '/study/recent-difficult' => {
            'items': [
              for (final w in ['Art', 'art', 'two words'])
                {
                  'spelling': w,
                  'study_date': '2026-12-29',
                  'first_response': 'FORGET',
                },
            ],
          },
          '/reviews' => {
            'due': ['book'],
            'mastery_counts': {
              'struggling': 1,
              'learning': 2,
              'familiar': 3,
              'mastered': 5,
            },
            'flash_available': 1,
          },
          _ => throw StateError(path),
        },
      ),
    );
    final progress = await api.progress();
    expect(progress.total, isNull);
    expect(progress.elapsed, '不足 1 秒');
    expect((await api.difficult()).single.word, 'art');
    expect((await api.reviews()).total, 11);
    expect(
      () => MemoProgress.fromJson({'finished': -1}),
      throwsA(isA<ApiException>()),
    );
  });
  testWidgets('小屏大字号设置目标、处理冲突、清除并从难词回到练习', (tester) async {
    tester.view.physicalSize = const Size(360, 740);
    tester.view.devicePixelRatio = 1;
    tester.platformDispatcher.textScaleFactorTestValue = 1.3;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
    await runTodayFlow(tester);
  });
  testWidgets('未连接跳过墨墨接口，网页目标刷新，日历支持移除日期', (tester) async {
    final api = FakeAuthApi()..loggedIn = true;
    final auth = buildController(api: api);
    final study = TodayFixture()..fetchError = ApiException('今日词暂不可用');
    await tester.pumpWidget(buildApp(controller: auth, studyApi: study));
    await tester.pumpAndSettle();
    expect(study.loads, 0);
    await tester.enterText(
      find.byKey(const ValueKey('manual-word-input')),
      'art room',
    );
    await tapToday(tester, find.text('添加'));
    expect(find.text('已选 2 / 30'), findsOneWidget);
    api.session = api.session.withGoal(const GoalUpdate(StudyGoal('日常英语'), 8));
    final scroll = tester.state<ScrollableState>(
      find
          .descendant(
            of: find.byKey(const PageStorageKey('desk-scroll')),
            matching: find.byType(Scrollable),
          )
          .first,
    );
    scroll.position.jumpTo(0);
    final before = api.fetchCount;
    await tester.pumpAndSettle();
    await tester.drag(
      find.byKey(const PageStorageKey('desk-scroll')),
      const Offset(0, 480),
    );
    await tester.pumpAndSettle();
    expect(api.fetchCount, before + 1);
    expect(auth.session?.goal?.exam, '日常英语');
    expect(find.text('日常英语'), findsOneWidget);
    await tapToday(tester, find.text('日常英语'));
    await tapToday(tester, find.text('考试日期（可选）'));
    expect(
      Localizations.localeOf(tester.element(find.byType(CalendarDatePicker)))
          .languageCode,
      'zh',
    );
    await tapToday(tester, find.text('确定'));
    expect(find.text(dayKey(beijingDay())), findsOneWidget);
    await tapToday(tester, find.byTooltip('移除日期'));
    await tapToday(tester, find.text('保存目标'));
    expect(auth.session?.goal?.date, '');
    expect(study.loads, 0);
  });
  testWidgets('单项失败只重试进度，保留原有复习内容', (tester) async {
    final api = FakeAuthApi()
      ..loggedIn = true
      ..sessionMode = 'token';
    final study = TodayFixture()..fail = true;
    await tester.pumpWidget(
      buildApp(
        controller: buildController(api: api),
        studyApi: study,
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('墨墨进度加载失败'), findsOneWidget);
    expect(find.text('待复练 2 词'), findsOneWidget);
    study.fail = false;
    await tapToday(tester, find.text('重试'));
    expect(study.loads, 2);
    expect(find.text('模拟进度'), findsOneWidget);
  });
  testWidgets('首页闪练使用到期题目，交卷返回后刷新下次复练日期', (tester) async {
    final study = _FlashToday();
    final fixture = LearningFixture();
    await tester.pumpWidget(
      buildApp(
        controller: buildController(api: FakeAuthApi()..loggedIn = true),
        learning: LearningApi(FixtureClient(fixture.handle)),
        studyApi: study,
      ),
    );
    await tester.pumpAndSettle();
    await tapToday(tester, find.text('开始闪练'));
    expect(fixture.calls.first.path, '/reviews/flash?limit=8');
    await tapToday(tester, find.text('Recalled'));
    await tapToday(tester, find.text('提交闪练'));
    expect(find.text('答对 1 / 1'), findsOneWidget);
    await tester.pageBack();
    await tester.pumpAndSettle();
    expect(study.reviewsLoaded, 2);
    expect(find.text('下次复练 2027-01-01'), findsOneWidget);
    expect(find.text('开始闪练'), findsNothing);
  });
  testWidgets('冲突重载失败保留已选方向，恢复后显示服务器新版本', (tester) async {
    final api = FakeAuthApi()..loggedIn = true;
    final auth = buildController(api: api);
    await tester.pumpWidget(buildApp(controller: auth));
    await tester.pumpAndSettle();
    await tapToday(tester, find.text('设置学习目标'));
    await tapToday(tester, find.text('考研英语二'));
    api.session = api.session.withGoal(const GoalUpdate(StudyGoal('英语六级'), 1));
    await tapToday(tester, find.text('保存目标'));
    api.fetchError = ApiException('网络暂不可用');
    await tapToday(tester, find.text('重新加载'));
    expect(find.text('网络暂不可用'), findsOneWidget);
    expect(
      tester
          .widget<ChoiceChip>(find.widgetWithText(ChoiceChip, '考研英语二'))
          .selected,
      isTrue,
    );
    api.fetchError = null;
    await tapToday(tester, find.text('重新加载'));
    expect(auth.session?.goal?.exam, '英语六级');
    expect(find.text('网络暂不可用'), findsNothing);
  });
  testWidgets('键盘弹出收起后恢复原导航项和返回行为', (tester) async {
    await tester.pumpWidget(
      buildApp(
        controller: buildController(api: FakeAuthApi()..loggedIn = true),
      ),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.text('我的'));
    await tester.pumpAndSettle();
    addTearDown(tester.view.resetViewInsets);
    tester.view.viewInsets = const FakeViewPadding(bottom: 250);
    await tester.pumpAndSettle();
    expect(find.byType(StudyNavigation), findsNothing);
    tester.view.resetViewInsets();
    await tester.pumpAndSettle();
    expect(
      tester.widget<NavigationBar>(find.byType(NavigationBar)).selectedIndex,
      4,
    );
    await tester.binding.handlePopRoute();
    await tester.pumpAndSettle();
    expect(
      tester.widget<NavigationBar>(find.byType(NavigationBar)).selectedIndex,
      0,
    );
  });
  testWidgets('iOS 旧系统或平台不可用时只显示一套 Flutter 导航', (tester) async {
    debugDefaultTargetPlatformOverride = TargetPlatform.iOS;
    final messenger =
        TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
    try {
      for (final supported in [false, null]) {
        messenger.setMockMethodCallHandler(MobileTools.channel, (call) async {
          if (supported == null) throw PlatformException(code: 'missing');
          return supported;
        });
        int selected = 2;
        await tester.pumpWidget(
          MaterialApp(
            home: Scaffold(
              bottomNavigationBar: StudyNavigation(
                key: ValueKey(supported),
                index: 2,
                enabled: true,
                prototype: true,
                select: (v) => selected = v,
              ),
            ),
          ),
        );
        await tester.pumpAndSettle();
        expect(find.byType(UiKitView), findsNothing);
        expect(
          tester
              .widget<NavigationBar>(find.byType(NavigationBar))
              .selectedIndex,
          2,
        );
        await tester.tap(find.text('我的'));
        expect(selected, 4);
      }
    } finally {
      messenger.setMockMethodCallHandler(MobileTools.channel, null);
      debugDefaultTargetPlatformOverride = null;
    }
  });
}
