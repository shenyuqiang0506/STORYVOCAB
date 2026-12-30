import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:storyvocab_flutter/app/theme.dart';
import 'package:storyvocab_flutter/core/network/api_exception.dart';
import 'package:storyvocab_flutter/core/storage/study_draft_store.dart';
import 'package:storyvocab_flutter/features/auth/auth_controller.dart';
import 'package:storyvocab_flutter/features/study/study_desk_page.dart';

import 'support/batch_flow.dart';
import 'support/fakes.dart';

Future<AuthController> _authedController({String mode = 'email'}) async {
  final api = FakeAuthApi()
    ..loggedIn = true
    ..sessionMode = mode;
  final controller = buildController(api: api);
  await controller.init();
  return controller;
}

Widget _wrapDesk(
  AuthController auth, {
  FakeStudyApi? studyApi,
  FakeStoryApi? storyApi,
  MemoryStudyDraftStore? drafts,
}) {
  return MaterialApp(
    theme: AppTheme.light(),
    home: StudyDeskPage(
      auth: auth,
      studyApi: studyApi ?? FakeStudyApi(snapshot: connectedSnapshot()),
      storyApi: storyApi ?? FakeStoryApi(),
      generationApi: FakeGenerationApi(),
      drafts: drafts ?? MemoryStudyDraftStore(),
    ),
  );
}

