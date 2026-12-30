import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:storyvocab_flutter/core/models/practice_draft.dart';
import 'package:storyvocab_flutter/core/models/vocabulary.dart';
import 'package:storyvocab_flutter/core/network/api_exception.dart';
import 'package:storyvocab_flutter/core/storage/credential_store.dart';
import 'package:storyvocab_flutter/core/storage/study_draft_store.dart';
import 'package:storyvocab_flutter/features/story/story.dart';
import 'package:storyvocab_flutter/features/story/story_api.dart';

import 'fakes.dart';

class PagedStoryApi extends FakeStoryApi {
  final pages = <int>[];
  final opened = <String>[];
  ApiException? listError;
  Completer<void>? delayOpen;

  @override
  Future<StoryList> history(int page) async {
    pages.add(page);
    if (listError case final error?) throw error;
    // A newer insertion between requests can repeat the last row on page two.
    return (
      hasMore: page == 1,
      items: [
        for (int i = page == 1 ? 1 : 20; i <= (page == 1 ? 20 : 24); i++)
          StorySummary(
            id: 's$i',
            title: 'Chapter $i',
            source: i.isEven ? 'ai' : 'import',
            createdAt: DateTime(2026, 12, i),
          ),
      ],
    );
  }

  @override
  Future<Story> fetchStory(String id) async {
    opened.add(id);
    await delayOpen?.future;
    return Story.fromJson({
      'id': id,
      'source': 'ai',
      'story': {
        'title': 'Chapter ${id.substring(1)}',
        'paragraphs': [
          {'en': 'I recall our art room.'},
        ],
        'vocabulary': [
          {'word': 'art'},
          {'word': 'recall'},
        ],
      },
    });
  }
}

Future<void> runAccountFlow(WidgetTester tester) async {
  final api = FakeAuthApi()..loggedIn = true;
  final history = PagedStoryApi();
  final credentials = MemoryCredentialStore(
    cookie: 'sv_session=test',
    tag: 'test',
  );
  final auth = buildController(api: api, credentials: credentials);
  final drafts = MemoryStudyDraftStore();
  const scope = 'https://momo.nifawh.xyz|reader@example.com';
  await drafts.writeSelection(scope, const [
    VocabularyEntry(word: 'art'),
    VocabularyEntry(word: 'recall'),
  ]);
  await drafts.savePractice(scope, 's23', PracticeDraft().edit(1, 'art'));
  await tester.pumpWidget(
    buildApp(controller: auth, storyApi: history, drafts: drafts),
  );
  await tester.pumpAndSettle();

  Future<void> tap(String label) async {
    final target = find.text(label);
    await tester.ensureVisible(target);
    await tester.pumpAndSettle();
    await tester.tap(target);
    await tester.pumpAndSettle();
  }

  expect(history.pages, [1]); // 首页最近练习
  history.pages.clear();
  await tap('我的');
  expect(find.text('reader@example.com'), findsOneWidget);
  expect(find.text('邮箱登录 · 未连接墨墨'), findsOneWidget);
  expect(find.text('服务器地址'), findsNothing);
  final version = tester.widget<Text>(
    find.byKey(const ValueKey('app-version')),
  );
  expect(version.data, matches(RegExp(r'^\d+\.\d+\.\d+.*\(\d+\)$')));
  await tap('练习历史');
  expect(history.pages, [1]);
  await tester.scrollUntilVisible(
    find.text('加载更多'),
    480,
    scrollable: find.byType(Scrollable).first,
  );
  await tester.pumpAndSettle();
  await tap('加载更多');
  expect(history.pages, [1, 2]);
  await tester.scrollUntilVisible(find.text('Chapter 23'), 240);
  await tester.pumpAndSettle();
  expect(find.textContaining('作答中'), findsOneWidget);
  expect(find.text('Chapter 20'), findsOneWidget);
  final before = tester.getTopLeft(find.text('Chapter 23')).dy;
  await tap('Chapter 23');
  expect(history.opened, ['s23']);
  expect(find.text('继续挖空练习'), findsOneWidget);
  await tester.pageBack();
  await tester.pumpAndSettle();
  expect(tester.getTopLeft(find.text('Chapter 23')).dy, closeTo(before, 1));
  expect(history.pages, [1, 2]);
  await tester.pageBack();
  await tester.pumpAndSettle();
  await tap('退出登录');
  await tap('取消');
  expect(api.logoutCount, 0);
  await tap('退出登录');
  await tap('确认退出');
  expect(api.logoutCount, 1);
  expect(credentials.cookie, isNull);
  expect(credentials.tag, isNull);
  expect(find.text('登录'), findsOneWidget);
  expect(drafts.readPractice(scope, 's23'), isNotNull);
  expect((await drafts.readSelection(scope)).length, 2);
}
