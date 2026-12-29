import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../network/base_url.dart';

/// 会话凭据（Cookie 与 `X-StoryVocab-Session` 标签）的存储接口。
abstract class CredentialStore {
  Future<String?> readCookie();

  Future<void> writeCookie(String? cookie);

  Future<String?> readSessionTag();

  Future<void> writeSessionTag(String? tag);

  Future<void> clearCredentials();
}

/// Android 使用 Keystore 保护凭据，iOS 使用 Keychain。
class SecureCredentialStore implements CredentialStore {
  SecureCredentialStore([FlutterSecureStorage? storage])
    : _storage = storage ?? const FlutterSecureStorage();

  static const _cookieKey = 'storyvocab.session_cookie';
  static const _tagKey = 'storyvocab.session_tag';

  final FlutterSecureStorage _storage;

  /// 旧版未保存地址时默认使用本机服务，不能将其会话发送至公网。
  Future<void> migrateLegacySession(SharedPreferences prefs) async {
    const legacyOriginKey = 'storyvocab.base_url';
    const migratedKey = 'storyvocab.fixed_origin_v1';
    if (prefs.getBool(migratedKey) == true) return;

    if (prefs.get(legacyOriginKey) != serviceOrigin) {
      await clearCredentials();
    }
    await prefs.remove(legacyOriginKey);
    await prefs.setBool(migratedKey, true);
  }

  @override
  Future<String?> readCookie() => _storage.read(key: _cookieKey);

  @override
  Future<void> writeCookie(String? cookie) async {
    if (cookie == null || cookie.isEmpty) {
      await _storage.delete(key: _cookieKey);
    } else {
      await _storage.write(key: _cookieKey, value: cookie);
    }
  }

  @override
  Future<String?> readSessionTag() => _storage.read(key: _tagKey);

  @override
  Future<void> writeSessionTag(String? tag) async {
    if (tag == null || tag.isEmpty) {
      await _storage.delete(key: _tagKey);
    } else {
      await _storage.write(key: _tagKey, value: tag);
    }
  }

  @override
  Future<void> clearCredentials() async {
    await Future.wait([
      _storage.delete(key: _cookieKey),
      _storage.delete(key: _tagKey),
    ]);
  }
}

/// 测试用内存实现。
class MemoryCredentialStore implements CredentialStore {
  MemoryCredentialStore({this.cookie, this.tag});

  String? cookie;
  String? tag;

  @override
  Future<String?> readCookie() async => cookie;

  @override
  Future<void> writeCookie(String? value) async {
    cookie = (value == null || value.isEmpty) ? null : value;
  }

  @override
  Future<String?> readSessionTag() async => tag;

  @override
  Future<void> writeSessionTag(String? value) async {
    tag = (value == null || value.isEmpty) ? null : value;
  }

  @override
  Future<void> clearCredentials() async {
    cookie = null;
    tag = null;
  }
}
