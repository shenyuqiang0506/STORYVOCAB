import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:storyvocab_flutter/core/models/generation_request.dart';
import 'package:storyvocab_flutter/core/models/session.dart';
import 'package:storyvocab_flutter/core/network/api_exception.dart';
import 'package:storyvocab_flutter/core/storage/study_draft_store.dart';
import 'package:storyvocab_flutter/features/generation/generation_api.dart';

import 'support/fakes.dart';
import 'support/generation_flow.dart';

void main() {
  Future<void> tap(WidgetTester tester, String label) async {
    await tester.tap(find.text(label));
    await tester.pumpAndSettle();
  }

  testWidgets('360dp、1.3 倍字号下取消、重试并精读', (tester) async {
    tester.view.physicalSize = const Size(360, 740);
    tester.view.devicePixelRatio = 1;
    tester.platformDispatcher.textScaleFactorTestValue = 1.3;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
    await runGenerationFlow(tester);
  });

  testWidgets('断网时保留真实进度，点重新连接只恢复查询', (tester) async {
    final api = FakeGenerationApi()
      ..lookupError = ApiException('网络异常', isNetwork: true);
    await loadGenerationDesk(tester, api);
    await tap(tester, 'AI 生成');
    await tap(tester, '生成短文');
    await tester.pump(const Duration(seconds: 12));
    await tester.pumpAndSettle();
    expect(find.text('生成中 · 已用 1 秒'), findsOneWidget);
    expect(find.text('生成短文'), findsNothing);
    api.lookupError = null;
    await tap(tester, '重新连接');
    expect(find.text('The Art Room'), findsOneWidget);
    expect(api.lookups, everyElement(api.starts.single.id));
  });

  testWidgets('不可用、暂停和样例词不匹配时仅提供粘贴导入', (tester) async {
    for (final (info, reason) in [
      (const GenerationInfo(mode: 'unavailable'), 'AI 生成暂不可用'),
      (const GenerationInfo(mode: 'compatible', paused: true), 'AI 生成已暂停'),
      (
        const GenerationInfo(mode: 'fixture', sampleWords: ['art', 'recall']),
        '样例短文仅支持 art、recall',
      ),
    ]) {
      await loadGenerationDesk(
        tester,
        FakeGenerationApi(),
        info: info,
        words: ['room', 'recall'],
      );
      expect(find.text(reason), findsOneWidget);
      expect(
        find.byKey(const ValueKey('study-generation-button')),
        findsNothing,
      );
      await tap(tester, '粘贴导入');
      expect(find.byKey(const ValueKey('import-en')), findsOneWidget);
      await tester.pumpWidget(const SizedBox());
    }
  });

  testWidgets('样例词顺序可变，隐藏模型控件，保存阶段不可取消', (tester) async {
    final api = FakeGenerationApi()..initial = const Generating('saving', 15);
    await loadGenerationDesk(
      tester,
      api,
      info: const GenerationInfo(
        mode: 'fixture',
        sampleWords: ['recall', 'art'],
      ),
    );
    await tap(tester, '样例短文');
    expect(find.text('深度思考'), findsNothing);
    expect(find.text('难度'), findsNothing);
    await tap(tester, '生成样例短文');
    expect(find.text('保存中'), findsOneWidget);
    expect(find.text('取消生成'), findsNothing);
    await tester.pageBack();
    await tester.pumpAndSettle();
    await tester.pump(const Duration(seconds: 2));
    await tester.pumpAndSettle();
    expect(find.text('The Art Room'), findsNothing);
    await tap(tester, '打开短文');
    expect(find.text('The Art Room'), findsOneWidget);
    expect(api.starts.length, 1);
  });

  testWidgets('过期任务只查询原编号，换词后仍展示原词表并可查看历史', (tester) async {
    final api = FakeGenerationApi()
      ..lookupError = ApiException(
        '请查看练习历史。',
        code: 'job_not_found',
        status: 404,
      );
    final store = MemoryStudyDraftStore();
    final input = GenerationRequest(words: ['room', 'campus']);
    await store.saveGeneration(generationScope, input);
    await loadGenerationDesk(tester, api, store: store);
    await tap(tester, '查看任务');
    expect(find.text('room  ·  campus'), findsOneWidget);
    await tap(tester, '查看历史');
    expect(find.text('练习历史'), findsOneWidget);
    expect(api.lookups, [input.id]);
    expect(api.starts, isEmpty);
    await tester.pageBack();
    await tester.pumpAndSettle();
    await tap(tester, '返回选词');
    expect(store.readGeneration(generationScope), isNull);
    expect(find.text('AI 生成'), findsOneWidget);
  });

  testWidgets('长词表可展开，限额回显并保留导入入口', (tester) async {
    final api = FakeGenerationApi()
      ..initial = const GenerationStopped('今日 AI 额度已用完。');
    final words = [
      'art',
      'recall',
      'university',
      'government',
      'education',
      'examination',
      'individual',
      'transportation',
    ];
    await loadGenerationDesk(
      tester,
      api,
      words: words,
      info: const GenerationInfo(mode: 'compatible'),
    );
    await tap(tester, 'AI 生成');
    expect(find.text('深度思考'), findsNothing);
    final list = find.text(words.join('  ·  '));
    expect(tester.widget<Text>(list).maxLines, 1);
    await tester.tap(find.byKey(const ValueKey('generation-words')));
    await tester.pumpAndSettle();
    expect(tester.widget<Text>(list).maxLines, isNull);
    await tap(tester, '生成短文');
    expect(find.text('今日 AI 额度已用完。'), findsOneWidget);
    await tap(tester, '粘贴导入');
    expect(find.byKey(const ValueKey('import-en')), findsOneWidget);
  });
}
