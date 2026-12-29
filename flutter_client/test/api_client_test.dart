import 'package:storyvocab_flutter/core/models/generation_request.dart';
import 'package:storyvocab_flutter/features/generation/generation_api.dart';

import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:storyvocab_flutter/core/models/practice_draft.dart';
import 'package:storyvocab_flutter/core/models/vocabulary.dart';
import 'package:storyvocab_flutter/features/story/story_api.dart';
import 'package:storyvocab_flutter/core/network/api_client.dart';
import 'package:storyvocab_flutter/core/network/api_exception.dart';
import 'package:storyvocab_flutter/core/storage/credential_store.dart';

class _RecordedRequest {
  _RecordedRequest({
    required this.method,
    required this.path,
    required this.cookie,
    required this.tag,
    required this.body,
  });

  final String method;
  final String path;
  final String? cookie;
  final String? tag;
  final String body;
}

class _TestServer {
  _TestServer(this._handler);

  final Future<void> Function(HttpRequest request, String body) _handler;

  late HttpServer _server;
  final requests = <_RecordedRequest>[];

  Future<void> start() async {
    _server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    _server.listen((request) async {
      final body = await utf8.decoder.bind(request).join();
      requests.add(
        _RecordedRequest(
          method: request.method,
          path: request.uri.path,
          cookie: request.headers.value(HttpHeaders.cookieHeader),
          tag: request.headers.value('x-storyvocab-session'),
          body: body,
        ),
      );
      await _handler(request, body);
    });
  }

  // 只在测试中将请求转到回环服务器，保证不会访问生产数据。
  Dio localTransport() {
    final dio = Dio();
    final port = _server.port;
    dio.interceptors.add(
      InterceptorsWrapper(
        onRequest: (options, handler) {
          expect(options.uri.origin, 'https://momo.nifawh.xyz');
          expect(options.followRedirects, isFalse);
          options.path = options.uri
              .replace(scheme: 'http', host: '127.0.0.1', port: port)
              .toString();
          handler.next(options);
        },
      ),
    );
    return dio;
  }

  Future<void> close() => _server.close(force: true);
}

Future<void> _json(
  HttpRequest request,
  int status,
  Map<String, dynamic> payload, {
  List<String> setCookies = const [],
}) async {
  request.response.statusCode = status;
  request.response.headers.contentType = ContentType.json;
  for (final cookie in setCookies) {
    request.response.headers.add(HttpHeaders.setCookieHeader, cookie);
  }
  request.response.write(jsonEncode(payload));
  await request.response.close();
}

