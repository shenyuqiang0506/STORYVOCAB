// ignore_for_file: prefer_initializing_formals
import 'package:flutter/foundation.dart';

import '../../core/models/session.dart';
import '../../core/network/api_client.dart';
import '../../core/network/api_exception.dart';
import '../../core/storage/credential_store.dart';
import 'data/auth_api.dart';

enum AuthStatus { starting, unauthenticated, authenticated, startupError }

/// 认证与会话状态机：启动恢复、登录、注册、退出。
class AuthController extends ChangeNotifier {
  AuthController({
    required ApiClient client,
    required AuthApi api,
    required CredentialStore credentials,
  }) : _client = client,
       _api = api,
       _credentials = credentials;

  final ApiClient _client;
  final AuthApi _api;
  final CredentialStore _credentials;

  AuthStatus _status = AuthStatus.starting;
  Session? _session;
  String? _startupError;
  bool _initialized = false;
  bool _handlingInvalidation = false;

  AuthStatus get status => _status;

  /// 最近一次 `/api/auth/session` 返回的信息；未登录时也保留公告、注册策略等公共信息。
  Session? get session => _session;

  String? get startupError => _startupError;

  bool get isAuthenticated => _status == AuthStatus.authenticated;

  Future<void> init() async {
    if (_initialized) return;
    _initialized = true;
    await _client.loadSession();
    _client.onSessionInvalidated = _handleSessionInvalidated;
    await restore();
  }

  /// 启动/重试时探测当前会话；服务不可达时保留本地凭据并进入错误态。
  Future<void> restore() async {
    _status = AuthStatus.starting;
    _startupError = null;
    notifyListeners();
    try {
      final session = await _api.fetchSession();
      _session = session;
      if (session.isAuthenticated) {
        _status = AuthStatus.authenticated;
      } else {
        await _clearLocalSession();
        _status = AuthStatus.unauthenticated;
      }
    } on ApiException catch (error) {
      _startupError = error.message;
      _status = AuthStatus.startupError;
    } catch (_) {
      _startupError = '启动时遇到问题，请重试。';
      _status = AuthStatus.startupError;
    }
    notifyListeners();
  }

  Future<void> login({required String email, required String password}) async {
    await _api.login(email: email, password: password);
    await _completeSignIn();
  }

  Future<void> register({
    required String email,
    required String password,
    String? inviteCode,
  }) async {
    await _api.register(
      email: email,
      password: password,
      inviteCode: inviteCode,
    );
    await _completeSignIn();
  }

  Future<void> _completeSignIn() async {
    final session = await _api.fetchSession();
    if (!session.isAuthenticated) {
      await _clearLocalSession();
      throw ApiException('登录后未能建立会话，请重试。');
    }
    _session = session;
    _startupError = null;
    _status = AuthStatus.authenticated;
    notifyListeners();
  }

  Future<void> logout() async {
    try {
      await _api.logout();
    } on ApiException {
      // 服务端不可达时也要清掉本地凭据，避免停留在“假登录”状态。
    }
    await _clearLocalSession();
    _session = null;
    _status = AuthStatus.unauthenticated;
    notifyListeners();
    await _refreshPublicSession();
  }

  Future<void> _refreshPublicSession() async {
    try {
      _session = await _api.fetchSession();
      notifyListeners();
    } on ApiException {
      // 保留登录页的静态状态；不因一次探测失败覆盖既有信息。
    }
  }

  Future<void> _clearLocalSession() async {
    await _credentials.clearCredentials();
    _client.clearSessionCache();
  }

  Future<void> _handleSessionInvalidated() async {
    if (_handlingInvalidation || _status != AuthStatus.authenticated) return;
    _handlingInvalidation = true;
    try {
      final session = await _api.fetchSession();
      if (session.isAuthenticated) {
        _session = session;
        notifyListeners();
      } else {
        await _clearLocalSession();
        _session = session;
        _status = AuthStatus.unauthenticated;
        notifyListeners();
      }
    } on ApiException {
      // 先重新探测，确认失效才清登录态；网络错误时保留当前界面。
    } finally {
      _handlingInvalidation = false;
    }
  }

  @override
  void dispose() {
    _client.onSessionInvalidated = null;
    super.dispose();
  }
}
