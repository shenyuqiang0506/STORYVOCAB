// ignore_for_file: prefer_initializing_formals
import 'package:flutter/foundation.dart';

import '../../core/models/session.dart';
import '../../core/network/api_client.dart';
import '../../core/network/api_exception.dart';
import '../../core/storage/credential_store.dart';
import 'data/auth_api.dart';
import '../mobile/offline_library.dart';

enum AuthStatus { starting, unauthenticated, authenticated, startupError }

/// 认证与会话状态机：启动恢复、登录、注册、退出。
class AuthController extends ChangeNotifier {
  AuthController({
    required ApiClient client,
    required AuthApi api,
    required CredentialStore credentials,
    this.library,
  }) : _client = client,
       _api = api,
       _credentials = credentials;

  final OfflineLibrary? library;
  final ApiClient _client;
  final AuthApi _api;
  final CredentialStore _credentials;

  AuthStatus _status = AuthStatus.starting;
  Session? _session;
  String? _startupError;
  bool _initialized = false;
  bool _refreshing = false;
  bool _signingOut = false;
  int _revision = 0;
  String? _notice;

  bool get signingOut => _signingOut;
  String? get notice => _notice;

  AuthStatus get status => _status;

  /// 最近一次 `/api/auth/session` 返回的信息；未登录时也保留公告、注册策略等公共信息。
  Session? get session => _session;

  String? get startupError => _startupError;

  bool get isAuthenticated => _status == AuthStatus.authenticated;

  Future<void> init() async {
    if (_initialized) return;
    _initialized = true;
    _client.onSessionInvalidated = refreshSession;
    await restore();
  }

  /// 启动/重试时探测当前会话；服务不可达时保留本地凭据并进入错误态。
  Future<void> restore() async {
    _status = AuthStatus.starting;
    _startupError = null;
    notifyListeners();
    String? storedTag;
    try {
      await _client.loadSession();
      storedTag = _client.sessionTag;
      final session = await _api.fetchSession();
      _session = session;
      if (session.isAuthenticated) {
        await library?.bind(session.sessionTag, online: true);
        _status = AuthStatus.authenticated;
      } else {
        await _clearLocalSession(storedTag: storedTag);
        _status = AuthStatus.unauthenticated;
      }
    } on ApiException catch (error) {
      if (error.status == 401 || error.isSessionError) {
        await _clearLocalSession(storedTag: storedTag);
        _session = null;
        _status = AuthStatus.unauthenticated;
        _notice = '登录状态已失效，请重新登录。';
      } else {
        await library?.bind(
          error.isNetwork && _client.hasStoredSession ? storedTag : null,
          online: false,
        );
        _startupError = error.message;
        _status = AuthStatus.startupError;
      }
    } catch (_) {
      await library?.bind(null, online: false);
      _startupError = '启动时遇到问题，请重试。';
      _status = AuthStatus.startupError;
    }
    notifyListeners();
  }

  Future<void> login({required String email, required String password}) async {
    _beginSignIn();
    await _api.login(email: email, password: password);
    await _completeSignIn();
  }

  Future<void> register({
    required String email,
    required String password,
    String? inviteCode,
  }) async {
    _beginSignIn();
    await _api.register(
      email: email,
      password: password,
      inviteCode: inviteCode,
    );
    await _completeSignIn();
  }

  void _beginSignIn() {
    _revision++;
    _client.clearSessionCache();
    _notice = null;
  }

  Future<void> _completeSignIn() async {
    final session = await _api.fetchSession();
    if (!session.isAuthenticated) {
      await _clearLocalSession();
      throw ApiException('登录后未能建立会话，请重试。');
    }
    await library?.bind(session.sessionTag, online: true);
    _session = session;
    _startupError = null;
    _status = AuthStatus.authenticated;
    notifyListeners();
  }

  Future<void> logout({Future<void> Function()? clearDrafts}) async {
    if (_signingOut || !isAuthenticated) return;
    _signingOut = true;
    final revision = ++_revision;
    notifyListeners();
    final warnings = <String>[];
    try {
      try {
        await _api.logout();
      } on ApiException catch (error) {
        if (!error.isSessionError && error.status != 401) {
          warnings.add('本机已退出，未能确认服务器退出状态。');
        }
      }
      await _clearLocalSession();
      if (clearDrafts != null) {
        try {
          await clearDrafts();
        } catch (_) {
          warnings.add('本机草稿未能全部清除。');
        }
      }
      _session = null;
      _status = AuthStatus.unauthenticated;
      _notice = warnings.isEmpty ? null : warnings.join('\n');
    } finally {
      _signingOut = false;
      notifyListeners();
    }
    try {
      final session = await _api.fetchSession();
      if (revision == _revision && !session.isAuthenticated) {
        _session = session;
        notifyListeners();
      }
    } on ApiException {
      // 服务不可达时仍然可以登录。
    }
  }

  Future<void> _clearLocalSession({String? storedTag}) async {
    _client.clearSessionCache();
    try {
      await library?.clear(storedTag: storedTag);
    } finally {
      await _credentials.clearCredentials();
    }
  }

  /// 前台恢复和受保护请求失效时共用。断网保留当前路由和输入。
  Future<void> refreshSession() async {
    if (_refreshing || _signingOut || !isAuthenticated) return;
    _refreshing = true;
    final revision = _revision;
    try {
      Session? session;
      try {
        session = await _api.fetchSession();
      } on ApiException catch (error) {
        if (error.status != 401 && !error.isSessionError) return;
      }
      if (_revision != revision) return;
      if (session != null &&
          session.isAuthenticated &&
          session.email == _session?.email) {
        if (session.sessionTag != _session?.sessionTag) {
          await library?.bind(session.sessionTag, online: true);
          if (revision != _revision) return;
        } else if ((library?.pending ?? 0) > 0) {
          library?.sync();
        }
        _session = session;
      } else {
        await _clearLocalSession();
        if (_revision != revision) return;
        _session = session?.isAuthenticated == true ? null : session;
        _notice = '登录状态已失效，请重新登录。';
        _status = AuthStatus.unauthenticated;
      }
      notifyListeners();
    } finally {
      _refreshing = false;
    }
  }

  @override
  void dispose() {
    _revision++;
    _client.onSessionInvalidated = null;
    super.dispose();
  }
}
