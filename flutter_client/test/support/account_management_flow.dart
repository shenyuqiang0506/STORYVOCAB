import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:storyvocab_flutter/core/models/practice_draft.dart';
import 'package:storyvocab_flutter/core/models/vocabulary.dart';
import 'package:storyvocab_flutter/core/network/api_exception.dart';
import 'package:storyvocab_flutter/core/storage/study_draft_store.dart';

import 'fakes.dart';

Future<void> tapAccount(WidgetTester tester, String label) async {
  final target = find.text(label);
  await tester.ensureVisible(target);
  await tester.pumpAndSettle();
  await tester.tap(target);
  await tester.pumpAndSettle();
}

Future<void> fillAccount(WidgetTester tester, List<String> values) async {
  for (final (i, value) in values.indexed) {
    final field = find.byType(TextField).at(i);
    await tester.ensureVisible(field);
    // 再次编辑同一输入框时，设备测试需要像用户一样重新点击获取焦点。
    await tester.tap(field);
    await tester.pumpAndSettle();
    await tester.enterText(field, value);
    await tester.pumpAndSettle();
  }
  FocusManager.instance.primaryFocus?.unfocus();
  await tester.pumpAndSettle();
  for (final (i, value) in values.indexed) {
    expect(
      tester.widget<TextField>(find.byType(TextField).at(i)).controller?.text,
      value,
    );
  }
}

Future<void> runManagementFlow(WidgetTester tester) async {
  final api = FakeAuthApi()
    ..loggedIn = true
    ..authMode = 'oidc';
  final auth = buildController(api: api);
  final study = FakeStudyApi();
  final drafts = MemoryStudyDraftStore();
  const scope = 'https://momo.nifawh.xyz|reader@example.com';
  const other = 'https://momo.nifawh.xyz|other@example.com';
  for (final key in [scope, other]) {
    await drafts.writeSelection(key, const [VocabularyEntry(word: 'future')]);
    await drafts.writeImportDraft(key, const ImportDraft(title: 'draft'));
    await drafts.savePractice(key, 'one', PracticeDraft().edit(1, 'art'));
  }
  await tester.pumpWidget(
    buildApp(controller: auth, studyApi: study, drafts: drafts),
  );
  await tester.pumpAndSettle();
  Future<void> tap(String text) => tapAccount(tester, text);
  await tap('我的');
  await tap('邮箱登录 · 未连接墨墨');
  expect(find.text('前往网页授权'), findsOneWidget);
  expect(tester.widget<TextField>(find.byType(TextField)).obscureText, isTrue);
  await fillAccount(tester, ['short']);
  await tap('连接墨墨');
  expect(api.connections, 0);
  expect(find.text('请输入从墨墨官方获取的完整 Token。'), findsOneWidget);
  study.snapshot = connectedSnapshot();
  await fillAccount(tester, ['fixture_token1']);
  await tap('连接墨墨');
  expect(api.connections, 1);
  expect(study.syncCount, 1);
  await tap('墨墨已连接 · Token');
  await fillAccount(tester, ['fixture_token2']);
  await tap('更换 Token');
  expect(api.connections, 2);
  expect(study.syncCount, 2);
  await tap('墨墨已连接 · Token');
  await tap('解绑墨墨');
  await tap('取消');
  expect(api.disconnections, 0);
  await tap('解绑墨墨');
  study.snapshot = disconnectedSnapshot();
  await tap('确认解绑');
  expect(api.disconnections, 1);
  expect(auth.session?.email, 'reader@example.com');
  expect(find.text('邮箱登录 · 未连接墨墨'), findsOneWidget);
  await tap('账号与数据');
  await tap('修改密码');
  await fillAccount(tester, [
    'current-password',
    'new-password',
    'new-password',
  ]);
  api.accountError = ApiException(
    '当前密码不正确。',
    code: 'invalid_current_password',
    status: 401,
  );
  await tap('保存新密码');
  expect(find.text('当前密码不正确。'), findsOneWidget);
  api.accountError = null;
  await tap('保存新密码');
  expect(auth.session?.sessionTag, 'changed-1');
  await tap('清空云端学习历史');
  final confirm = find.widgetWithText(TextButton, '确认清空云端历史');
  expect(tester.widget<TextButton>(confirm).onPressed, isNull);
  await tap('取消');
  expect(api.clears, 0);
  await tap('清空云端学习历史');
  await tap('我了解清空后无法恢复');
  await tap('确认清空云端历史');
  expect(api.clears, 1);
  expect(drafts.readPractice(scope, 'one'), isNull);
  expect(drafts.readPractice(other, 'one'), isNotNull);
  expect((await drafts.readSelection(scope)).single.word, 'future');
  expect((await drafts.readImportDraft(scope))?.title, 'draft');
  await tap('仅清除本机草稿');
  await tap('确认清除草稿');
  expect(api.clears, 1);
  expect(await drafts.readSelection(scope), isEmpty);
  expect(await drafts.readImportDraft(scope), isNull);
  expect(await drafts.readImportDraft(other), isNotNull);
  await tester.pageBack();
  await tester.pumpAndSettle();
  await tap('首页');
  expect(find.text('已选 0 / 30'), findsOneWidget);
}

Future<void> runRecoveryFlow(WidgetTester tester) async {
  final api = FakeAuthApi(session: publicSession(registrationMode: 'closed'));
  final auth = buildController(api: api);
  await tester.pumpWidget(buildApp(controller: auth));
  await tester.pumpAndSettle();
  Future<void> tap(String text) => tapAccount(tester, text);
  await tap('找回旧账号');
  await fillAccount(tester, ['old_test_token']);
  await tester.tap(find.widgetWithText(ElevatedButton, '找回旧账号'));
  await tester.pumpAndSettle();
  expect(auth.isAuthenticated, isFalse);
  expect(find.text('邀请码'), findsNothing);
  await fillAccount(tester, ['upgrade@example.com', 'long-password']);
  await tap('绑定邮箱并保留历史');
  expect(api.keptHistory, isTrue);
  expect(auth.session?.email, 'upgrade@example.com');
  expect(auth.session?.mode, 'token');
  await tap('我的');
  await tap('退出登录');
  api.session = publicSession();
  await tap('确认退出');
  await tap('忘记密码');
  await fillAccount(tester, [
    'upgrade@example.com',
    'invalid-test',
    'another-password',
    'another-password',
  ]);
  api.accountError = ApiException(
    '重置口令无效。',
    code: 'invalid_reset_token',
    status: 401,
  );
  await tap('重置并登录');
  expect(find.text('重置口令无效。'), findsOneWidget);
  final proof = tester.widget<TextField>(find.byType(TextField).at(1));
  expect(proof.obscureText, isTrue);
  expect(proof.controller!.text, isEmpty);
  api.accountError = null;
  await tester.enterText(find.byType(TextField).at(1), 'once-test');
  FocusManager.instance.primaryFocus?.unfocus();
  await tester.pumpAndSettle();
  await tap('重置并登录');
  expect(auth.isAuthenticated, isTrue);
  expect(auth.session?.email, 'upgrade@example.com');
  expect(api.resets, 1);
  expect(find.text('首页'), findsOneWidget);
}
