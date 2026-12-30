// ignore_for_file: prefer_initializing_formals
import 'package:dio/dio.dart';

import '../storage/credential_store.dart';
import 'api_exception.dart';
import 'base_url.dart';

/// 与 StoryVocab API 通信的客户端：
/// - 统一 Base URL、超时与 JSON 解析
/// - 维护会话 Cookie（持久化到 [CredentialStore]）
/// - 自动附加 `X-StoryVocab-Session` 标签（`/auth/session` 除外）
/// - 把服务端 `{code,message,details}` 映射为 [ApiException]
/// - 遇到 `session_required` / `session_changed` 时通知上层重新探测会话
class ApiClient {
  ApiClient({required CredentialStore credentials, Dio? dio})
    : _credentials = credentials,
      _dio = dio ?? Dio() {
    _dio.options = BaseOptions(
      followRedirects: false,
      connectTimeout: const Duration(seconds: 10),
      sendTimeout: const Duration(seconds: 20),
      receiveTimeout: const Duration(seconds: 20),
      responseType: ResponseType.json,
      headers: const {'Accept': 'application/json'},
    );
  }

  final CredentialStore _credentials;
  final Dio _dio;

  String? _sessionTag;
  String? _cookieHeader;
  int _sessionRevision = 0;

  /// 上层用于在会话被替换或失效时重新探测登录态。
  void Function()? onSessionInvalidated;

  /// 启动时从安全存储恢复 Cookie 与标签到内存。
  Future<void> loadSession() async {
    _sessionTag = await _credentials.readSessionTag();
    _cookieHeader = await _credentials.readCookie();
  }

  void clearSessionCache() {
    _sessionRevision++;
    _sessionTag = null;
    _cookieHeader = null;
  }

  String? get sessionTag => _sessionTag;
  bool get hasStoredSession =>
      (_cookieHeader?.isNotEmpty ?? false) &&
      (_sessionTag?.isNotEmpty ?? false);

  Future<Map<String, dynamic>> get(String path) => _request('GET', path);

  Future<Map<String, dynamic>> post(String path, {Object? body}) =>
      _request('POST', path, body: body);

  Future<Map<String, dynamic>> _request(
    String method,
    String path, {
    Object? body,
  }) async {
    final revision = _sessionRevision;
    final headers = <String, dynamic>{'Accept': 'application/json'};
    final tag = _sessionTag;
    final isSessionProbe = path == '/auth/session';
    if (!isSessionProbe && tag != null && tag.isNotEmpty) {
      headers['X-StoryVocab-Session'] = tag;
    }
    final cookie = _cookieHeader ?? await _credentials.readCookie();
    _checkRevision(revision);
    _cookieHeader = cookie;
    if (cookie != null && cookie.isNotEmpty) {
      headers['Cookie'] = cookie;
    }
    if (body != null) {
      headers['Content-Type'] = 'application/json';
    }

    try {
      final response = await _dio.request<dynamic>(
        '$serviceOrigin/api$path',
        data: body,
        options: Options(method: method, headers: headers),
      );
      // 登录态切换前发出的响应不能覆盖新账号的 Cookie 或标签。
      _checkRevision(revision);
      await _captureCookies(response.headers['set-cookie']);
      _checkRevision(revision);
      final data = response.data;
      if (data is Map) {
        final map = Map<String, dynamic>.from(data);
        if (isSessionProbe) {
          await _bindSessionTag(map['session_tag']);
        }
        return map;
      }
      throw ApiException('服务返回了无法解析的数据，请稍后重试。', status: response.statusCode);
    } on DioException catch (error) {
      _checkRevision(revision);
      final response = error.response;
      if (response != null) {
        final data = response.data;
        String message = '请求失败，请稍后重试。';
        String? code;
        Object? details;
        if (data is Map) {
          final map = Map<String, dynamic>.from(data);
          final serverMessage = map['message'];
          if (serverMessage is String && serverMessage.trim().isNotEmpty) {
            message = serverMessage;
          }
          code = map['code']?.toString();
          details = map['details'];
        }
        final apiError = ApiException(
          message,
          code: code,
          status: response.statusCode,
          details: details,
        );
        if (!isSessionProbe &&
            (apiError.isSessionError ||
                (apiError.status == 401 &&
                    !path.startsWith('/auth/') &&
                    apiError.code != 'invalid_current_password' &&
                    path != '/account/maimemo/token'))) {
          final handler = onSessionInvalidated;
          if (handler != null) {
            Future<void>.microtask(handler).catchError((_) {});
          }
        }
        throw apiError;
      }

      final String message;
      switch (error.type) {
        case DioExceptionType.connectionTimeout:
        case DioExceptionType.sendTimeout:
        case DioExceptionType.receiveTimeout:
          message = '连接词境服务超时，请稍后重试。';
        case DioExceptionType.cancel:
          message = '请求已取消。';
        case DioExceptionType.connectionError:
        case DioExceptionType.badCertificate:
          message = '无法连接词境服务，请检查网络后重试。';
        case DioExceptionType.badResponse:
        case DioExceptionType.unknown:
        default:
          message = '无法连接词境服务，请检查网络后重试。';
      }
      throw ApiException(message, isNetwork: true);
    }
  }

  void _checkRevision(int revision) {
    if (revision != _sessionRevision) throw ApiException('登录状态已变更。');
  }

  Future<void> _bindSessionTag(Object? rawTag) async {
    final tag = rawTag is String && rawTag.isNotEmpty ? rawTag : null;
    _sessionTag = tag;
    await _credentials.writeSessionTag(tag);
  }

  Future<void> _captureCookies(List<String>? setCookies) async {
    if (setCookies == null || setCookies.isEmpty) return;
    final jar = <String, String>{};
    final existing = _cookieHeader;
    if (existing != null && existing.isNotEmpty) {
      for (final part in existing.split(';')) {
        final pair = part.trim();
        final index = pair.indexOf('=');
        if (index > 0) {
          jar[pair.substring(0, index).trim()] = pair
              .substring(index + 1)
              .trim();
        }
      }
    }
    var changed = false;
    for (final raw in setCookies) {
      final segments = raw.split(';');
      final pair = segments.first.trim();
      final index = pair.indexOf('=');
      if (index <= 0) continue;
      final name = pair.substring(0, index).trim();
      final value = pair.substring(index + 1).trim();
      final expired =
          value.isEmpty ||
          segments.skip(1).any((segment) {
            final lower = segment.trim().toLowerCase();
            return lower == 'max-age=0' || lower == 'max-age=-1';
          });
      if (expired) {
        changed = jar.remove(name) != null || changed;
      } else {
        jar[name] = value;
        changed = true;
      }
    }
    if (!changed) return;
    _cookieHeader = jar.isEmpty
        ? null
        : jar.entries.map((entry) => '${entry.key}=${entry.value}').join('; ');
    await _credentials.writeCookie(_cookieHeader);
  }
}