void main() {
  testWidgets('小屏大字号下批量选词只加入需要复习的词，保留可手动补选的近期词', (tester) async {
    tester.view.physicalSize = const Size(360, 740);
    tester.view.devicePixelRatio = 1;
    tester.platformDispatcher.textScaleFactorTestValue = 1.3;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
    await runBatchFlow(tester);
  });

  testWidgets('已有 29 个词时批量选择只追加排在首位的忘记词', (tester) async {
    final auth = await _authedController(mode: 'fixture');
    await tester.pumpWidget(_wrapDesk(auth));
    await tester.pumpAndSettle();
    const words =
        'one two three four five six seven eight nine ten '
        'red blue green yellow pink orange black white brown grey '
        'book study learn story test page pen read write';
    await tester.enterText(
      find.byKey(const ValueKey('manual-word-input')),
      words,
    );
    await tester.ensureVisible(find.byKey(const ValueKey('study-add-manual')));
    await tester.tap(find.byKey(const ValueKey('study-add-manual')));
    await tester.pumpAndSettle();
    expect(find.text('已选 29 / 30'), findsOneWidget);
    final button = find.byKey(const ValueKey('study-batch-button'));
    await tester.ensureVisible(button);
    await tester.pumpAndSettle();
    await tester.tap(button);
    await tester.pumpAndSettle();
    await tester.tap(find.text('前 30 个待复习词'));
    await tester.pumpAndSettle();
    expect(find.text('已选 30 / 30'), findsOneWidget);
    expect(find.byKey(const ValueKey('selected-word-art')), findsOneWidget);
    expect(find.byKey(const ValueKey('selected-word-recall')), findsNothing);
    expect(tester.widget<TextButton>(button).onPressed, isNull);
  });

  testWidgets('已连接账号：筛选今日词、选择目标词并同步', (tester) async {
    final auth = await _authedController(mode: 'fixture');
    final studyApi = FakeStudyApi(snapshot: connectedSnapshot());
    await tester.pumpWidget(_wrapDesk(auth, studyApi: studyApi));
    await tester.pumpAndSettle();

    expect(find.text('今日词'), findsOneWidget);
    expect(find.byKey(const ValueKey('study-word-art')), findsOneWidget);
    expect(find.byKey(const ValueKey('study-word-recall')), findsOneWidget);
    // 默认「需要复习」过滤掉「认识」的词。
    expect(find.byKey(const ValueKey('study-word-quiet')), findsNothing);

    await tester.tap(find.byKey(const ValueKey('study-filter-all')));
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('study-word-quiet')), findsOneWidget);

    await tester.tap(find.byKey(const ValueKey('study-word-art')));
    await tester.pump();
    await tester.ensureVisible(find.byKey(const ValueKey('study-word-recall')));
    await tester.tap(find.byKey(const ValueKey('study-word-recall')));
    await tester.pump();

    expect(find.text('已选 2 / 30'), findsOneWidget);
    expect(find.byKey(const ValueKey('selected-word-art')), findsOneWidget);
    expect(find.text('导入短文'), findsOneWidget);

    await tester.ensureVisible(find.byKey(const ValueKey('study-sync-button')));
    await tester.tap(find.byKey(const ValueKey('study-sync-button')));
    await tester.pumpAndSettle();
    expect(studyApi.syncCount, 1);
  });

  testWidgets('同步失败保留旧词并显示错误文案', (tester) async {
    final auth = await _authedController(mode: 'fixture');
    final studyApi = FakeStudyApi(snapshot: connectedSnapshot())
      ..syncError = ApiException('墨墨服务暂不可用，请稍后重试。', isNetwork: true);
    await tester.pumpWidget(_wrapDesk(auth, studyApi: studyApi));
    await tester.pumpAndSettle();

    await tester.tap(find.byKey(const ValueKey('study-sync-button')));
    await tester.pumpAndSettle();

    expect(find.byKey(const ValueKey('study-sync-error')), findsOneWidget);
    expect(find.text('墨墨服务暂不可用，请稍后重试。'), findsOneWidget);
    expect(find.byKey(const ValueKey('study-word-art')), findsOneWidget);
  });

  testWidgets('未连接墨墨：手动选词、错误提示与进入导入页', (tester) async {
    final auth = await _authedController();
    final drafts = MemoryStudyDraftStore();
    await tester.pumpWidget(
      _wrapDesk(auth, studyApi: FakeStudyApi(), drafts: drafts),
    );
    await tester.pumpAndSettle();

    expect(find.text('未连接墨墨，可直接手动添加目标词'), findsOneWidget);
    expect(find.text('已选 0 / 30'), findsOneWidget);
    expect(find.text('选择至少 2 个目标词'), findsOneWidget);

    await tester.enterText(
      find.byKey(const ValueKey('manual-word-input')),
      'art, recall, quiet',
    );
    await tester.tap(find.byKey(const ValueKey('study-add-manual')));
    await tester.pumpAndSettle();

    expect(find.text('已选 3 / 30'), findsOneWidget);
    expect(find.byKey(const ValueKey('selected-word-art')), findsOneWidget);
    expect(find.text('导入短文'), findsOneWidget);

    await tester.enterText(
      find.byKey(const ValueKey('manual-word-input')),
      'bad1',
    );
    await tester.tap(find.byKey(const ValueKey('study-add-manual')));
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('study-word-error')), findsOneWidget);
    expect(find.text('已选 3 / 30'), findsOneWidget);

    await tester.tap(find.byKey(const ValueKey('study-import-button')));
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('import-en')), findsOneWidget);
    expect(find.text('导入短文'), findsNWidgets(2));
    expect(find.byKey(const ValueKey('import-meaning-quiet')), findsOneWidget);

    await tester.pageBack();
    await tester.pumpAndSettle();
    expect(find.text('已选 3 / 30'), findsOneWidget);
  });

  testWidgets('点击已选词可移除，清空后按钮恢复禁用的提示文案', (tester) async {
    final auth = await _authedController();
    final drafts = MemoryStudyDraftStore();
    await tester.pumpWidget(
      _wrapDesk(auth, studyApi: FakeStudyApi(), drafts: drafts),
    );
    await tester.pumpAndSettle();

    await tester.enterText(
      find.byKey(const ValueKey('manual-word-input')),
      'art recall',
    );
    await tester.tap(find.byKey(const ValueKey('study-add-manual')));
    await tester.pumpAndSettle();
    expect(find.text('已选 2 / 30'), findsOneWidget);

    await tester.tap(find.byKey(const ValueKey('selected-word-art')));
    await tester.pumpAndSettle();
    expect(find.text('已选 1 / 30'), findsOneWidget);
    expect(find.text('选择至少 2 个目标词'), findsOneWidget);

    await tester.tap(find.byKey(const ValueKey('selection-clear')));
    await tester.pumpAndSettle();
    expect(find.text('已选 0 / 30'), findsOneWidget);
  });
}
