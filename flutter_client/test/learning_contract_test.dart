import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:storyvocab_flutter/core/network/api_exception.dart';
import 'package:storyvocab_flutter/core/storage/study_draft_store.dart';
import 'package:storyvocab_flutter/features/learning/learning_api.dart';
import 'package:storyvocab_flutter/features/learning/learning_models.dart';
import 'package:storyvocab_flutter/features/learning/learning_scope.dart';
import 'package:storyvocab_flutter/features/story/story.dart';
import 'package:storyvocab_flutter/features/story/story_page.dart';

import 'support/fakes.dart';
import 'support/learning_flow.dart';

void main() {
  test('云词本按服务端偏移量翻页，新建与追加互斥', () async {
    final previews = <Map>[];
    final api = LearningApi(
      FixtureClient((path, payload) async {
        if (path == '/study/writes/notepads?offset=0') {
          return {'items': [], 'next': 10};
        }
        if (path == '/study/writes/notepads?offset=10') {
          return {
            'items': [
              {'id': 'a', 'title': '笔记'},
            ],
            'next': null,
          };
        }
        final body = payload as Map;
        previews.add(body);
        return {
          'state': 'preview',
          'action': 'notepad',
          'creating': body.containsKey('title'),
          'id': 'n',
          'pending': ['art'],
          'skipped': ['recall'],
          'title': '笔记',
        };
      }),
    );
    final first = await api.books(0);
    expect(first.items, isEmpty);
    final second = await api.books(first.next!);
    expect(second.items.single.id, 'a');
    final create = await api.preview(MemoAction.notepad, [
      'art',
      'recall',
    ], title: ' 笔记 ');
    final append = await api.preview(
      MemoAction.notepad,
      ['art', 'recall'],
      title: '忽略',
      bookId: 'a',
    );
    expect(create.creating, isTrue);
    expect(append.creating, isFalse);
    expect(previews.first['title'], '笔记');
    expect(previews.first.containsKey('book_id'), isFalse);
    expect(previews.last.containsKey('title'), isFalse);
    expect(previews.last['book_id'], 'a');
  });

  test('预览优先返回上次未决操作，禁止确认新写入', () async {
    final requests = <String>[];
    final api = LearningApi(
      FixtureClient((path, body) async {
        requests.add(path);
        return {
          'state': 'unknown',
          'id': 'prior',
          'action': 'advance',
          'pending': ['prior'],
        };
      }),
    );
    final receipt = await api.preview(MemoAction.add, ['art']);
    expect(receipt.unsettled, isTrue);
    expect(receipt.canConfirm, isFalse);
    await expectLater(api.confirm(receipt), throwsA(isA<ApiException>()));
    expect(requests, ['/study/writes/preview']);
  });

  test('预览词汇不一致或确认回执编号错误时拒绝显示成功', () async {
    final api = LearningApi(
      FixtureClient((path, body) async {
        return {
          'state': path.endsWith('preview') ? 'preview' : 'done',
          'id': 'next',
          'action': 'add',
          'pending': ['page'],
          'count': 0,
        };
      }),
    );
    await expectLater(
      api.preview(MemoAction.add, ['art']),
      throwsA(isA<ApiException>()),
    );
    final receipt = WriteReceipt({
      'id': 'first',
      'state': 'preview',
      'action': 'add',
      'pending': ['page'],
    });
    await expectLater(api.confirm(receipt), throwsA(isA<ApiException>()));
  });

  test('零成功数和空的核对结果不丢失', () {
    final receipt = WriteReceipt({
      'id': 'advance',
      'action': 'advance',
      'state': 'done',
      'count': 0,
      'observed': [],
      'pending': ['story'],
      'skipped': ['word'],
      'missing': ['memento'],
    });
    expect(receipt.success, 0);
    expect(receipt.observed, isEmpty);
    expect(receipt.canConfirm, isFalse);
  });

  test('服务端判分优先，过期成绩不能混入当前闪练', () async {
    final card = FlashItem({
      'word': 'recall',
      'surface': 'Recalled',
      'options': ['Recalled', 'Recall'],
      'segments': LearningFixture.segments,
      'story_id': 'a',
      'sentence': 2,
    }, wordbook: true);
    final api = LearningApi(
      FixtureClient(
        (path, body) async => {
          'attempt_id': 'round-id',
          'items': [
            {'group_id': 1, 'word': 'recall', 'correct': false},
          ],
          'correct_count': 0,
          'total_count': 1,
        },
      ),
    );
    final score = await api.grade([card], ['Recalled'], 'round-id');
    expect(score.correct, 0);
    await expectLater(
      api.grade([card], ['Recalled'], 'new-attempt'),
      throwsA(isA<ApiException>()),
    );
  });

  testWidgets('非首段补译先确认，取消不消耗，返回句对可单独显隐', (tester) async {
    final paths = <String>[];
    final api = LearningApi(
      FixtureClient((path, body) async {
        paths.add(path);
        return {
          'sentences': [
            {'en': 'Keep reading.', 'zh': '继续阅读。'},
          ],
        };
      }),
    );
    final story = Story.fromJson({
      'id': 'article',
      'source': 'import',
      'story': {
        'title': 'An article',
        'paragraphs': [
          {'en': 'Good morning.', 'zh': '早上好。'},
          {'en': 'Keep reading.'},
        ],
      },
    });
    await tester.pumpWidget(
      LearningScope(
        api: api,
        canWrite: false,
        canTranslate: true,
        child: MaterialApp(
          home: StoryPage(
            story: story,
            api: FakeStoryApi(),
            drafts: MemoryStudyDraftStore(),
            scope: 'me',
          ),
        ),
      ),
    );
    Future<void> tap(String text) => hit(tester, find.text(text));
    await tap('显示译文');
    await tap('补译本段');
    await tap('取消');
    expect(paths, isEmpty);
    await tap('补译本段');
    await tap('确认补译');
    expect(paths, ['/generations/article/paragraphs/1/translate']);
    expect(find.text('继续阅读。'), findsOneWidget);
    await tap('隐藏译文');
    expect(find.text('继续阅读。'), findsNothing);
    await hit(tester, find.byKey(const ValueKey('sentence-2')));
    expect(find.text('继续阅读。'), findsOneWidget);
  });

  testWidgets('已读位置在布局后恢复，手动滚动后上报真实比例', (tester) async {
    final positions = <int>[];
    final api = LearningApi(
      FixtureClient((path, body) async {
        positions.add((body as Map)['position'] as int);
        return {'ok': true};
      }),
    );
    final story = Story.fromJson({
      'id': 'entry',
      'source': 'import',
      'reading_position': 4000,
      'story': {
        'title': 'Long read',
        'attribution': {'publication': 'Paper'},
        'paragraphs': [
          for (var i = 0; i < 25; i++)
            {'en': 'An example sentence for a longer read. ' * 2},
        ],
      },
    });
    await tester.pumpWidget(
      LearningScope(
        api: api,
        canWrite: false,
        child: MaterialApp(
          home: StoryPage(
            story: story,
            api: FakeStoryApi(),
            drafts: MemoryStudyDraftStore(),
            scope: 'me',
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    final scroll = find.byType(SingleChildScrollView);
    final controller = tester.widget<SingleChildScrollView>(scroll).controller!;
    expect(
      controller.offset,
      closeTo(controller.position.maxScrollExtent * .4, 1),
    );
    expect(positions, isEmpty);
    await tester.drag(scroll, const Offset(0, -180));
    await tester.pumpAndSettle();
    expect(positions.last, greaterThan(4000));
    expect(positions.last, lessThanOrEqualTo(10000));
  });

  testWidgets('不可补译时仍能查看已有译文，不发起额外请求', (tester) async {
    final api = LearningApi(
      FixtureClient((_, _) async => throw StateError('不应发出请求')),
    );
    final story = Story.fromJson({
      'id': 'example',
      'source': 'ai',
      'story': {
        'title': 'Example',
        'paragraphs': [
          {'en': 'First line.', 'zh': '第一句。'},
          {'en': 'Second line.'},
        ],
      },
    });
    await tester.pumpWidget(
      LearningScope(
        api: api,
        canWrite: false,
        child: MaterialApp(
          home: StoryPage(
            story: story,
            api: FakeStoryApi(),
            drafts: MemoryStudyDraftStore(),
            scope: 'me',
          ),
        ),
      ),
    );
    await hit(tester, find.text('显示译文'));
    expect(find.text('第一句。'), findsOneWidget);
    expect(find.text('补译本段'), findsNothing);
    expect(find.text('墨墨操作'), findsNothing);
  });
}
