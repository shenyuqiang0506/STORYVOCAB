import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:storyvocab_flutter/core/models/practice_draft.dart';
import 'package:storyvocab_flutter/core/models/vocabulary.dart';
import 'package:storyvocab_flutter/core/network/api_exception.dart';
import 'package:storyvocab_flutter/core/storage/study_draft_store.dart';
import 'package:storyvocab_flutter/features/practice/practice.dart';
import 'package:storyvocab_flutter/features/story/story_api.dart';
import 'package:storyvocab_flutter/features/learning/learning_api.dart';
import 'package:storyvocab_flutter/features/learning/learning_scope.dart';
import 'package:storyvocab_flutter/features/story/history_page.dart';
import 'package:storyvocab_flutter/features/mobile/offline_library.dart';

import 'support/fakes.dart';
import 'support/generation_flow.dart';
import 'support/learning_flow.dart';
import 'support/practice_history_flow.dart';

void main() {
  for (final flow in {
    '错题重练、恢复、轮次对比和回填': runRoundHistory,
    '取消与确认删除、自选题继续作答': runStoryRemoval,
  }.entries) {
    testWidgets('360dp 大字 ${flow.key}', (t) async {
      t.view.physicalSize = const Size(360, 740);
      t.view.devicePixelRatio = 1;
      t.platformDispatcher.textScaleFactorTestValue = 1.3;
      addTearDown(t.view.resetPhysicalSize);
      addTearDown(t.view.resetDevicePixelRatio);
      addTearDown(t.platformDispatcher.clearTextScaleFactorTestValue);
      await flow.value(t);
    });
  }

  test('服务端按自选位置恢复原文词形，重练保留正确答案且新编号只分配一次', () async {
    final f = RoundFixture();
    final story = await f.api.fetchStory('entry');
    final row = {
      'attempt_id': 'exam-001',
      'checked_at': '2026-12-10T11:00:00Z',
      'positions': [2, 4],
      'correct_count': 1,
      'total_count': 2,
      'answer_items': [
        {'group_id': 1, 'answer': 'recall', 'correct': false},
        {'group_id': 2, 'answer': 'art', 'correct': true},
      ],
    };
    f.records.addAll([row, row]);
    final round = (await f.api.rounds(story)).single;
    expect(round.story.vocabulary.first.word, 'recalled');
    expect(round.story.practiceTarget(1).word, 'recall');
    final draft = round.score
        .retryMistakes()
        .edit(2, 'different')
        .forSubmission();
    expect(draft.answers, {'2': 'art'});
    expect(draft.attemptId, isNot('exam-001'));
    expect(draft.forSubmission().attemptId, draft.attemptId);
    expect(draft.toJson().keys, unorderedEquals(['attempt_id', 'answers']));
    expect(
      () => PracticeRound.parse(story, [
        {
          ...row,
          'positions': [4, 2],
        },
      ]),
      throwsA(isA<ApiException>()),
    );
    expect(
      () => PracticeRound.parse(story, [
        {...row, 'correct_count': 2},
      ]),
      throwsA(isA<ApiException>()),
    );
  });

  test('持久化锁定答案，逐篇清理不影响相似编号、选词和其他账号', () async {
    SharedPreferences.setMockInitialValues({});
    final prefs = await SharedPreferences.getInstance();
    final store = SharedPreferencesStudyDraftStore(prefs);
    final draft = PracticeDraft(
      answers: {'1': 'art'},
      kept: {1},
    ).forSubmission();
    for (final scope in ['a', 'b']) {
      for (final key in [
        'entry',
        'reading:entry:1,2',
        'quiz:entry:new:all',
        'reading:entry2:1',
        'entry2',
      ]) {
        await store.savePractice(scope, key, draft);
      }
    }
    await store.writeSelection('a', const [VocabularyEntry(word: 'art')]);
    final restored = SharedPreferencesStudyDraftStore(prefs);
    final saved = restored.readPractice('a', 'entry')!;
    expect(saved.kept, {1});
    expect(saved.forSubmission().attemptId, draft.attemptId);
    await restored.clearStoryDrafts('a', 'entry');
    expect(
      store.practiceKeys('a'),
      unorderedEquals(['reading:entry2:1', 'entry2']),
    );
    expect(store.practiceKeys('b'), hasLength(5));
    expect((await store.readSelection('a')).single.word, 'art');
  });

  test('拒绝没有成功回执的删除和不完整的错词列表', () async {
    final api = HttpStoryApi(
      FixtureClient(
        (path, body) async => {
          'ok': false,
          'words': [''],
        },
      ),
    );
    await expectLater(api.deleteStory('article'), throwsA(isA<ApiException>()));
    await expectLater(
      api.mistakes('article', 'attempt'),
      throwsA(isA<ApiException>()),
    );
  });

  testWidgets('删除后重取第一页，下一页首条前移仍可见', (t) async {
    var deleted = false;
    final pages = <String>[];
    final api = HttpStoryApi(
      FixtureClient((path, body) async {
        if (path == '/generations/old/delete') {
          deleted = true;
          return {'ok': true};
        }
        pages.add(path);
        return {
          'items': [
            if (!deleted) {'id': 'old', 'title': 'First'},
            {'id': 'second', 'title': 'Second'},
            if (deleted) {'id': 'third', 'title': 'Third'},
          ],
          'has_more': !deleted,
        };
      }),
    );
    await t.pumpWidget(
      MaterialApp(
        home: HistoryPage(
          api: api,
          drafts: MemoryStudyDraftStore(),
          scope: 'a',
        ),
      ),
    );
    await t.pumpAndSettle();
    await hit(t, find.byTooltip('更多操作 · First'));
    await hit(t, find.text('删除短文'));
    await hit(t, find.text('永久删除'));
    expect(find.text('First'), findsNothing);
    expect(find.text('Second'), findsOneWidget);
    expect(find.text('Third'), findsOneWidget);
    expect(pages, ['/generations?page=1', '/generations?page=1']);
  });

  testWidgets('同文不同挖空位置分开比较，旧轮次可查看漏答', (t) async {
    final f = RoundFixture();
    final story = await f.api.fetchStory('entry');
    f.records.add({
      'attempt_id': 'custom-1',
      'checked_at': '2026-12-20T10:00:00Z',
      'positions': [2, 4],
      'correct_count': 1,
      'total_count': 2,
      'answer_items': [
        {'group_id': 1, 'answer': 'recalled', 'correct': true},
        {'group_id': 2, 'answer': '', 'correct': false},
      ],
    });
    await f.api.submit(
      story,
      PracticeDraft().edit(1, 'art').edit(2, 'recall').forSubmission(),
    );
    await t.pumpWidget(f.app());
    await t.pumpAndSettle();
    await hit(t, find.text('At First Light'));
    await hit(t, find.text('练习记录'));
    expect(find.textContaining('比上轮'), findsNothing);
    expect(find.textContaining('自选挖空'), findsOneWidget);
    await hit(t, find.text('1 / 2  ·  50%'));
    expect(find.text('你的答案  未答'), findsOneWidget);
    expect(find.text('1.  recalled'), findsOneWidget);
  });

  testWidgets('删除断线保留原文及缓存，收到回执才清理一次', (t) async {
    final f = RoundFixture()..failDelete = true;
    final library = _Library();
    await f.drafts.savePractice('a', 'entry', PracticeDraft().edit(1, 'draft'));
    await t.pumpWidget(
      MaterialApp(
        home: LearningScope(
          api: LearningApi(FixtureClient(f.handle)),
          library: library,
          canWrite: false,
          child: HistoryPage(api: f.api, drafts: f.drafts, scope: 'a'),
        ),
      ),
    );
    await t.pumpAndSettle();
    Future<void> remove() async {
      await hit(t, find.byTooltip('更多操作 · At First Light'));
      await hit(t, find.text('删除短文'));
      await hit(t, find.text('永久删除'));
    }

    await remove();
    expect(find.text('At First Light'), findsOneWidget);
    expect(library.removed, isEmpty);
    expect(f.drafts.readPractice('a', 'entry'), isNotNull);
    await t.pump(const Duration(seconds: 5));
    await t.pumpAndSettle();
    f.failDelete = false;
    await remove();
    expect(library.removed, ['entry']);
    expect(f.drafts.readPractice('a', 'entry'), isNull);
  });

  testWidgets('成绩加载失败时可重试，已有作答在取消替换后保持原样', (t) async {
    final f = RoundFixture()..failList = true;
    final story = await f.api.fetchStory('entry');
    await f.api.submit(story, PracticeDraft().edit(1, 'art').forSubmission());
    await f.drafts.savePractice(
      generationScope,
      'entry',
      PracticeDraft().edit(1, 'draft'),
    );
    await t.pumpWidget(f.app());
    await t.pumpAndSettle();
    Future<void> tap(String text) => hit(t, find.text(text));
    await tap('At First Light');
    await tap('练习记录');
    expect(find.text('成绩暂时不可用'), findsOneWidget);
    expect(find.text('继续挖空练习'), findsOneWidget);
    f.failList = false;
    await tap('重试');
    await tap('1 / 2  ·  50%');
    await tap('仅重做错题');
    await tap('取消');
    expect(f.drafts.readPractice(generationScope, 'entry')!.answers, {
      '1': 'draft',
    });
    await tap('仅重做错题');
    await tap('替换并重练');
    expect(find.byType(TextField), findsOneWidget);
    expect(f.drafts.readPractice(generationScope, 'entry')!.kept, {1});
  });
}

class _Library extends OfflineLibrary {
  _Library()
    : super(readPosition: (_) async => 0, writePosition: (_, _) async {});
  final removed = <String>[];
  @override
  bool get available => true;
  @override
  Future<void> remove(String id) async {
    removed.add(id);
  }
}
