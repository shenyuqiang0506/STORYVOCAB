import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:storyvocab_flutter/features/learning/learning_api.dart';
import 'package:storyvocab_flutter/features/story/story_api.dart';

import 'fakes.dart';

class LearningFixture {
  final calls = <({String path, Map body})>[];
  bool favorite = false;
  bool saved = false;
  int progress = 0;
  bool initialized = false;
  bool opened = false;
  static const passage = 'Recalled in the morning, the art seemed new.';
  static const segments = [
    {'text': 'Recalled', 'hit': true},
    {'text': ' in the morning, the art seemed new.'},
  ];
  static const article = {
    'id': 'entry',
    'source': 'import',
    'reading_position': 0,
    'story': {
      'title': 'A second look',
      'attribution': {
        'publication': 'Paper',
        'license': 'CC BY',
        'authors': ['A. Writer'],
      },
      'paragraphs': [
        {
          'en': 'It was late.',
          'sentences': [
            {'en': 'It was late.', 'zh': '天色已晚。'},
          ],
        },
        {
          'en': passage,
          'sentences': [
            {'en': passage, 'zh': '早晨再想起那幅作品，感觉焕然一新。'},
          ],
        },
      ],
      'vocabulary': [
        {
          'word': 'recall',
          'forms': ['Recalled'],
          'meaning': '回想起',
        },
        {'word': 'art', 'meaning': '艺术'},
      ],
      'analyses': [
        {
          'id': 2,
          'core': 'the art seemed new',
          'structure': '过去分词作状语',
          'phrases': 'in the morning',
          'tip': '先译时间',
        },
      ],
    },
  };
  Future<Map<String, dynamic>> handle(String path, Object? payload) async {
    final body = payload as Map? ?? {};
    calls.add((path: path, body: body));
    switch (path) {
      case '/reading?private=1':
        return {
          'items': [
            {
              'id': 'dispatch',
              'issue': {'hour': 6},
              'title': 'A second look',
              'publication': 'Paper',
              'level': '四级',
              'minutes': 2,
              'favorite': favorite,
              'progress': progress,
              if (opened) 'storyId': 'entry',
            },
            {
              'id': 'other',
              'title': 'A walk by the sea',
              'publication': 'Journal',
              'minutes': 3,
              'level': '六级',
            },
          ],
        };
      case '/reading/dispatch/favorite':
        favorite = body['favorite'] as bool;
        return {'favorite': favorite};
      case '/reading/dispatch/open':
        opened = true;
        return {'id': 'entry'};
      case '/generations/entry':
        return article;
      case '/generations/entry/reading-progress':
        final value = body['position'] as int;
        if (value > progress) progress = value;
        return {'ok': true};
      case '/dictionary?word=recall':
        return {
          'entry': {'meaning': '回想；召回'},
          'contexts': {
            'items': [
              {
                'story_title': 'Another day',
                'segments': [
                  {'text': 'I '},
                  {'text': 'recall', 'hit': true},
                  {'text': ' the river.'},
                ],
                'surface': 'recall',
                'zh': '我记得那条河。',
              },
            ],
          },
        };
      case '/generations/entry/word':
        saved = true;
        return {'favorite': true, 'sentence': 2};
      case '/vocabulary':
        return {
          'items': [
            if (saved)
              {
                'word': 'recall',
                'saved': true,
                'meaning': '回想起',
                'contexts': [
                  {
                    'title': 'A second look',
                    'en': passage,
                    'surface': 'Recalled',
                    'sentence': 2,
                    'story_id': 'entry',
                  },
                ],
              },
            {'word': 'quiet', 'saved': true, 'contexts': []},
          ],
        };
      case '/vocabulary/flash':
      case '/reviews/flash?limit=8':
        return {
          'items': [
            {
              'word': 'recall',
              'surface': 'Recalled',
              'segments': segments,
              'options': ['Reviewed', 'Recalled'],
              'story_id': 'entry',
              if (path.startsWith('/vocabulary')) 'sentence': 2,
            },
          ],
        };
      case '/reviews/flash':
        final answer = body['items'].first['answer'];
        return {
          'attempt_id': body['attempt_id'],
          'correct_count': 1,
          'total_count': 1,
          'items': [
            {
              'group_id': 1,
              'word': 'recall',
              'answer': answer,
              'correct': true,
            },
          ],
        };
      case '/stats/forget?days=30':
        return {
          'dates': ['2026-12-29', '2026-12-28', '2026-12-27'],
          'counts': {'FORGET': 1, 'VAGUE': 1},
          'missing': 0,
          'sample_count': 2,
          'difficult': [
            {'spelling': 'recall', 'days': 2, 'forget': 1, 'vague': 1},
          ],
        };
      case '/study/writes/preview':
        return {
          'action': body['action'],
          'title': '墨墨今日复习',
          'pending': body['words'],
          'state': initialized ? 'preview' : 'blocked',
          'todayEmpty': !initialized,
          if (initialized) 'id': 'job',
        };
      case '/study/writes/confirm':
      case '/study/writes/check':
        return {
          'id': 'job',
          'action': 'advance',
          'title': '墨墨今日复习',
          'pending': ['recall', 'quiet'],
          'state': 'done',
          'count': 1,
          if (path.endsWith('check')) 'observed': ['recall'],
        };
    }
    throw StateError('未配置请求 $path');
  }

