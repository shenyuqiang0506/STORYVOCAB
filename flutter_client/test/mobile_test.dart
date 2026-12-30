import 'dart:io';

import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:storyvocab_flutter/core/models/vocabulary.dart';
import 'package:storyvocab_flutter/core/network/api_exception.dart';
import 'package:storyvocab_flutter/core/storage/credential_store.dart';
import 'package:storyvocab_flutter/core/storage/study_draft_store.dart';
import 'package:storyvocab_flutter/features/mobile/mobile_tools.dart';
import 'package:storyvocab_flutter/features/mobile/offline_library.dart';
import 'package:storyvocab_flutter/features/mobile/reminder_page.dart';
import 'package:storyvocab_flutter/features/mobile/target_picker.dart';
import 'package:storyvocab_flutter/features/story/story.dart';

import 'support/fakes.dart';
import 'support/learning_flow.dart' show LearningFixture, hit;
import 'support/mobile_flow.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  final messenger =
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
  final channel = MobileTools.channel;
  final calls = <MethodCall>[];
  late FakeStoryApi stories;
  late MemoryStudyDraftStore drafts;
  Map<String, String>? incoming;
  bool denied = false;
  const scope = 'https://momo.nifawh.xyz|reader@example.com';

  setUp(() {
    calls.clear();
    stories = FakeStoryApi();
    drafts = MemoryStudyDraftStore();
    incoming = null;
    denied = false;
    messenger.setMockMethodCallHandler(channel, (call) async {
      calls.add(call);
      switch (call.method) {
        case 'takeIncoming':
          final data = incoming;
          incoming = null;
          return data;
        case 'scan':
          if (denied) throw PlatformException(code: 'denied');
          return 'Birds fir home.';
        case 'photo':
          return null;
        case 'setReminder':
          if (denied) throw PlatformException(code: 'denied');
      }
      return null;
    });
  });
  tearDown(() => messenger.setMockMethodCallHandler(channel, null));

  Future<void> launch(WidgetTester t) async {
    await t.pumpWidget(
      buildApp(
        controller: buildController(api: FakeAuthApi()..loggedIn = true),
        storyApi: stories,
        drafts: drafts,
      ),
    );
    await t.pumpAndSettle();
  }

  final input = find.byKey(const ValueKey('import-en'));
  String value(WidgetTester t) => t.widget<TextField>(input).controller!.text;

  testWidgets('360dp 大字号手动导入及逐句、逐词听写', (t) async {
    t.view.physicalSize = const Size(360, 740);
    t.view.devicePixelRatio = 1;
    t.platformDispatcher.textScaleFactorTestValue = 1.3;
    addTearDown(t.view.resetPhysicalSize);
    addTearDown(t.view.resetDevicePixelRatio);
    addTearDown(t.platformDispatcher.clearTextScaleFactorTestValue);
    await runMobileFlow(t);
    await hit(t, find.text('慢速'));
    final request = calls.lastWhere((e) => e.method == 'speak');
    expect(request.arguments, {'text': 'fly', 'slow': true});
  });

  testWidgets('分享正文只打开一次，保留原选词和导入草稿，取消选图不改正文', (t) async {
    const words = [VocabularyEntry(word: 'tree')];
    await drafts.writeSelection(scope, words);
    await drafts.writeImportDraft(
      scope,
      ImportDraft(
        title: '旧草稿',
        english: 'Old story.',
        chinese: '',
        vocabulary: words,
      ),
    );
    incoming = {'kind': 'share', 'text': 'A new story.'};
    await launch(t);
    expect(value(t), 'A new story.');
    await hit(t, find.text('从相册选取'));
    expect(value(t), 'A new story.');
    await t.binding.handlePopRoute();
    await t.pumpAndSettle();
    await hit(t, find.text('放弃'));
    expect(find.text('校对短文'), findsNothing);
    expect(stories.importCount, 0);
    expect((await drafts.readImportDraft(scope))!.title, '旧草稿');
    expect(await drafts.readSelection(scope), words);
  });

  testWidgets('拒绝相机后仍能粘贴，识别结果追加且可校对，网络失败不自动重发', (t) async {
    incoming = {'kind': 'import'};
    denied = true;
    await launch(t);
    await hit(t, find.text('拍照识别'));
    expect(find.textContaining('未获得相机权限'), findsOneWidget);
    await t.enterText(input, 'Spring comes.');
    denied = false;
    await hit(t, find.text('拍照识别'));
    expect(value(t), 'Spring comes.\n\nBirds fir home.');
    expect(stories.importCount, 0);
    await t.enterText(input, 'Birds fly home.');
    await hit(t, find.byKey(const ValueKey('choose-targets')));
    await hit(t, find.text('birds'));
    await hit(t, find.text('fly'));
    await hit(t, find.text('确定  2 / 30'));
    stories.importError = ApiException('断网', isNetwork: true);
    await hit(t, find.byKey(const ValueKey('import-submit')));
    expect(stories.lastEn, ['Birds fly home.']);
    expect(find.textContaining('避免重复导入'), findsOneWidget);
    for (final state in [
      AppLifecycleState.inactive,
      AppLifecycleState.hidden,
      AppLifecycleState.paused,
      AppLifecycleState.hidden,
      AppLifecycleState.inactive,
      AppLifecycleState.resumed,
    ]) {
      t.binding.handleAppLifecycleStateChanged(state);
    }
    await t.pumpAndSettle();
    expect(stories.importCount, 1);
    expect(value(t), 'Birds fly home.');
  });

  testWidgets('前台再次分享可直接校对，返回仍保留上一篇输入', (t) async {
    incoming = {'kind': 'share', 'text': 'First story.'};
    await launch(t);
    await t.enterText(input, 'First edited story.');
    incoming = {'kind': 'share', 'text': 'Second story.'};
    t.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
    t.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    await t.pumpAndSettle();
    expect(value(t), 'Second story.');
    await t.binding.handlePopRoute();
    await t.pumpAndSettle();
    await hit(t, find.text('放弃'));
    expect(value(t), 'First edited story.');
    expect(stories.importCount, 0);
  });

  testWidgets('只收到链接时不自动请求或将网址当正文', (t) async {
    incoming = {'kind': 'share', 'text': 'https://example.org/article'};
    await launch(t);
    expect(value(t), isEmpty);
    expect(find.textContaining('只收到链接'), findsOneWidget);
    expect(stories.importCount, 0);
  });

  testWidgets('提醒未主动开启不申请权限，拒绝后可以重试和取消', (t) async {
    await t.pumpWidget(const MaterialApp(home: ReminderPage()));
    await t.pumpAndSettle();
    expect(calls.map((c) => c.method), ['reminder']);
    denied = true;
    await hit(t, find.text('每天提醒我学习'));
    expect(find.textContaining('允许词境发送通知'), findsOneWidget);
    denied = false;
    await hit(t, find.text('每天提醒我学习'));
    expect(calls.last.arguments, 1200);
    await hit(t, find.text('每天提醒我学习'));
    expect(calls.last.arguments, -1);
  });

  testWidgets('断网恢复可从启动页进离线精读，禁用远端操作', (t) async {
    final root = Directory.systemTemp.createTempSync('cold-cache');
    addTearDown(() => root.deleteSync(recursive: true));
    final events = <String>[];
    final auth = await t.runAsync(() async {
      final library = OfflineLibrary(
        root: () async => root,
        readPosition: (id) async {
          events.add(id);
          return 0;
        },
        writePosition: (id, p) async {
          events.add(id);
        },
      );
      final auth = buildController(
        credentials: MemoryCredentialStore(cookie: 'sid=fake', tag: 'tag-test'),
        api: FakeAuthApi()..fetchError = ApiException('无网络', isNetwork: true),
        library: library,
      );
      await library.bind('tag-test', online: false);
      final story = Story.fromJson(LearningFixture.article);
      await library.save(story, story.reading.lines);
      await auth.init();
      return auth;
    });
    await t.pumpWidget(buildApp(controller: auth!));
    await t.pumpAndSettle();
    await hit(t, find.text('离线阅读'));
    await hit(t, find.text('A second look'));
    expect(find.text('开始挖空练习'), findsNothing);
    await hit(t, find.text('显示译文'));
    expect(find.text('天色已晚。'), findsOneWidget);
    await hit(t, find.byTooltip('发音与听写'));
    await hit(t, find.byTooltip('播放'));
    expect(calls.last.arguments['text'], 'It was late.');
    expect(events, isEmpty);
  });

  test('目标词按出现顺序去重，保留连字符和缩写', () {
    expect(articleWords("Nice nice sky-blue, can’t! 42 天").toList(), [
      'nice',
      'sky-blue',
      "can't",
    ]);
  });
}
