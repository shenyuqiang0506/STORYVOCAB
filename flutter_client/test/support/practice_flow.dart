import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import 'fakes.dart';

/// 与开发计划的 P3 试用步骤一致。设备测试只使用内存账号和本地回执。
Future<void> runPracticeFlow(WidgetTester tester) async {
  final api = FakeStoryApi();
  final auth = buildController(api: FakeAuthApi()..loggedIn = true);
  await tester.pumpWidget(buildApp(controller: auth, storyApi: api));
  await tester.pumpAndSettle();

  Finder key(String name) => find.byKey(ValueKey(name));
  Future<void> tap(Finder target) async {
    await tester.ensureVisible(target);
    await tester.pumpAndSettle();
    await tester.tap(target);
    await tester.pumpAndSettle();
  }

  Future<void> type(String name, String value) async {
    await tester.ensureVisible(key(name));
    await tester.enterText(key(name), value);
    await tester.pumpAndSettle();
  }

  await type('manual-word-input', 'art, recall');
  await tap(key('study-add-manual'));
  await tap(key('study-import-button'));
  await type('import-title', 'The Saturday Sketch');
  await type('import-en', 'I recall the art we saw. I recall it well.');
  await type('import-zh', '我还记得我们看过的艺术作品。');
  await tap(key('import-submit'));
  expect(find.text('The Saturday Sketch'), findsOneWidget);
  expect(find.text('我还记得我们看过的艺术作品。'), findsNothing);
  await tap(find.text('显示译文'));
  expect(find.text('我还记得我们看过的艺术作品。'), findsOneWidget);
  await tap(find.text('隐藏译文'));
  await tap(find.text('开始挖空练习'));
  expect(find.byType(TextField), findsNWidgets(2));
  expect(
    tester.widget<TextField>(find.byType(TextField).first).key,
    const ValueKey('answer-2'),
  );
  await type('answer-2', 'recall');
  expect(find.textContaining('2 · recall', findRichText: true), findsWidgets);
  await tester.testTextInput.receiveAction(TextInputAction.next);
  await tester.pumpAndSettle();
  expect(tester.widget<TextField>(key('answer-1')).focusNode!.hasFocus, isTrue);
  await type('answer-1', 'art');
  await tap(find.text('提交答案  2 / 2'));
  expect(find.text('100%'), findsOneWidget);
  expect(find.text('2 / 2'), findsOneWidget);
  expect(api.submissions.single.answers, {'1': 'art', '2': 'recall'});
  await tap(find.text('再练一次'));
  expect(tester.widget<TextField>(key('answer-2')).controller!.text, isEmpty);
  await type('answer-1', 'art');
  await tap(find.text('提交答案  1 / 2'));
  expect(find.text('1 / 2'), findsOneWidget);
  expect(find.text('50%'), findsOneWidget);
  expect(find.text('你的答案  未答'), findsOneWidget);
  expect(
    api.submissions.last.attemptId,
    isNot(api.submissions.first.attemptId),
  );
  await tap(find.text('返回阅读'));
  expect(find.text('开始挖空练习'), findsOneWidget);
  await tester.pageBack();
  await tester.pumpAndSettle();
  expect(find.text('已选 2 / 30'), findsOneWidget);
  expect(find.text('The Saturday Sketch'), findsOneWidget);
  await tap(find.byTooltip('练习历史'));
  await tap(find.text('The Saturday Sketch'));
  expect(find.text('开始挖空练习'), findsOneWidget);
  expect(api.importCount, 1);
}
