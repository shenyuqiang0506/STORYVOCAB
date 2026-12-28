import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:storyvocab_flutter/core/storage/credential_store.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  const addressKey = 'storyvocab.base_url';

  setUp(() {
    FlutterSecureStorage.setMockInitialValues({
      'storyvocab.session_cookie': 'sv_session=old',
      'storyvocab.session_tag': 'old-tag',
    });
  });

  for (final address in [
    null,
    'http://127.0.0.1:5173',
    'https://other.example',
  ]) {
    test('旧地址 $address 的凭据不带到公网，后续登录可恢复', () async {
      SharedPreferences.setMockInitialValues({addressKey: ?address});
      final prefs = await SharedPreferences.getInstance();
      final store = SecureCredentialStore();
      await store.migrateLegacySession(prefs);
      expect(prefs.containsKey(addressKey), isFalse);
      expect(await store.readCookie(), isNull);
      expect(await store.readSessionTag(), isNull);

      await store.writeCookie('sv_session=new');
      await store.writeSessionTag('new-tag');
      final nextLaunch = SecureCredentialStore();
      await nextLaunch.migrateLegacySession(prefs);
      expect(await nextLaunch.readCookie(), 'sv_session=new');
      expect(await nextLaunch.readSessionTag(), 'new-tag');
    });
  }

  test('旧版已连接词境公网时保留登录态并移除地址设置', () async {
    SharedPreferences.setMockInitialValues({
      addressKey: 'https://momo.nifawh.xyz',
    });
    final prefs = await SharedPreferences.getInstance();
    final store = SecureCredentialStore();
    await store.migrateLegacySession(prefs);
    expect(prefs.containsKey(addressKey), isFalse);
    expect(await store.readCookie(), 'sv_session=old');
    expect(await store.readSessionTag(), 'old-tag');
  });
}
