import 'package:flutter_test/flutter_test.dart';
import 'package:storyvocab_flutter/core/network/api_exception.dart';
import 'package:storyvocab_flutter/core/storage/credential_store.dart';
import 'package:storyvocab_flutter/features/auth/auth_controller.dart';

import 'support/fakes.dart';

void main() {
  test('冷启动会话已过期时进入登录页，避免持续重试', () async {
    final store = MemoryCredentialStore(cookie: 'old', tag: 'old');
    final api = FakeAuthApi()..fetchError = ApiException('会话过期', status: 401);
    final auth = buildController(api: api, credentials: store);
    await auth.init();
    expect(auth.status, AuthStatus.unauthenticated);
    expect(store.cookie, isNull);
    expect(store.tag, isNull);
  });

  test('并行校验合并为一次，临时断网保留会话，返回不同账号要求重新登录', () async {
    final api = FakeAuthApi()..loggedIn = true;
    final store = MemoryCredentialStore(cookie: 'active', tag: 'tag');
    final auth = buildController(api: api, credentials: store);
    await auth.init();
    api.fetchError = ApiException('网络中断', isNetwork: true);
    await Future.wait([auth.refreshSession(), auth.refreshSession()]);
    expect(api.fetchCount, 2);
    expect(auth.isAuthenticated, isTrue);
    expect(store.cookie, 'active');
    api.fetchError = null;
    api.authenticatedEmail = 'other@example.com';
    await auth.refreshSession();
    expect(auth.isAuthenticated, isFalse);
    expect(auth.session, isNull);
    expect(store.cookie, isNull);
    expect(store.tag, isNull);
  });

  test('退出连点只发一次，草稿清理失败不影响本机退出', () async {
    final api = FakeAuthApi()..loggedIn = true;
    final auth = buildController(api: api);
    await auth.init();
    await Future.wait([
      auth.logout(clearDrafts: () async => throw StateError('disk')),
      auth.logout(),
    ]);
    expect(api.logoutCount, 1);
    expect(auth.isAuthenticated, isFalse);
    expect(auth.notice, contains('草稿未能全部清除'));
  });

  test('启动时已登录：恢复会话', () async {
    final api = FakeAuthApi()..loggedIn = true;
    final credentials = MemoryCredentialStore(
      cookie: 'sv_session=x',
      tag: 'tag-test',
    );
    final controller = buildController(api: api, credentials: credentials);
    await controller.init();

    expect(controller.status, AuthStatus.authenticated);
    expect(controller.session?.email, 'reader@example.com');
    expect(credentials.cookie, 'sv_session=x');
  });

  test('启动时未登录：进入登录页并清理本地凭据', () async {
    final credentials = MemoryCredentialStore(
      cookie: 'sv_session=stale',
      tag: 'old-tag',
    );
    final controller = buildController(credentials: credentials);
    await controller.init();

    expect(controller.status, AuthStatus.unauthenticated);
    expect(controller.session?.isAuthenticated, isFalse);
    expect(credentials.cookie, isNull);
    expect(credentials.tag, isNull);
  });

  test('服务不可达：进入错误态且保留本地凭据', () async {
    final credentials = MemoryCredentialStore(
      cookie: 'sv_session=x',
      tag: 'tag-test',
    );
    final api = FakeAuthApi()
      ..fetchError = ApiException('无法连接词境服务，请检查网络后重试。', isNetwork: true);
    final controller = buildController(api: api, credentials: credentials);
    await controller.init();

    expect(controller.status, AuthStatus.startupError);
    expect(controller.startupError, contains('无法连接词境服务'));
    expect(credentials.cookie, 'sv_session=x');
    expect(credentials.tag, 'tag-test');
  });

  test('登录成功进入已登录状态，失败保持未登录', () async {
    final api = FakeAuthApi();
    final controller = buildController(api: api);
    await controller.init();
    expect(controller.status, AuthStatus.unauthenticated);

    await controller.login(
      email: 'reader@example.com',
      password: 'password12345',
    );
    expect(api.loginCount, 1);
    expect(api.lastEmail, 'reader@example.com');
    expect(controller.status, AuthStatus.authenticated);
    expect(controller.session?.email, 'reader@example.com');

    final failingApi = FakeAuthApi()
      ..loginError = ApiException(
        '邮箱或密码不正确。',
        code: 'email_credentials',
        status: 401,
      );
    final failing = buildController(api: failingApi);
    await failing.init();
    await expectLater(
      failing.login(email: 'a@b.co', password: 'wrong'),
      throwsA(
        isA<ApiException>().having(
          (error) => error.message,
          'message',
          '邮箱或密码不正确。',
        ),
      ),
    );
    expect(failing.status, AuthStatus.unauthenticated);
    expect(failingApi.loginCount, 1);
    expect(failingApi.fetchCount, 1);
  });

  test('注册会传递邀请码并进入已登录状态', () async {
    final api = FakeAuthApi(session: publicSession(registrationMode: 'invite'));
    final controller = buildController(api: api);
    await controller.init();

    await controller.register(
      email: 'new@example.com',
      password: 'password12345',
      inviteCode: 'INV-2026',
    );

    expect(api.registerCount, 1);
    expect(api.lastInviteCode, 'INV-2026');
    expect(controller.status, AuthStatus.authenticated);
    expect(controller.session?.email, 'new@example.com');
  });

  test('退出登录清理本地凭据', () async {
    final api = FakeAuthApi();
    final credentials = MemoryCredentialStore();
    final controller = buildController(api: api, credentials: credentials);
    await controller.init();
    await controller.login(
      email: 'reader@example.com',
      password: 'password12345',
    );
    credentials.cookie = 'sv_session=x';
    credentials.tag = 'tag-test';

    await controller.logout();

    expect(api.logoutCount, 1);
    expect(controller.status, AuthStatus.unauthenticated);
    expect(credentials.cookie, isNull);
    expect(credentials.tag, isNull);
    expect(controller.session?.isAuthenticated, isFalse);
  });
}
