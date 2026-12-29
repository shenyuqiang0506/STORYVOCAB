import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:storyvocab_flutter/app/theme.dart';
import 'package:storyvocab_flutter/core/network/api_exception.dart';
import 'package:storyvocab_flutter/features/auth/auth_controller.dart';
import 'package:storyvocab_flutter/features/auth/login_page.dart';

import 'support/fakes.dart';

void main() {
  testWidgets('启动后显示登录页，并可切换到邀请制注册', (tester) async {
    final api = FakeAuthApi(session: publicSession(registrationMode: 'invite'));
    final controller = buildController(api: api);
    await tester.pumpWidget(buildApp(controller: controller));
    await tester.pumpAndSettle();

    expect(find.widgetWithText(ElevatedButton, '登录'), findsOneWidget);
    expect(find.text('服务器地址'), findsNothing);
    expect(api.fetchCount, 1);

    await tester.tap(find.widgetWithText(TextButton, '注册新账号'));
    await tester.pumpAndSettle();

    expect(find.widgetWithText(ElevatedButton, '注册'), findsOneWidget);
    expect(find.text('邀请码'), findsOneWidget);
  });

  testWidgets('注册关闭时不显示注册入口', (tester) async {
    final controller = buildController(
      api: FakeAuthApi(session: publicSession(registrationMode: 'closed')),
    );
    await controller.init();
    await tester.pumpWidget(
      MaterialApp(
        theme: AppTheme.light(),
        home: LoginPage(controller: controller),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('注册新账号'), findsNothing);
    expect(find.widgetWithText(ElevatedButton, '登录'), findsOneWidget);
  });

  testWidgets('公告会显示在登录表单上方', (tester) async {
    final controller = buildController(
      api: FakeAuthApi(session: publicSession(announcement: '本周六凌晨维护两小时。')),
    );
    await controller.init();
    await tester.pumpWidget(
      MaterialApp(
        theme: AppTheme.light(),
        home: LoginPage(controller: controller),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('本周六凌晨维护两小时。'), findsOneWidget);
  });

  testWidgets('登录失败显示服务端文案且停留在登录页', (tester) async {
    final api = FakeAuthApi()
      ..loginError = ApiException(
        '邮箱或密码不正确。',
        code: 'email_credentials',
        status: 401,
      );
    final controller = buildController(api: api);
    await controller.init();
    await tester.pumpWidget(
      MaterialApp(
        theme: AppTheme.light(),
        home: LoginPage(controller: controller),
      ),
    );
    await tester.pumpAndSettle();

    final fields = find.byType(TextField);
    await tester.enterText(fields.at(0), 'reader@example.com');
    await tester.enterText(fields.at(1), 'wrongpass');
    await tester.tap(find.widgetWithText(ElevatedButton, '登录'));
    await tester.pumpAndSettle();

    expect(find.text('邮箱或密码不正确。'), findsOneWidget);
    expect(controller.status, AuthStatus.unauthenticated);
  });

  testWidgets('登录后进入学习台，从我的查看账号和退出登录', (tester) async {
    final api = FakeAuthApi();
    final controller = buildController(api: api);
    await tester.pumpWidget(buildApp(controller: controller));
    await tester.pumpAndSettle();

    final fields = find.byType(TextField);
    await tester.enterText(fields.at(0), 'reader@example.com');
    await tester.enterText(fields.at(1), 'password12345');
    await tester.tap(find.widgetWithText(ElevatedButton, '登录'));
    await tester.pumpAndSettle();

    expect(find.text('已选 0 / 30'), findsOneWidget);
    expect(find.text('选择至少 2 个目标词'), findsOneWidget);
    await tester.tap(find.text('我的'));
    await tester.pumpAndSettle();
    expect(find.text('reader@example.com'), findsOneWidget);
    expect(find.text('练习历史'), findsOneWidget);
    expect(find.text('退出登录'), findsOneWidget);
    expect(find.text('服务器地址'), findsNothing);
  });

  testWidgets('服务不可达时显示重试页', (tester) async {
    final api = FakeAuthApi()
      ..fetchError = ApiException('无法连接词境服务，请检查网络后重试。', isNetwork: true);
    final controller = buildController(api: api);
    await tester.pumpWidget(buildApp(controller: controller));
    await tester.pumpAndSettle();

    expect(find.text('暂时无法连接'), findsOneWidget);
    expect(find.text('服务器地址'), findsNothing);
    expect(find.widgetWithText(ElevatedButton, '重试'), findsOneWidget);
  });
}
