import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:storyvocab_flutter/core/storage/study_draft_store.dart';

import 'fakes.dart';
import 'learning_flow.dart' show hit;

Future<void> runMobileFlow(WidgetTester tester) async {
  final story = FakeStoryApi();
  final drafts = MemoryStudyDraftStore();
  final auth = buildController(api: FakeAuthApi()..loggedIn = true);
  await tester.pumpWidget(
    buildApp(controller: auth, storyApi: story, drafts: drafts),
  );
  await tester.pumpAndSettle();
  await hit(tester, find.byTooltip('拍照或粘贴导入'));
  expect(find.text('校对短文'), findsOneWidget);
  final input = find.byKey(const ValueKey('import-en'));
  await tester.ensureVisible(input);
  await tester.enterText(input, 'Birds fly home.');
  await tester.pumpAndSettle();
  await hit(tester, find.byKey(const ValueKey('choose-targets')));
  await hit(tester, find.byKey(const ValueKey('target-birds')));
  await hit(tester, find.byKey(const ValueKey('target-fly')));
  await hit(tester, find.text('确定  2 / 30'));
  expect(story.importCount, 0);
  await hit(tester, find.byKey(const ValueKey('import-submit')));
  expect(story.importCount, 1);
  expect(story.lastVocabulary!.map((e) => e.word), ['birds', 'fly']);
  expect(story.lastEn, ['Birds fly home.']);
  await hit(tester, find.byTooltip('发音与听写'));
  await hit(tester, find.text('听写'));
  expect(find.text('Birds fly home.'), findsNothing);
  await tester.enterText(find.byType(TextField), 'birds fly home');
  await tester.pumpAndSettle();
  await hit(tester, find.text('核对'));
  expect(find.text('听写正确'), findsOneWidget);
  await hit(tester, find.text('目标词'));
  expect(find.text('听写正确'), findsNothing);
  await hit(tester, find.byTooltip('下一条'));
  await hit(tester, find.text('核对'));
  expect(find.text('fly'), findsOneWidget);
  expect(find.text('对照原文再听一次'), findsOneWidget);
}