  Widget app({String mode = 'token'}) {
    final client = FixtureClient(handle);
    return buildApp(
      controller: buildController(
        api: FakeAuthApi()
          ..loggedIn = true
          ..sessionMode = mode,
      ),
      storyApi: HttpStoryApi(client),
      learning: LearningApi(client),
    );
  }
}

Future<void> hit(WidgetTester tester, Finder finder) async {
  await tester.ensureVisible(finder);
  await tester.pumpAndSettle();
  await tester.tap(finder);
  await tester.pumpAndSettle();
}

Future<void> runReadingFlow(WidgetTester tester) async {
  final fixture = LearningFixture();
  await tester.pumpWidget(fixture.app());
  await tester.pumpAndSettle();
  Future<void> tap(String label) => hit(tester, find.text(label));
  await tap('阅读');
  await hit(tester, find.byTooltip('收藏文章').first);
  expect(fixture.favorite, isTrue);
  expect(fixture.opened, isFalse);
  await tap('收藏');
  expect(find.text('A walk by the sea'), findsNothing);
  await tap('A second look');
  await hit(tester, find.byKey(const ValueKey('sentence-2')));
  expect(find.text('早晨再想起那幅作品，感觉焕然一新。'), findsOneWidget);
  await tap('长难句');
  expect(find.text('过去分词作状语'), findsOneWidget);
  await tester.binding.handlePopRoute();
  await tester.pumpAndSettle();
  final sentence = find.text(LearningFixture.passage, findRichText: true).first;
  await tester.ensureVisible(sentence);
  await tester.pumpAndSettle();
  await tester.tapAt(tester.getTopLeft(sentence) + const Offset(14, 18));
  await tester.pumpAndSettle();
  expect(find.text('我记得那条河。'), findsOneWidget);
  await tap('收藏单词和原句');
  expect(fixture.calls.singleWhere((c) => c.path.endsWith('/word')).body, {
    'word': 'recall',
    'target': true,
    'sentence': 2,
    'favorite': true,
  });
  await tester.pump(const Duration(seconds: 5));
  await tester.pumpAndSettle();
  if (find.text('标为已读').evaluate().isNotEmpty) await tap('标为已读');
  expect(fixture.progress, 10000);
  await tester.pageBack();
  await tester.pumpAndSettle();
  await tap('词库');
  await hit(tester, find.byType(Checkbox).first);
  await tap('原句复练 · 1');
  await tap('Recalled');
  await tap('提交闪练');
  expect(find.text('答对 1 / 1'), findsOneWidget);
  final grade = fixture.calls
      .singleWhere((c) => c.path == '/reviews/flash')
      .body;
  expect(grade['wordbook'], true);
  expect(grade['items'], [
    {
      'word': 'recall',
      'answer': 'Recalled',
      'story_id': 'entry',
      'sentence': 2,
    },
  ]);
  await tap('返回词库');
  await tap('我的');
  await tap('学习报告');
  expect(find.textContaining('记录 2 天'), findsOneWidget);
  expect(find.textContaining('覆盖 3 天'), findsOneWidget);
}

Future<void> runMemoFlow(WidgetTester tester) async {
  final fixture = LearningFixture()..saved = true;
  await tester.pumpWidget(fixture.app());
  await tester.pumpAndSettle();
  Future<void> tap(String label) => hit(tester, find.text(label));
  await tap('词库');
  await hit(tester, find.byType(Checkbox).first);
  await hit(tester, find.byType(Checkbox).last);
  await tap('墨墨操作');
  await tap('提前复习');
  await tap('预览操作');
  expect(find.text('今日学习尚未初始化'), findsOneWidget);
  expect(find.text('确认写入'), findsNothing);
  await tester.pageBack();
  await tester.pumpAndSettle();
  expect(
    tester
        .widgetList<Checkbox>(find.byType(Checkbox))
        .every((w) => w.value == true),
    isTrue,
  );
  fixture.initialized = true;
  await tap('墨墨操作');
  await tap('提前复习');
  await tap('预览操作');
  expect(fixture.calls.where((c) => c.path.endsWith('/confirm')), isEmpty);
  await tap('确认写入');
  expect(find.text('成功 1 / 2'), findsOneWidget);
  await tap('核对结果');
  expect(find.text('当前可见 1 个词'), findsOneWidget);
  expect(find.text('成功 1 / 2'), findsOneWidget);
  expect(fixture.calls.singleWhere((c) => c.path.endsWith('/confirm')).body, {
    'id': 'job',
    'action': 'advance',
    'confirmed': true,
  });
  expect(fixture.calls.last.body, {'id': 'job'});
}
