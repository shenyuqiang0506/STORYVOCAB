import 'dart:async';

import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:package_info_plus/package_info_plus.dart';
import 'package:storyvocab_flutter/core/models/session.dart';
import 'package:storyvocab_flutter/core/network/api_exception.dart';
import 'package:storyvocab_flutter/core/storage/credential_store.dart';
import 'package:storyvocab_flutter/features/mobile/mobile_tools.dart';

import 'support/account_management_flow.dart';
import 'support/fakes.dart';

void main() {
  setUp(() {
    PackageInfo.setMockInitialValues(
      appName: '词境',
      packageName: 'test',
      version: '1.2.3',
      buildNumber: '42',
      buildSignature: '',
    );
  });

  void smallScreen(WidgetTester tester) {
    tester.view.physicalSize = const Size(360, 740);
    tester.view.devicePixelRatio = 1;
    tester.platformDispatcher.textScaleFactorTestValue = 1.3;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
  }

  testWidgets('360dp 放大字体，连接、更换、解绑、改密、分别清理两处数据', (tester) async {
    smallScreen(tester);
    await runManagementFlow(tester);
  });

  testWidgets('关闭注册仍能找回旧账号并升级，重置口令无效后可以重试', (tester) async {
    smallScreen(tester);
    await runRecoveryFlow(tester);
  });

  testWidgets('使用固定网页地址，取消授权保留已选词，返回只接受原账号', (tester) async {
    final api = FakeAuthApi()
      ..loggedIn = true
      ..authMode = 'oidc';
    final auth = buildController(api: api);
    final calls = <MethodCall>[];
    final messenger =
        TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
    messenger.setMockMethodCallHandler(MobileTools.channel, (call) async {
      if (call.method == 'openAccountLink') {
        calls.add(call);
        return true;
      }
      return null;
    });
    addTearDown(
      () => messenger.setMockMethodCallHandler(MobileTools.channel, null),
    );
    await tester.pumpWidget(buildApp(controller: auth));
    await tester.pumpAndSettle();
    Future<void> tap(String label) => tapAccount(tester, label);
    Future<void> resume() async {
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
      await tester.pumpAndSettle();
    }

    await tester.enterText(find.byType(TextField), 'art recall');
    await tap('添加');
    await tap('我的');
    await tap('邮箱登录 · 未连接墨墨');
    await tap('获取墨墨 Token');
    await tap('前往网页授权');
    expect(calls.map((c) => c.arguments), [
      'https://open.maimemo.com/open/api/v1/tokens/openapi',
      'https://momo.nifawh.xyz/account',
    ]);
    await resume();
    expect(auth.session?.mode, 'email');
    await tester.pageBack();
    await tester.pumpAndSettle();
    await tap('首页');
    expect(find.text('已选 2 / 30'), findsOneWidget);
    await tap('我的');
    await tap('邮箱登录 · 未连接墨墨');
    await tap('前往网页授权');
    api.sessionMode = 'oidc';
    await resume();
    expect(find.text('已通过墨墨授权连接'), findsOneWidget);
    final version = auth.connectionVersion;
    await tap('前往网页授权');
    await resume();
    expect(auth.connectionVersion, version + 1);
    await resume();
    expect(auth.connectionVersion, version + 1);
    api.authenticatedEmail = 'different@example.com';
    await resume();
    expect(auth.isAuthenticated, isFalse);
    expect(find.text('忘记密码'), findsOneWidget);
    expect(find.text('已通过墨墨授权连接'), findsNothing);
  });

  testWidgets('旧记录凭据保留，邀请码和保留历史分别生效', (tester) async {
    final store = MemoryCredentialStore(cookie: 'legacy');
    final api = FakeAuthApi(
      session: const Session(canKeepHistory: true, registrationMode: 'invite'),
    );
    final auth = buildController(api: api, credentials: store);
    await tester.pumpWidget(buildApp(controller: auth));
    await tester.pumpAndSettle();
    expect(store.cookie, 'legacy');
    await tapAccount(tester, '注册新账号');
    await tapAccount(tester, '将本机旧记录保留到新账号');
    await fillAccount(tester, [
      'email@example.com',
      'long-password',
      'invitation',
    ]);
    await tapAccount(tester, '注册');
    expect(api.keptHistory, isTrue);
    expect(api.lastInviteCode, 'invitation');
  });

  test('清空失败保留本机数据，云端成功再单独报告本地失败', () async {
    final api = FakeAuthApi()..loggedIn = true;
    final auth = buildController(api: api);
    await auth.init();
    api.accountError = ApiException('network', isNetwork: true);
    var local = 0;
    await expectLater(
      auth.clearHistory(() async {
        local++;
      }),
      throwsA(isA<ApiException>()),
    );
    expect(local, 0);
    api.accountError = null;
    await expectLater(
      auth.clearHistory(() async => throw StateError('disk')),
      throwsA(
        isA<ApiException>().having(
          (e) => e.code,
          'code',
          'local_cleanup_failed',
        ),
      ),
    );
    expect(api.clears, 1);
    expect(auth.isAuthenticated, isTrue);
  });

  test('云端清空未结束时不能重复清空或切换账号', () async {
    final api = FakeAuthApi()..loggedIn = true;
    final auth = buildController(api: api);
    await auth.init();
    final gate = Completer<void>();
    final pending = auth.clearHistory(() => gate.future);
    await expectLater(
      auth.clearHistory(() async {}),
      throwsA(isA<ApiException>()),
    );
    await auth.logout();
    gate.complete();
    await pending;
    expect(api.clears, 1);
    expect(api.logoutCount, 0);
    expect(auth.isAuthenticated, isTrue);
  });

  test('改密成功后无法核对新会话，旧凭据不能再使用', () async {
    final api = FakeAuthApi()..loggedIn = true;
    final store = MemoryCredentialStore(cookie: 'old', tag: 'tag-test');
    final auth = buildController(api: api, credentials: store);
    await auth.init();
    api.fetchError = ApiException('network', isNetwork: true);
    await auth.changePassword('original', 'new-password');
    expect(auth.isAuthenticated, isFalse);
    expect(auth.notice, contains('新密码'));
    expect(store.cookie, isNull);
    expect(store.tag, isNull);
  });
}
