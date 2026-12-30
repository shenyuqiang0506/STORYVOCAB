import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:package_info_plus/package_info_plus.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:storyvocab_flutter/core/models/generation_request.dart';
import 'package:storyvocab_flutter/core/models/practice_draft.dart';
import 'package:storyvocab_flutter/core/models/session.dart';
import 'package:storyvocab_flutter/core/models/vocabulary.dart';
import 'package:storyvocab_flutter/core/network/api_exception.dart';
import 'package:storyvocab_flutter/core/storage/study_draft_store.dart';
import 'package:storyvocab_flutter/features/story/history_page.dart';

import 'support/account_flow.dart';
import 'support/fakes.dart';

void main() {
  setUp(() {
    PackageInfo.setMockInitialValues(
      appName: '词境',
      packageName: 'test',
      version: '1.2.3',
      buildNumber: '42',
      buildSignature: '',
    );
  });
  void smallScreen(WidgetTester tester) {
    tester.view.physicalSize = const Size(360, 740);
    tester.view.devicePixelRatio = 1;
    tester.platformDispatcher.textScaleFactorTestValue = 1.3;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
  }

  Future<void> tap(WidgetTester tester, String label) async {
    await tester.ensureVisible(find.text(label));
    await tester.tap(find.text(label));
    await tester.pumpAndSettle();
  }

  testWidgets('360dp 与 1.3 倍字号显示版本、翻到第二页、阅读返回与退出', (tester) async {
    smallScreen(tester);
    await runAccountFlow(tester);
  });

  testWidgets('我的显示公告、实际连接模式和长邮箱，返回键保留学习台输入', (tester) async {
    smallScreen(tester);
    const email = 'very-long-address-at-school-for-students@example.com';
    final api = FakeAuthApi(
      session: const Session(
        email: email,
        mode: 'oidc',
        announcement: '本周六凌晨维护。',
      ),
    );
    final auth = buildController(api: api);
    await tester.pumpWidget(
      buildApp(
        controller: auth,
        studyApi: FakeStudyApi(snapshot: connectedSnapshot()),
      ),
    );
    await tester.pumpAndSettle();
    final input = find.byKey(const ValueKey('manual-word-input'));
    await tester.ensureVisible(input);
    await tester.enterText(
      input,
      'characteristicallycharacteristicallycharacteristically',
    );
    await tester.testTextInput.receiveAction(TextInputAction.done);
    await tester.pumpAndSettle();
    expect(find.text('已选 1 / 30'), findsOneWidget);
    await tester.enterText(input, 'future');
    await tap(tester, '我的');
    expect(find.text(email), findsOneWidget);
    expect(find.text('墨墨已连接 · 授权登录'), findsOneWidget);
    expect(find.text('本周六凌晨维护。'), findsOneWidget);
    expect(find.text('1.2.3 (42)'), findsOneWidget);
    await tester.binding.handlePopRoute();
    await tester.pumpAndSettle();
    expect(find.text('已选 1 / 30'), findsOneWidget);
    expect(tester.widget<TextField>(input).controller?.text, 'future');
  });

  testWidgets('横屏弹出键盘可添加长词，不遮挡输入区', (tester) async {
    smallScreen(tester);
    tester.view.physicalSize = const Size(740, 360);
    addTearDown(tester.view.resetViewInsets);
    final auth = buildController(api: FakeAuthApi()..loggedIn = true);
    await tester.pumpWidget(buildApp(controller: auth));
    await tester.pumpAndSettle();
    final input = find.byKey(const ValueKey('manual-word-input'));
    await tester.ensureVisible(input);
    await tester.enterText(
      input,
      'characteristicallycharacteristicallycharacteristically',
    );
    tester.view.viewInsets = const FakeViewPadding(bottom: 245);
    await tester.pumpAndSettle();
    await tester.ensureVisible(input);
    await tester.pumpAndSettle();
    expect(find.text('我的'), findsNothing);
    await tester.tap(find.text('添加'));
    tester.view.resetViewInsets();
    await tester.pumpAndSettle();
    expect(find.text('已选 1 / 30'), findsOneWidget);
  });

  testWidgets('重新登录另一账号不继承选词，原账号登录后恢复', (tester) async {
    final api = FakeAuthApi()..loggedIn = true;
    final auth = buildController(api: api);
    final drafts = MemoryStudyDraftStore();
    await tester.pumpWidget(buildApp(controller: auth, drafts: drafts));
    await tester.pumpAndSettle();
    await tester.enterText(
      find.byKey(const ValueKey('manual-word-input')),
      'art, recall',
    );
    await tap(tester, '添加');
    expect(find.text('已选 2 / 30'), findsOneWidget);
    for (final email in ['other@example.com', 'reader@example.com']) {
      await tap(tester, '我的');
      await tap(tester, '退出登录');
      await tap(tester, '确认退出');
      await auth.login(email: email, password: 'test-password');
      await tester.pumpAndSettle();
      expect(
        find.text(email.startsWith('other') ? '已选 0 / 30' : '已选 2 / 30'),
        findsOneWidget,
      );
    }
  });

  testWidgets('切回前台复核会话，过期后不能返回受保护的历史或作答', (tester) async {
    final api = FakeAuthApi()..loggedIn = true;
    final auth = buildController(api: api);
    await tester.pumpWidget(buildApp(controller: auth));
    await tester.pumpAndSettle();
    await tester.tap(find.byTooltip('练习历史'));
    await tester.pumpAndSettle();
    expect(find.text('暂无练习记录'), findsOneWidget);
    api.loggedIn = false;
    for (final state in [
      AppLifecycleState.inactive,
      AppLifecycleState.hidden,
      AppLifecycleState.paused,
      AppLifecycleState.hidden,
      AppLifecycleState.inactive,
      AppLifecycleState.resumed,
    ]) {
      tester.binding.handleAppLifecycleStateChanged(state);
    }
    await tester.pumpAndSettle();
    expect(find.text('登录状态已失效，请重新登录。'), findsOneWidget);
    expect(find.text('登录'), findsOneWidget);
    expect(find.byType(HistoryPage), findsNothing);
  });

  testWidgets('勾选清除只影响当前账号，网络异常仍可退出', (tester) async {
    final api = FakeAuthApi()
      ..loggedIn = true
      ..logoutError = ApiException('无法连接', isNetwork: true);
    final drafts = MemoryStudyDraftStore();
    const a = 'https://momo.nifawh.xyz|reader@example.com';
    const b = 'https://momo.nifawh.xyz|other@example.com';
    for (final scope in [a, b]) {
      await drafts.savePractice(scope, 'x', PracticeDraft().edit(1, 'art'));
    }
    await tester.pumpWidget(
      buildApp(
        controller: buildController(api: api),
        drafts: drafts,
      ),
    );
    await tester.pumpAndSettle();
    await tap(tester, '我的');
    await tap(tester, '退出登录');
    await tap(tester, '清除本机草稿');
    await tap(tester, '确认退出');
    expect(find.text('本机已退出，未能确认服务器退出状态。'), findsOneWidget);
    expect(drafts.readPractice(a, 'x'), isNull);
    expect(drafts.readPractice(b, 'x'), isNotNull);
    expect(find.text('登录'), findsOneWidget);
  });

  test('本机清理和云端清空按账号删除不同草稿，保留其他账号和版本迁移标记', () async {
    SharedPreferences.setMockInitialValues({
      'storyvocab.fixed_origin_v1': true,
    });
    final prefs = await SharedPreferences.getInstance();
    final store = SharedPreferencesStudyDraftStore(prefs);
    for (final scope in ['a', 'b', 'cloud']) {
      await store.writeSelection(scope, const [VocabularyEntry(word: 'art')]);
      await store.writeImportDraft(scope, const ImportDraft(english: 'Art.'));
      await store.saveGeneration(
        scope,
        GenerationRequest(words: ['art', 'recall']),
      );
      for (final id in ['x', 'y']) {
        await store.savePractice(scope, id, PracticeDraft().edit(1, 'art'));
      }
    }
    await store.clearAccountDrafts('a');
    await store.clearHistoryDrafts('cloud');
    await prefs.reload();
    expect(await store.readSelection('cloud'), hasLength(1));
    expect(await store.readImportDraft('cloud'), isNotNull);
    expect(store.readGeneration('cloud'), isNull);
    expect(store.readPractice('cloud', 'x'), isNull);
    expect(store.readPractice('cloud', 'y'), isNull);
    expect(await store.readSelection('a'), isEmpty);
    expect(await store.readImportDraft('a'), isNull);
    expect(store.readGeneration('a'), isNull);
    expect(store.readPractice('a', 'x'), isNull);
    expect(store.readPractice('a', 'y'), isNull);
    expect(await store.readSelection('b'), hasLength(1));
    expect(await store.readImportDraft('b'), isNotNull);
    expect(store.readGeneration('b'), isNotNull);
    expect(store.readPractice('b', 'x'), isNotNull);
    expect(store.readPractice('b', 'y'), isNotNull);
    expect(prefs.getBool('storyvocab.fixed_origin_v1'), isTrue);
  });

  testWidgets('下拉刷新失败仍保留旧列表，重试请求第一页，快速连点只打开一次', (tester) async {
    final api = PagedStoryApi();
    await tester.pumpWidget(
      MaterialApp(
        home: HistoryPage(
          api: api,
          drafts: MemoryStudyDraftStore(),
          scope: 'a',
        ),
      ),
    );
    await tester.pumpAndSettle();
    api.listError = ApiException('刷新失败');
    await tester.drag(find.byType(CustomScrollView), const Offset(0, 480));
    await tester.pumpAndSettle();
    expect(find.text('刷新失败'), findsOneWidget);
    expect(find.text('Chapter 1'), findsOneWidget);
    api.listError = null;
    await tap(tester, '重试');
    expect(api.pages, [1, 1, 1]);
    await tester.ensureVisible(find.text('Chapter 1'));
    await tester.pumpAndSettle();
    api.delayOpen = Completer<void>();
    await tester.tap(find.text('Chapter 1'));
    await tester.tap(find.text('Chapter 1'));
    api.delayOpen!.complete();
    await tester.pumpAndSettle();
    expect(api.opened, ['s1']);
  });

  testWidgets('续页失败后重试同一页并去掉跨页重叠项', (tester) async {
    final api = PagedStoryApi();
    await tester.pumpWidget(
      MaterialApp(
        home: HistoryPage(
          api: api,
          drafts: MemoryStudyDraftStore(),
          scope: 'a',
        ),
      ),
    );
    await tester.pumpAndSettle();
    await tester.scrollUntilVisible(find.text('加载更多'), 450);
    await tester.pumpAndSettle();
    api.listError = ApiException('请求过于频繁，请稍后重试。', status: 429);
    await tap(tester, '加载更多');
    expect(find.text('请求过于频繁，请稍后重试。'), findsOneWidget);
    api.listError = null;
    await tap(tester, '重试');
    expect(api.pages, [1, 2, 2]);
    expect(find.text('Chapter 20'), findsOneWidget);
    expect(find.text('加载更多'), findsNothing);
  });
}
