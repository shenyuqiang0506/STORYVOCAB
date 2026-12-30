import '../../../core/models/session.dart';
import '../../../core/models/study_goal.dart';
import '../../../core/network/api_client.dart';
import '../../../core/network/api_exception.dart';

abstract class AuthApi {
  Future<Session> fetchSession();

  Future<void> login({required String email, required String password});

  Future<void> register({
    required String email,
    required String password,
    String? inviteCode,
    bool keepHistory = false,
  });

  Future<void> recoverLegacy(String token);
  Future<void> resetPassword(
    String email,
    String resetToken,
    String newPassword,
  );
  Future<void> changePassword(String currentPassword, String newPassword);
  Future<void> connectMaimemo(String token);
  Future<void> disconnectMaimemo();
  Future<void> clearHistory();
  Future<GoalUpdate> saveGoal(StudyGoal? goal, int version);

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
    bool keepHistory = false,
  }) async {
    final code = inviteCode?.trim();
    await _client.post(
      '/auth/email/register',
      body: {
        'email': email.trim().toLowerCase(),
        'password': password,
        if (keepHistory) 'keep_history': true,
        if (code != null && code.isNotEmpty) 'invite_code': code,
      },
    );
  }

  Future<void> _submit(String path, Map<String, Object> fields) async {
    final data = await _client.post(path, body: fields);
    if (data['ok'] != true) throw ApiException('未能确认操作结果，请刷新后核对。');
  }

  @override
  Future<void> recoverLegacy(String token) =>
      _submit('/auth/maimemo/token', {'token': token.trim()});

  @override
  Future<void> resetPassword(
    String email,
    String resetToken,
    String newPassword,
  ) => _submit('/auth/email/reset-password', {
    'email': email.trim().toLowerCase(),
    'reset_token': resetToken.trim(),
    'new_password': newPassword,
  });

  @override
  Future<void> changePassword(String currentPassword, String newPassword) =>
      _submit('/account/password', {
        'current_password': currentPassword,
        'new_password': newPassword,
      });

  @override
  Future<void> connectMaimemo(String token) =>
      _submit('/account/maimemo/token', {'token': token.trim()});

  @override
  Future<void> disconnectMaimemo() =>
      _submit('/account/disconnect', {'service': 'maimemo'});

  @override
  Future<GoalUpdate> saveGoal(StudyGoal? goal, int version) async =>
      GoalUpdate.fromJson(
        await _client.post(
          '/account/study-goal',
          body: {'goal': goal?.toJson(), 'version': version},
        ),
      );

  @override
  Future<void> clearHistory() =>
      _submit('/account/history/clear', {'confirmed': true});

  @override
  Future<void> logout() async {
    await _client.post('/auth/logout');
  }
}
