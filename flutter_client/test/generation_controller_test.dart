import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:storyvocab_flutter/core/models/generation_request.dart';
import 'package:storyvocab_flutter/core/network/api_exception.dart';
import 'package:storyvocab_flutter/core/storage/study_draft_store.dart';
import 'package:storyvocab_flutter/features/generation/generation_api.dart';
import 'package:storyvocab_flutter/features/generation/generation_controller.dart';

import 'support/fakes.dart';
import 'support/generation_flow.dart';

void main() {
  late FakeGenerationApi api;
  late StudyDraftStore drafts;
  late GenerationRequest request;
  late GenerationController controller;
  GenerationController create() => GenerationController(
    api: api,
    stories: FakeStoryApi()..result = generatedStory(),
    drafts: drafts,
    scope: 'one',
  );

  setUp(() {
    api = FakeGenerationApi();
    drafts = MemoryStudyDraftStore();
    request = GenerationRequest(words: ['art', 'recall']);
    controller = create();
  });
  tearDown(() => controller.dispose());

  testWidgets('覆盖推荐风格后取消并重进保留实际风格，切换目标才更换推荐', (tester) async {
    controller.prepare(request.words, suggestedStyle: '六级英语阅读');
    expect(controller.initialStyle, '六级英语阅读');
    api.initial = const GenerationStopped('已取消', cancelled: true);
    await controller.submit(request);
    controller.prepare(request.words, suggestedStyle: '六级英语阅读');
    expect(controller.initialStyle, '生活故事');
    await controller.submit(
      GenerationRequest(words: request.words, style: controller.initialStyle!),
    );
    expect(api.starts.map((item) => item.id), [request.id, request.id]);
    controller.prepare(request.words, suggestedStyle: '考研英语阅读');
    expect(controller.initialStyle, '考研英语阅读');
  });

  testWidgets('重复点击与提交超时只发一次 POST，自动查询原任务', (tester) async {
    api.startError = ApiException('请求超时', isNetwork: true);
    await Future.wait([controller.submit(request), controller.submit(request)]);
    expect(api.starts.single, request);
    expect(drafts.readGeneration('one')?.id, request.id);
    expect(drafts.readGeneration('two'), isNull);
    await tester.pump(const Duration(seconds: 3));
    expect(api.lookups, [request.id]);
    expect(controller.state, GenerationState.ready);
    expect(controller.story?.summary.title, 'The Art Room');
    controller.finish();
    expect(drafts.readGeneration('one'), isNull);
    expect(api.starts.length, 1);
  });

  testWidgets('后台停止轮询，恢复立即查询，取消晚于保存时以服务端为准', (tester) async {
    api.canCancel = false;
    api.result = const Generating('supplementing', 7);
    await controller.submit(request);
    controller.pause();
    await tester.pump(const Duration(seconds: 10));
    expect(api.lookups, isEmpty);
    controller.resume();
    await tester.pump();
    expect(api.lookups, [request.id]);
    expect(controller.progress?.label, '补充目标词');
    api.result = const Generating('saving', 9);
    controller.cancel();
    controller.cancel();
    await tester.pump();
    expect(api.cancellations, [request.id]);
    expect(controller.canCancel, isFalse);
    expect(controller.progress?.elapsed, 9);
    api.result = const Generated('story-1');
    await tester.pump(const Duration(milliseconds: 1350));
    expect(controller.story, isNotNull);
  });

  testWidgets('连续断网保留阶段，自动重试有上限，手动连接只查原任务', (tester) async {
    api.lookupError = ApiException('网络中断', isNetwork: true);
    await controller.submit(request);
    for (var i = 0; i < 4; i++) {
      await tester.pump(const Duration(seconds: 6));
    }
    expect(controller.state, GenerationState.offline);
    expect(controller.progress?.elapsed, 1);
    expect(api.lookups.length, 3);
    api.lookupError = null;
    await controller.reconnect();
    expect(controller.state, GenerationState.ready);
    expect(api.starts.length, 1);
    expect(api.lookups, everyElement(request.id));
  });

  test('已失败请求同设置复用编号，顺序、主题或设置变化会更新编号', () async {
    api.initial = const GenerationStopped('额度不足');
    await controller.submit(request);
    expect(controller.state, GenerationState.failed);
    expect(request.toJson(), isNot(contains('topics')));
    await controller.submit(GenerationRequest(words: request.words));
    expect(api.starts.last.id, request.id);
    for (final next in [
      GenerationRequest(words: ['recall', 'art']),
      GenerationRequest(words: ['recall', 'art'], topics: ['科技']),
      GenerationRequest(
        words: ['recall', 'art'],
        topics: ['科技'],
        deepThinking: true,
      ),
    ]) {
      await controller.submit(next);
      expect(api.starts.last.id, next.id);
    }
    expect(drafts.readGeneration('one'), isNull);
  });

  test('重启后按账号恢复原请求，已完成但未打开的短文仍可领取', () async {
    controller.dispose();
    SharedPreferences.setMockInitialValues({});
    final prefs = await SharedPreferences.getInstance();
    drafts = SharedPreferencesStudyDraftStore(prefs);
    final input = GenerationRequest(
      words: request.words,
      topics: ['科技'],
      deepThinking: true,
      style: '六级英语阅读',
    );
    await drafts.saveGeneration('one', input);
    await drafts.writeImportDraft(
      'one',
      const ImportDraft(english: 'I recall the art.'),
    );
    drafts = SharedPreferencesStudyDraftStore(prefs);
    controller = create();
    await controller.restore();
    expect(api.lookups, [input.id]);
    expect(api.starts, isEmpty);
    expect(controller.request?.toJson(), input.toJson());
    expect(drafts.readGeneration('one')?.id, input.id);
    expect(drafts.readGeneration('two'), isNull);
    controller.finish();
    expect(drafts.readGeneration('one'), isNull);
    expect((await drafts.readImportDraft('one'))?.english, 'I recall the art.');
  });

  test('删除已生成的短文只清除对应任务的领取入口', () async {
    api.initial = const Generated('story-1');
    await controller.submit(request);
    expect(controller.state, GenerationState.ready);
    controller.forgetStory('other');
    expect(controller.story, isNotNull);
    controller.forgetStory('story-1');
    expect(controller.state, GenerationState.idle);
    expect(controller.story, isNull);
    expect(drafts.readGeneration('one'), isNull);
  });

  test('未知状态和错误任务编号不会串到当前文章', () {
    expect(
      () => GenerationUpdate.parse(request.id, {
        'job_id': 'wrong',
        'status': 'succeeded',
        'id': 'story-1',
      }),
      throwsA(isA<ApiException>()),
    );
    expect(
      () => GenerationUpdate.parse(request.id, {
        'job_id': request.id,
        'status': 'unknown',
      }),
      throwsA(isA<ApiException>()),
    );
    expect(
      (GenerationUpdate.parse(request.id, {
        'id': 'story-1',
        'story': {},
      }) as Generated).storyId,
      'story-1',
    );
  });
}
