import '../../../core/models/session.dart';
import '../../../core/network/api_client.dart';

abstract class AuthApi {
  Future<Session> fetchSession();

  Future<void> login({required String email, required String password});

  Future<void> register({
    required String email,
    required String password,
    String? inviteCode,
  });

  Future<void> logout();
}

class HttpAuthApi implements AuthApi {
  HttpAuthApi(this._client);

  final ApiClient _client;

  @override
  Future<Session> fetchSession() async {
    final data = await _client.get('/auth/session');
    return Session.fromJson(data);
  }

  @override
  Future<void> login({required String email, required String password}) async {
    await _client.post(
      '/auth/email/login',
      body: {'email': email.trim().toLowerCase(), 'password': password},
    );
  }

  @override
  Future<void> register({
    required String email,
    required String password,
    String? inviteCode,
  }) async {
    final code = inviteCode?.trim();
    await _client.post(
      '/auth/email/register',
      body: {
        'email': email.trim().toLowerCase(),
        'password': password,
        if (code != null && code.isNotEmpty) 'invite_code': code,
      },
    );
  }

  @override
  Future<void> logout() async {
    await _client.post('/auth/logout');
  }
}
