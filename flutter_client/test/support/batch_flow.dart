import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:storyvocab_flutter/core/models/vocabulary.dart';
import 'package:storyvocab_flutter/core/storage/study_draft_store.dart';
import 'package:storyvocab_flutter/features/study/data/study_models.dart';

import 'fakes.dart';

Future<void> runBatchFlow(WidgetTester tester) async {
  const scope = 'https://momo.nifawh.xyz|reader@example.com';
  final api = FakeAuthApi()
    ..loggedIn = true
    ..sessionMode = 'fixture';
  final study = FakeStudyApi(
    snapshot: StudySnapshot(
      studyDate: '2026-12-29',
      status: 'ready',
      syncedAt: DateTime(2026, 12, 29, 8, 9),
      recentWords: const ['ART'],
      items: connectedSnapshot().items,
    ),
  );
  final drafts = MemoryStudyDraftStore(
    selections: {
      scope: const [VocabularyEntry(word: 'story', meaning: '故事')],
    },
  );
  await tester.pumpWidget(
    buildApp(
      controller: buildController(api: api),
      studyApi: study,
      drafts: drafts,
    ),
  );
  await tester.pumpAndSettle();

  Future<void> tap(Finder item) async {
    await tester.ensureVisible(item);
    await tester.pumpAndSettle();
    await tester.tap(item);
    await tester.pumpAndSettle();
  }

  expect(find.text('上次同步 08:09'), findsOneWidget);
  await tap(find.byKey(const ValueKey('study-filter-all')));
  expect(find.textContaining('近期已选用'), findsOneWidget);
  await tap(find.text('批量选词'));
  await tap(find.text('跳过近 7 天已选用的词'));
  await tap(find.text('前 15 个待复习词'));
  expect(find.text('已选 2 / 30'), findsOneWidget);
  expect(drafts.selections[scope]?.map((v) => v.word), ['story', 'recall']);
  expect(drafts.selections[scope]?.first.meaning, '故事');
  await tap(find.byKey(const ValueKey('study-word-art')));
  expect(drafts.selections[scope]?.map((v) => v.word), [
    'story',
    'recall',
    'art',
  ]);
  expect(find.text('已选 3 / 30'), findsOneWidget);
  await tester.pump(const Duration(seconds: 3));
  await tester.pumpAndSettle();
}