void main() {
  test('受保护接口的 401 触发校验，登录和会话探测自身的 401 不递归', () async {
    final server = _TestServer((request, _) async {
      await _json(request, 401, {'message': '登录已过期'});
    });
    await server.start();
    addTearDown(server.close);
    final client = ApiClient(
      credentials: MemoryCredentialStore(),
      dio: server.localTransport(),
    );
    var invalidations = 0;
    client.onSessionInvalidated = () => invalidations++;
    for (final path in [
      '/auth/session',
      '/auth/email/login',
      '/generations?page=1',
    ]) {
      await expectLater(client.get(path), throwsA(isA<ApiException>()));
    }
    await Future<void>.delayed(Duration.zero);
    expect(invalidations, 1);
  });

  test('退出前发出的会话探测迟到时，不得写回旧的 Cookie 和标签', () async {
    final received = Completer<void>();
    final reply = Completer<void>();
    final server = _TestServer((request, _) async {
      received.complete();
      await reply.future;
      await _json(
        request,
        200,
        {'session_tag': 'late-tag'},
        setCookies: ['sv_session=old'],
      );
    });
    await server.start();
    addTearDown(server.close);
    final credentials = MemoryCredentialStore(
      cookie: 'sv_session=initial',
      tag: 'initial',
    );
    final client = ApiClient(
      credentials: credentials,
      dio: server.localTransport(),
    );
    await client.loadSession();
    final pending = client.get('/auth/session');
    await received.future;
    client.clearSessionCache();
    await credentials.clearCredentials();
    reply.complete();
    await expectLater(pending, throwsA(isA<ApiException>()));
    expect(credentials.cookie, isNull);
    expect(credentials.tag, isNull);
    expect(client.sessionTag, isNull);
  });

  test('后台生成、查询和取消携带相同的提交编号和会话', () async {
    final input = GenerationRequest(
      words: ['art', 'recall'],
      level: '高级',
      style: '考研英语阅读',
      deepThinking: true,
      topics: ['教育'],
    );
    final id = input.id;
    final server = _TestServer((request, body) async {
      if (request.uri.path.endsWith('/cancel')) {
        return _json(request, 200, {'cancelled': true});
      }
      if (request.method == 'POST') {
        return _json(request, 202, {
          'job_id': id,
          'status': 'running',
          'stage': 'writing',
          'elapsed': 3,
        });
      }
      return _json(request, 200, {
        'job_id': id,
        'status': 'cancelled',
        'message': '已取消生成',
      });
    });
    await server.start();
    addTearDown(server.close);
    final client = ApiClient(
      credentials: MemoryCredentialStore(cookie: 'sv_session=abc', tag: 'tag'),
      dio: server.localTransport(),
    );
    await client.loadSession();
    final api = HttpGenerationApi(client);
    expect((await api.start(input) as Generating).elapsed, 3);
    expect(await api.cancel(id), isTrue);
    expect((await api.lookup(id) as GenerationStopped).cancelled, isTrue);
    expect(server.requests.map((r) => '${r.method} ${r.path}'), [
      'POST /api/generate',
      'POST /api/generate/$id/cancel',
      'GET /api/generate/$id',
    ]);
    expect(jsonDecode(server.requests.first.body), {
      'request_id': id,
      'background': true,
      'words': ['art', 'recall'],
      'level': '高级',
      'style': '考研英语阅读',
      'deep_thinking': true,
      'topics': ['教育'],
    });
    expect(
      server.requests.every(
        (r) => r.cookie == 'sv_session=abc' && r.tag == 'tag',
      ),
      isTrue,
    );
  });

  test('导入、历史、详情和判分使用同一文章与正确的会话、答案编号', () async {
    const id = '123456789012345678901234';
    const title = 'After class';
    const paragraph = 'I recalled the art.';
    const record = {
      'id': id,
      'source': 'import',
      'created_at': '2026-12-20T08:00:00Z',
      'story': {
        'title': title,
        'paragraphs': [
          {'en': paragraph, 'zh': '我想起了那件艺术品。'},
        ],
        'vocabulary': [
          {'word': 'art'},
          {
            'word': 'recall',
            'forms': ['recalled'],
          },
        ],
      },
    };
    final draft = PracticeDraft(answers: {'1': '', '2': '  Recalled '})
        .forSubmission();
    final server = _TestServer((request, body) async {
      switch (request.uri.toString()) {
        case '/api/stories/import':
          await _json(request, 201, record);
        case '/api/generations?page=2':
          await _json(request, 200, {
            'items': [
              {'id': id, 'title': title},
            ],
            'has_more': true,
          });
        case '/api/generations/$id':
          await _json(request, 200, record);
        case '/api/generations/$id/practice':
          await _json(request, 200, {
            'attempt_id': draft.attemptId,
            'correct_count': 1,
            'total_count': 2,
            'ratio': 0.5,
            'answer_items': [
              {'group_id': 1, 'answer': '', 'correct': false},
              {'group_id': 2, 'answer': '  Recalled ', 'correct': true},
            ],
          });
        default:
          await _json(request, 404, {});
      }
    });
    await server.start();
    addTearDown(server.close);
    final client = ApiClient(
      credentials: MemoryCredentialStore(
        cookie: 'sv_session=test',
        tag: 'session-tag',
      ),
      dio: server.localTransport(),
    );
    await client.loadSession();
    final api = HttpStoryApi(client);
    final imported = await api.importStory(
      title: title,
      enParagraphs: [paragraph],
      zhParagraphs: ['我想起了那件艺术品。'],
      vocabulary: const [
        VocabularyEntry(word: 'art'),
        VocabularyEntry(word: 'recall'),
      ],
    );
    expect(imported.order, [2, 1]);
    final history = await api.history(2);
    expect(history.hasMore, isTrue);
    final reopened = await api.fetchStory(history.items.single.id);
    expect(reopened.summary.title, title);
    expect(reopened.vocabulary.last.forms, ['recalled']);
    expect(reopened.paragraphs.single.translation, '我想起了那件艺术品。');
    final score = await api.submit(reopened, draft);
    expect(score.percent, 50);
    expect(score.items.last.correct, isTrue);
    expect(server.requests.map((r) => r.method), [
      'POST',
      'GET',
      'GET',
      'POST',
    ]);
    expect(
      server.requests.every(
        (r) => r.tag == 'session-tag' && r.cookie == 'sv_session=test',
      ),
      isTrue,
    );
    expect(jsonDecode(server.requests.last.body), {
      'attempt_id': draft.attemptId,
      'answers': {'1': '', '2': '  Recalled '},
    });
  });

  test('会话探测保存标签与 Cookie，后续请求携带它们', () async {
    final server = _TestServer((request, body) async {
      if (request.uri.path == '/api/auth/session') {
        await _json(
          request,
          200,
          {
            'mode': 'email',
            'email': 'reader@example.com',
            'session_tag': 'fresh-tag',
          },
          setCookies: ['sv_session=abc; Path=/; HttpOnly; SameSite=Lax'],
        );
      } else {
        await _json(request, 200, {'items': <Object>[]});
      }
    });
    await server.start();
    addTearDown(server.close);

    final credentials = MemoryCredentialStore(
      cookie: 'sv_session=stale',
      tag: 'old-tag',
    );
    final client = ApiClient(
      credentials: credentials,
      dio: server.localTransport(),
    );
    await client.loadSession();

    await client.get('/auth/session');

    expect(server.requests.first.tag, isNull, reason: '/auth/session 不应带旧标签');
    expect(server.requests.first.cookie, 'sv_session=stale');
    expect(credentials.tag, 'fresh-tag');
    expect(credentials.cookie, 'sv_session=abc');

    await client.get('/study/today');
    expect(server.requests.last.tag, 'fresh-tag');
    expect(server.requests.last.cookie, 'sv_session=abc');
  });

  test('登录写入 Cookie，409 session_changed 触发会话失效回调', () async {
    final server = _TestServer((request, body) async {
      if (request.uri.path == '/api/auth/email/login') {
        await _json(
          request,
          200,
          {'ok': true},
          setCookies: [
            'sv_session=login-cookie; Path=/; HttpOnly; SameSite=Lax',
          ],
        );
      } else {
        await _json(request, 409, {
          'code': 'session_changed',
          'message': '登录状态已变更，请刷新页面后重试。',
        });
      }
    });
    await server.start();
    addTearDown(server.close);

    final credentials = MemoryCredentialStore();
    final client = ApiClient(
      credentials: credentials,
      dio: server.localTransport(),
    );
    await client.loadSession();
    var invalidated = false;
    client.onSessionInvalidated = () => invalidated = true;

    await client.post(
      '/auth/email/login',
      body: {'email': 'reader@example.com', 'password': 'password12345'},
    );
    expect(credentials.cookie, 'sv_session=login-cookie');
    expect(server.requests.first.body, contains('reader@example.com'));

    await expectLater(
      client.get('/study/today'),
      throwsA(
        isA<ApiException>()
            .having((error) => error.code, 'code', 'session_changed')
            .having((error) => error.status, 'status', 409)
            .having((error) => error.message, 'message', '登录状态已变更，请刷新页面后重试。'),
      ),
    );
    await Future<void>.delayed(const Duration(milliseconds: 20));
    expect(invalidated, isTrue);
  });

  test('登出响应的过期 Cookie 会被清除', () async {
    final server = _TestServer((request, body) async {
      await _json(
        request,
        200,
        {'ok': true},
        setCookies: ['sv_session=; Path=/; Max-Age=0'],
      );
    });
    await server.start();
    addTearDown(server.close);

    final credentials = MemoryCredentialStore(cookie: 'sv_session=abc');
    final client = ApiClient(
      credentials: credentials,
      dio: server.localTransport(),
    );
    await client.loadSession();

    await client.post('/auth/logout');
    expect(credentials.cookie, isNull);
  });

  test('错误密码等服务端错误原样映射，网络失败标记为 isNetwork', () async {
    final server = _TestServer((request, body) async {
      await _json(request, 401, {
        'code': 'email_credentials',
        'message': '邮箱或密码不正确。',
      });
    });
    await server.start();
    final credentials = MemoryCredentialStore();
    final client = ApiClient(
      credentials: credentials,
      dio: server.localTransport(),
    );
    await client.loadSession();

    await expectLater(
      client.post(
        '/auth/email/login',
        body: {'email': 'a@b.co', 'password': 'x'},
      ),
      throwsA(
        isA<ApiException>()
            .having((error) => error.message, 'message', '邮箱或密码不正确。')
            .having((error) => error.code, 'code', 'email_credentials')
            .having((error) => error.status, 'status', 401)
            .having((error) => error.isNetwork, 'isNetwork', isFalse),
      ),
    );

    await server.close();
    await expectLater(
      client.get('/auth/session'),
      throwsA(
        isA<ApiException>().having(
          (error) => error.isNetwork,
          'isNetwork',
          isTrue,
        ),
      ),
    );
  });
}
