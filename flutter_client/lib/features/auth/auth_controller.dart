// ignore_for_file: prefer_initializing_formals
import 'package:flutter/foundation.dart';

import '../../core/models/session.dart';
import '../../core/models/study_goal.dart';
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
  Future<void>? _refresh;
  bool _changing = false;
  bool _awaitingAuthorization = false;
  int _connectionVersion = 0;
  int get connectionVersion => _connectionVersion;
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
      } else if (session.legacyAccount || session.canKeepHistory) {
        // 只允许凭旧会话绑定邮箱，不进入邮箱账号的学习台。
        await library?.clear(storedTag: storedTag);
        _status = AuthStatus.unauthenticated;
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
    await _completeSignIn(email);
  }

  Future<void> register({
    required String email,
    required String password,
    String? inviteCode,
    bool keepHistory = false,
  }) async {
    final legacy = _session?.legacyAccount ?? false;
    if (keepHistory && !legacy && _session?.canKeepHistory != true) {
      throw ApiException('旧记录凭据已失效，请重新找回。');
    }
    _beginSignIn(preserveSession: keepHistory || legacy);
    await _api.register(
      email: email,
      password: password,
      inviteCode: legacy ? null : inviteCode,
      keepHistory: legacy || keepHistory,
    );
    await _completeSignIn(email);
  }

  Future<void> recoverLegacy(String token) async {
    _beginSignIn();
    await _api.recoverLegacy(token);
    final session = await _api.fetchSession();
    if (!session.legacyAccount) {
      await _clearLocalSession();
      throw ApiException('未能确认旧账号，请重新找回。');
    }
    _session = session;
    notifyListeners();
  }

  Future<void> resetPassword(
    String email,
    String resetToken,
    String password,
  ) async {
    _beginSignIn();
    await _api.resetPassword(email, resetToken, password);
    try {
      await _completeSignIn(email);
    } catch (_) {
      await _expire('密码已重置，请使用新密码登录。');
      throw ApiException('密码已重置，请使用新密码登录。');
    }
  }

  void _beginSignIn({bool preserveSession = false}) {
    if (isAuthenticated) throw ApiException('请先退出当前账号。');
    _revision++;
    if (!preserveSession) _client.clearSessionCache();
    _notice = null;
  }

  Future<void> _completeSignIn(String email) async {
    final session = await _api.fetchSession();
    if (!session.isAuthenticated ||
        session.email!.toLowerCase() != email.trim().toLowerCase()) {
      await _clearLocalSession();
      throw ApiException('登录后未能建立会话，请重试。');
    }
    await library?.bind(session.sessionTag, online: true);
    _session = session;
    _startupError = null;
    _status = AuthStatus.authenticated;
    notifyListeners();
  }

  // 等待前台会话探测结束，避免改密换发的 Cookie 搭配旧标签。
  Future<void> _accountAction(Future<void> Function(Session) perform) async {
    final current = _session;
    if (_changing || _signingOut || !isAuthenticated || current == null) {
      throw ApiException('账号状态正在变化，请稍后重试。');
    }
    _changing = true;
    try {
      await _refresh;
      if (!isAuthenticated ||
          current.email != _session?.email ||
          current.sessionTag != _session?.sessionTag) {
        throw ApiException('登录状态已变更，请重新确认。');
      }
      await perform(_session!);
    } on ApiException catch (error) {
      if (isAuthenticated &&
          (error.isSessionError ||
              const {
                'email_required',
                'credentials_changed',
                'account_disabled',
              }.contains(error.code))) {
        await _expire('登录状态已失效，请重新登录。');
      }
      rethrow;
    } finally {
      _changing = false;
    }
  }

  Future<void> saveGoal(StudyGoal? goal, int version) =>
      _accountAction((current) async {
        if (current.goalVersion != version) {
          throw ApiException('其他设备已修改学习目标，请重新加载。', code: 'goal_changed');
        }
        final result = await _api.saveGoal(goal, version);
        if (result.version <= version) throw ApiException('无法确认学习目标，请重新加载。');
        _session = current.withGoal(result);
        notifyListeners();
      });

  Future<void> reloadGoal() =>
      _accountAction((current) => _probeConnection(current));

  Future<void> changePassword(String currentPassword, String newPassword) =>
      _accountAction((current) async {
        await _api.changePassword(currentPassword, newPassword);
        try {
          final next = await _api.fetchSession();
          final tag = next.sessionTag;
          if (next.email != current.email ||
              tag == null ||
              tag.isEmpty ||
              tag == current.sessionTag) {
            throw ApiException('无法确认新会话。');
          }
          await library?.rotateSession(tag);
          _session = next;
          notifyListeners();
        } catch (_) {
          await _expire('密码已修改，请使用新密码登录。');
        }
      });

  Future<void> connectMaimemo(String token) =>
      _changeConnection(() => _api.connectMaimemo(token), 'token');

  Future<void> disconnectMaimemo() =>
      _changeConnection(_api.disconnectMaimemo, 'email');

  Future<void> _changeConnection(
    Future<void> Function() submit,
    String expected,
  ) => _accountAction((current) async {
    await submit();
    try {
      await _probeConnection(current, force: true);
    } on ApiException catch (error) {
      if (!error.isNetwork) rethrow;
      throw ApiException('请求已提交，请联网后刷新连接状态。');
    }
    if (_session?.mode != expected) {
      throw ApiException('墨墨连接已变更，请核对当前状态。');
    }
  });

  // 授权前后可能都是 oidc。返回时需要重新同步，不能只比较连接方式。
  void expectAuthorization(bool pending) {
    _awaitingAuthorization = pending && isAuthenticated;
  }

  Future<void> checkConnection() =>
      _accountAction((current) => _probeConnection(current, force: true));

  Future<void> _probeConnection(Session current, {bool force = false}) async {
    final revision = _revision;
    final session = await _api.fetchSession();
    if (_revision != revision) return;
    if (session.email != current.email || !session.isAuthenticated) {
      await _expire('登录状态已失效，请重新登录。');
      throw ApiException('请重新登录。');
    }
    if (session.sessionTag != current.sessionTag) {
      await library?.bind(session.sessionTag, online: true);
      if (_revision != revision) return;
    } else if ((library?.pending ?? 0) > 0) {
      library?.sync();
    }
    if (force ||
        session.mode != current.mode ||
        (_awaitingAuthorization && session.mode == 'oidc')) {
      _connectionVersion++;
    }
    _awaitingAuthorization = false;
    _session = session;
    notifyListeners();
  }

  Future<void> clearHistory(Future<void> Function() clearDrafts) =>
      _accountAction((current) async {
        try {
          await _api.clearHistory();
        } on ApiException catch (error) {
          if (!error.isNetwork) rethrow;
          throw ApiException('未能确认清空结果，请联网后先核对练习历史。');
        }
        try {
          await Future.wait([
            clearDrafts(),
            if (library != null)
              library!
                  .clear(storedTag: current.sessionTag, reportFailure: true)
                  .then((_) => library!.bind(current.sessionTag, online: true)),
          ]);
        } catch (_) {
          throw ApiException(
            '云端历史已清空，本机副本未能全部清除。',
            code: 'local_cleanup_failed',
          );
        }
      });

  Future<void> _expire(String message) async {
    _revision++;
    try {
      await _clearLocalSession();
    } catch (_) {
      message = '$message\n本机登录凭据未能全部清除。';
    }
    _session = null;
    _notice = message;
    _status = AuthStatus.unauthenticated;
    notifyListeners();
  }

  Future<void> logout({Future<void> Function()? clearDrafts}) async {
    if (_signingOut || _changing || !isAuthenticated) return;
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
    _awaitingAuthorization = false;
    _client.clearSessionCache();
    try {
      await library?.clear(storedTag: storedTag);
    } finally {
      await _credentials.clearCredentials();
    }
  }

  /// 前台恢复和受保护请求失效时共用。断网保留当前路由和输入。
  Future<void> refreshSession() {
    if (_changing || _signingOut || !isAuthenticated) return Future.value();
    return _refresh ??= _refreshCurrent().whenComplete(() => _refresh = null);
  }

  Future<void> _refreshCurrent() async {
    final revision = _revision;
    try {
      await _probeConnection(_session!);
    } on ApiException catch (error) {
      if (_revision == revision &&
          (error.status == 401 || error.isSessionError)) {
        await _expire('登录状态已失效，请重新登录。');
      }
    }
  }

  @override
  void dispose() {
    _revision++;
    _client.onSessionInvalidated = null;
    super.dispose();
  }
}
