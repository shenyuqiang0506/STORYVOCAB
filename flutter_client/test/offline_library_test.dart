import 'dart:async';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:storyvocab_flutter/core/network/api_exception.dart';
import 'package:storyvocab_flutter/core/storage/credential_store.dart';
import 'package:storyvocab_flutter/features/auth/auth_controller.dart';
import 'package:storyvocab_flutter/features/mobile/offline_library.dart';
import 'package:storyvocab_flutter/features/story/story.dart';

import 'support/fakes.dart';
import 'support/learning_flow.dart';

void main() {
  late Directory root;
  late Story story;
  late OfflineLibrary library;
  late List<int> sent;
  int remote = 0;
  setUp(() async {
    root = await Directory.systemTemp.createTemp('storyvocab-library');
    story = Story.fromJson(LearningFixture.article);
    sent = [];
    remote = 0;
    library = OfflineLibrary(
      root: () async => root,
      readPosition: (_) async => remote,
      writePosition: (_, p) async {
        sent.add(p);
        remote = p;
      },
    );
    await library.bind('tag-test', online: false);
    await library.save(story, story.reading.lines);
  });
  tearDown(() async {
    await root.delete(recursive: true);
  });

  test('单篇删除移除离线副本和待传位置，重开仍为空，旧账号回执不影响新账号', () async {
    await library.record('entry', 4300);
    expect(library.pending, 1);
    final remove = library.removalFor('entry');
    await remove();
    expect(library.pending, 0);
    await library.bind('tag-test', online: false);
    expect(library.contains('entry'), isFalse);
    await library.bind('another-account', online: false);
    await library.save(story, story.reading.lines);
    await remove();
    expect(library.contains('entry'), isTrue);
  });

  test('同一邮箱换发会话后离线副本迁移，云端清空后不再恢复', () async {
    final api = FakeAuthApi()..loggedIn = true;
    final auth = buildController(api: api, library: library);
    await auth.init();
    await auth.changePassword('original', 'new-password');
    expect(library.contains('entry'), isTrue);
    await library.bind('tag-test', online: false);
    expect(library.list, isEmpty);
    await library.bind('changed-1', online: true);
    expect(library.contains('entry'), isTrue);
    await auth.clearHistory(() async {});
    expect(library.list, isEmpty);
    expect(library.online, isTrue);
    await library.bind('changed-1', online: false);
    expect(library.list, isEmpty);
  });

  test('冷启动仅恢复当前凭据的副本、授权、译句与词形，不发送请求', () async {
    await library.record('entry', 4200);
    await library.bind('other', online: false);
    expect(library.list, isEmpty);
    final auth = buildController(
      api: FakeAuthApi()..fetchError = ApiException('断网', isNetwork: true),
      credentials: MemoryCredentialStore(cookie: 'sid=fake', tag: 'tag-test'),
      library: library,
    );
    await auth.init();
    expect(auth.status, AuthStatus.startupError);
    expect(library.online, isFalse);
    expect(library.list.single.title, 'A second look');
    final saved = library.open('entry');
    expect(saved.reading.lines, story.reading.lines);
    expect(saved.reading.analyses, story.reading.analyses);
    expect(saved.reading.attribution, story.reading.attribution);
    expect(saved.vocabulary.first.forms, ['Recalled']);
    expect(saved.reading.position, 4200);
    expect(sent, isEmpty);
    final files = await root
        .list(recursive: true)
        .where((f) => f is File)
        .toList();
    expect(files.single.path, isNot(contains('tag-test')));
    expect(
      await (files.single as File).readAsString(),
      isNot(contains('sid=fake')),
    );
    auth.dispose();
  });

  test('启动时服务器明确返回 401，清理未打开过的离线文件', () async {
    final cold = OfflineLibrary(
      root: () async => root,
      readPosition: (_) async => 0,
      writePosition: (_, p) async => sent.add(p),
    );
    final auth = buildController(
      api: FakeAuthApi()..fetchError = ApiException('过期', status: 401),
      credentials: MemoryCredentialStore(cookie: 'sid=fake', tag: 'tag-test'),
      library: cold,
    );
    await auth.init();
    expect(auth.status, AuthStatus.unauthenticated);
    await cold.bind('tag-test', online: false);
    expect(cold.list, isEmpty);
    expect(sent, isEmpty);
    auth.dispose();
  });

  test('只有标签没有 Cookie 时不展示缓存', () async {
    final auth = buildController(
      api: FakeAuthApi()..fetchError = ApiException('断网', isNetwork: true),
      credentials: MemoryCredentialStore(tag: 'tag-test'),
      library: library,
    );
    await auth.init();
    expect(library.available, isFalse);
    expect(library.list, isEmpty);
    auth.dispose();
  });

  test('连续滚动只同步最后的位置，并发重试共享请求', () async {
    await Future.wait([
      library.record('entry', 2200),
      library.record('entry', 7400),
    ]);
    await library.bind('tag-test', online: true);
    await Future.wait([library.sync(), library.sync()]);
    expect(sent, [7400]);
    expect(library.pending, 0);
    await library.bind('tag-test', online: true);
    await library.sync();
    expect(sent, [7400]);
  });

  test('服务端已写入但响应丢失，重启先查询，不再重复提交', () async {
    final unstable = OfflineLibrary(
      root: () async => root,
      readPosition: (_) async => remote,
      writePosition: (_, p) async {
        sent.add(p);
        remote = p;
        throw ApiException('断网', isNetwork: true);
      },
    );
    await unstable.bind('tag-test', online: true);
    await unstable.record('entry', 8800);
    await unstable.sync();
    expect(unstable.pending, 1);
    await library.bind('tag-test', online: true);
    await library.sync();
    expect(library.pending, 0);
    expect(sent, [8800]);
  });

  test('旧请求完成时不覆盖更新的位置', () async {
    final waiting = Completer<void>(), started = Completer<void>();
    final slow = OfflineLibrary(
      root: () async => root,
      readPosition: (_) async => remote,
      writePosition: (_, p) async {
        sent.add(p);
        if (!started.isCompleted) {
          started.complete();
          await waiting.future;
        }
        remote = p;
      },
    );
    await slow.bind('tag-test', online: true);
    await slow.record('entry', 1000);
    await started.future;
    await slow.record('entry', 9000);
    waiting.complete();
    await slow.sync();
    expect(sent, [1000, 9000]);
    expect(slow.open('entry').reading.position, 9000);
    expect(slow.pending, 0);
  });

  test('账号切换使未完成的同步失效', () async {
    final waiting = Completer<int>();
    final slow = OfflineLibrary(
      root: () async => root,
      readPosition: (_) => waiting.future,
      writePosition: (_, p) async => sent.add(p),
    );
    await slow.bind('tag-test', online: true);
    await slow.record('entry', 4000);
    final running = slow.sync();
    await slow.bind('another-tag', online: true);
    waiting.complete(0);
    await running;
    expect(sent, isEmpty);
    expect(slow.list, isEmpty);
  });

  test('会话失效清除本地副本和凭据', () async {
    final credentials = MemoryCredentialStore(
      cookie: 'sid=fake',
      tag: 'tag-test',
    );
    final api = FakeAuthApi()..loggedIn = true;
    final auth = buildController(
      api: api,
      credentials: credentials,
      library: library,
    );
    await auth.init();
    expect(library.list, hasLength(1));
    api.fetchError = ApiException('过期', status: 401);
    await auth.refreshSession();
    expect(auth.isAuthenticated, isFalse);
    expect(credentials.cookie, isNull);
    expect(library.list, isEmpty);
    await library.bind('tag-test', online: false);
    expect(library.list, isEmpty);
    auth.dispose();
  });

  test('AI 故事仅本地保存进度，移除副本后重启仍为空', () async {
    final ai = Story.fromJson({
      'id': 'ai',
      'source': 'ai',
      'story': {
        'title': 'AI',
        'paragraphs': [
          {'en': 'A bird.'},
        ],
      },
    });
    await library.bind('tag-test', online: true);
    await library.save(ai, ai.reading.lines);
    await library.record('ai', 7000);
    expect(sent, isEmpty);
    expect(library.pending, 0);
    await library.remove('ai');
    await library.bind('tag-test', online: false);
    expect(library.contains('ai'), isFalse);
  });
}
