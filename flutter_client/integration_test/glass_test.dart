import 'package:flutter/foundation.dart';
import 'package:flutter/rendering.dart' show RenderUiKitView;
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:storyvocab_flutter/core/models/study_goal.dart';
import 'package:storyvocab_flutter/features/study/study_navigation.dart';

import '../test/support/fakes.dart';
import '../test/support/today_flow.dart';

void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();
  testWidgets('iOS 26 原生五栏与 Flutter 返回同步', (tester) async {
    final api = FakeAuthApi()
      ..loggedIn = true
      ..sessionMode = 'fixture';
    api.session = api.session.withGoal(
      GoalUpdate(
        StudyGoal(
          '英语六级',
          date: dayKey(beijingDay().add(const Duration(days: 25))),
          topics: const ['科技', '校园'],
        ),
        1,
      ),
    );
    await tester.pumpWidget(
      buildApp(
        controller: buildController(api: api),
        studyApi: TodayFixture(),
      ),
    );
    await tester.pumpAndSettle();
    await tester.pump(const Duration(seconds: 1));
    await tester.pumpAndSettle();
    expect(find.byType(NavigationBar), findsNothing);
    expect(find.byType(UiKitView), findsOneWidget);
    final view = tester.allRenderObjects.whereType<RenderUiKitView>().single;
    final name = 'storyvocab/study-tabs/${view.viewController.id}';
    final channel = MethodChannel(name);
    expect(await channel.invokeMethod<bool>('select', 0), true);
    Future<void> capture(String stage) async {
      if (const bool.fromEnvironment('P8_CAPTURE')) {
        debugPrint('P8_${stage}_READY');
        await tester.pump(const Duration(seconds: 4));
      }
    }

    await capture('HOME');
    await tapToday(tester, find.byKey(const ValueKey('study-goal')));
    expect(find.text('学习目标'), findsOneWidget);
    await capture('GOAL');
    await tester.pageBack();
    await tester.pumpAndSettle();
    await tester.ensureVisible(find.text('还没有练习记录'));
    await tester.pumpAndSettle();
    expect(find.text('全部历史').hitTestable(), findsOneWidget);
    await capture('REVIEW');
    for (final i in [1, 2, 3, 4]) {
      expect(await channel.invokeMethod<bool>('select', i), true);
      await tester.binding.defaultBinaryMessenger.handlePlatformMessage(
        name,
        const StandardMethodCodec().encodeMethodCall(MethodCall('selected', i)),
        (_) {},
      );
      await tester.pumpAndSettle();
      expect(
        tester.widget<StudyNavigation>(find.byType(StudyNavigation)).index,
        i,
      );
    }
    expect(find.text('账号与数据'), findsOneWidget);
    await capture('ACCOUNT');
    final logout = find.text('退出登录');
    await tester.ensureVisible(logout);
    await tester.pumpAndSettle();
    expect(logout.hitTestable(), findsOneWidget);
    expect(
      tester.getBottomLeft(logout).dy,
      lessThanOrEqualTo(tester.getTopLeft(find.byType(UiKitView)).dy),
    );
    expect(find.byType(NavigationBar), findsNothing);
    await tester.binding.handlePopRoute();
    await tester.pumpAndSettle();
    expect(
      tester.widget<StudyNavigation>(find.byType(StudyNavigation)).index,
      0,
    );
    expect(find.byType(UiKitView), findsOneWidget);
    await tester.binding.defaultBinaryMessenger.handlePlatformMessage(
      name,
      const StandardMethodCodec().encodeMethodCall(
        const MethodCall('fallback'),
      ),
      (_) {},
    );
    await tester.pumpAndSettle();
    expect(find.byType(UiKitView), findsNothing);
    expect(
      tester.widget<NavigationBar>(find.byType(NavigationBar)).selectedIndex,
      0,
    );
  }, skip: !glassPrototype || defaultTargetPlatform != TargetPlatform.iOS);
}
