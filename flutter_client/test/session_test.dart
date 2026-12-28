import 'package:flutter_test/flutter_test.dart';
import 'package:storyvocab_flutter/core/models/session.dart';

void main() {
  test('解析未登录的公开会话信息', () {
    final session = Session.fromJson({
      'mode': null,
      'email': null,
      'session_tag': null,
      'can_keep_history': false,
      'auth_mode': 'fixture',
      'token_page': 'https://example.com/token',
      'env_token': false,
      'registration_mode': 'invite',
      'announcement': '本周维护通知',
      'generation': {
        'mode': 'compatible',
        'deep_thinking_model': 'deepseek-v4-pro',
      },
    });

    expect(session.isAuthenticated, isFalse);
    expect(session.registrationInvite, isTrue);
    expect(session.announcement, '本周维护通知');
    expect(session.generation.available, isTrue);
    expect(session.generation.supportsDeepThinking, isTrue);
  });

  test('解析已登录会话与不可用生成模式', () {
    final session = Session.fromJson({
      'mode': 'email',
      'email': 'reader@example.com',
      'session_tag': 'tag-1',
      'registration_mode': 'closed',
      'generation': {'mode': 'unavailable', 'paused': true},
    });

    expect(session.isAuthenticated, isTrue);
    expect(session.email, 'reader@example.com');
    expect(session.sessionTag, 'tag-1');
    expect(session.registrationClosed, isTrue);
    expect(session.generation.available, isFalse);
    expect(session.generation.supportsDeepThinking, isFalse);
  });

  test('缺省字段回退到安全默认值', () {
    final session = Session.fromJson({'email': 'a@b.co'});
    expect(session.isAuthenticated, isTrue);
    expect(session.registrationMode, 'closed');
    expect(session.generation.mode, 'unavailable');
    expect(session.authMode, 'fixture');
  });
}
