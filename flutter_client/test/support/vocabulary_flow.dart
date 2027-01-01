import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:storyvocab_flutter/core/network/api_exception.dart';
import 'package:storyvocab_flutter/features/story/story_page.dart';
import 'package:storyvocab_flutter/features/learning/learning_api.dart';
import 'package:storyvocab_flutter/features/story/story_api.dart';
import 'package:storyvocab_flutter/features/study/data/today.dart';

import 'fakes.dart';
import 'learning_flow.dart';

class _Recent extends FakeStudyApi {
  @override
  Future<List<DifficultWord>> difficult() async => const [
    DifficultWord('recall', '2026-12-30', true),
    DifficultWord('unlisted', '2026-12-29', false),
  ];
}

class VocabularyFixture extends LearningFixture {
  static const mastery = {
    'level': 'struggling',
    'correct_count': 1,
    'wrong_count': 3,
    'is_due': true,
    'due': '2026-12-30',
  };
  static const example = {
    'story_id': 'entry',
    'sentence': 2,
    'surface': 'Recalled',
    'source': 'reading',
    'en': LearningFixture.passage,
    'title': 'A second look',
    'publication': 'Paper',
    'meaning': '想起',
  };
  bool failRecords = false, failBook = false, empty = false;
  final extra = <String>[];
  final requests = <({String path, Map body})>[];
  Iterable<Map> bodies(String path) =>
      requests.where((r) => r.path == path).map((r) => r.body);

  @override
  Widget app({String mode = 'token'}) {
    final client = FixtureClient(handle);
    return buildApp(
      controller: buildController(
        api: FakeAuthApi()
          ..loggedIn = true
          ..sessionMode = mode,
      ),
      studyApi: _Recent(),
      storyApi: HttpStoryApi(client),
      learning: LearningApi(client),
    );
  }

  @override
  Future<Map<String, dynamic>> handle(String path, Object? payload) async {
    final body = payload as Map? ?? {};
    requests.add((path: path, body: body));
    switch (path) {
      case '/vocabulary':
        if (failBook) throw ApiException('词库暂时不可用');
        return {
          'items': empty
              ? []
              : [
                  for (final word in extra)
                    {'word': word, 'saved': true, 'contexts': []},
                  {
                    'word': 'recall',
                    'headword': 'recall',
                    'meaning': '回想；召回',
                    'saved': saved,
                    'mastery': mastery,
                    'sources': ['reading'],
                    'contexts': [
                      {...example, 'pinned': saved},
                    ],
                  },
                  {
                    'word': 'art',
                    'saved': true,
                    'mastery': {
                      'level': 'familiar',
                      'correct_count': 4,
                      'wrong_count': 0,
                      'is_due': false,
                    },
                    'sources': ['ai'],
                    'contexts': [
                      {
                        ...example,
                        'surface': 'art',
                        'meaning': '艺术',
                        'source': 'ai',
                        'pinned': true,
                      },
                    ],
                  },
                  {'word': 'quiet', 'saved': true, 'contexts': []},
                ],
        };
      case '/dictionary?word=recalled':
      case '/dictionary?word=recall':
        return {
          'entry': {
            'word': 'recall',
            'meaning': '回想；召回',
            'phonetic': 'rɪˈkɔːl',
          },
          'maimemo': true,
          'mastery': mastery,
          'contexts': {
            'items': [
              for (final id in ['entry', 'second'])
                {
                  'story_id': id,
                  'story_title': id == 'entry'
                      ? 'A second look'
                      : 'A different day',
                  'headword': 'recall',
                  'segments': LearningFixture.segments,
                  'surface': 'Recalled',
                  'meaning': id == 'entry' ? '想起' : '回忆',
                  'zh': '回想那幅作品。',
                },
            ],
          },
        };
      case '/dictionary?word=unlisted':
        return {
          'entry': null,
          'contexts': {'items': []},
          'maimemo': true,
        };
      case '/generations/second/word':
        return {'favorite': true, 'sentence': 2};
      case '/generations/second':
        return {
          ...LearningFixture.article,
          'id': 'second',
          'story': {
            ...LearningFixture.article['story'] as Map,
            'title': 'A different day',
          },
        };
      case '/study/records':
        if (failRecords) throw ApiException('记录查询失败');
        return {
          'source': 'fixture',
          'records': [
            {
              'spelling': 'recall',
              'study_count': 4,
              'add_date': '2026-12-20',
              'last_response': 'VAGUE',
              'last_study_date': '2026-12-29',
            },
          ],
          'feedback': [
            {
              'spelling': 'recall',
              'study_date': '2026-12-28',
              'first_response': 'FORGET',
            },
          ],
        };
      case '/vocabulary/remove':
        saved = false;
        return {'favorite': false};
      case '/vocabulary/flash':
        return {
          'items': [
            for (final word in body['words'])
              {
                'story_id': 'entry',
                'sentence': 2,
                'word': word,
                'surface': word == 'recall' ? 'Recalled' : 'art',
                'options': ['Recalled', 'art'],
                'segments': [
                  {'text': word, 'hit': true},
                  {'text': ' in context.'},
                ],
              },
          ],
        };
      case '/reviews/flash':
        final items = (body['items'] as List).cast<Map>();
        bool correct(Map item) =>
            item['answer'] == (item['word'] == 'recall' ? 'Recalled' : 'art');
        return {
          'attempt_id': body['attempt_id'],
          'correct_count': items.where(correct).length,
          'total_count': items.length,
          'items': [
            for (final (i, item) in items.indexed)
              {
                'group_id': i + 1,
                'word': item['word'],
                'correct': correct(item),
                'answer': item['answer'],
              },
          ],
        };
      default:
        return super.handle(path, payload);
    }
  }
}

Future<void> openBook(
  WidgetTester tester,
  VocabularyFixture fixture, {
  String mode = 'token',
}) async {
  await tester.pumpWidget(fixture.app(mode: mode));
  await tester.pumpAndSettle();
  await hit(tester, find.text('词库'));
}

Future<void> closeVocabularySheet(WidgetTester tester) async {
  await tester.binding.handlePopRoute();
  await tester.pumpAndSettle();
}

Future<void> runDictionaryFlow(WidgetTester tester) async {
  final fixture = VocabularyFixture();
  Future<void> tap(String label) => hit(tester, find.text(label));
  await openBook(tester, fixture);
  await hit(tester, find.byTooltip('筛选词库'));
  await hit(tester, find.widgetWithText(ChoiceChip, '经常遗忘'));
  await tap('外刊');
  await tap('四级');
  await tap('应用筛选');
  expect(find.text('今日待复练'), findsOneWidget);
  expect(find.text('art'), findsNothing);
  await tester.enterText(find.byType(TextField), 'Recalled');
  await tester.pumpAndSettle();
  await tap('查词 recalled');
  expect(find.text('词典原形  recall'), findsOneWidget);
  expect(find.text('2 篇 · 2 条原句'), findsOneWidget);
  expect(fixture.bodies('/study/records'), isEmpty);
  await tap('查看墨墨学习记录');
  expect(fixture.bodies('/study/records').single, {
    'spellings': ['recalled', 'recall'],
  });
  expect(find.text('模拟墨墨学习记录'), findsOneWidget);
  await tap('近 30 天首次反馈');
  expect(find.text('recall · 忘记'), findsOneWidget);
  await tap('A different day');
  final reader = tester.widget<StoryPage>(find.byType(StoryPage));
  expect(reader.story.summary.id, 'second');
  expect(reader.initialSentence, 2);
  await tester.pageBack();
  await tester.pumpAndSettle();
  await closeVocabularySheet(tester);
  expect(
    tester.widget<TextField>(find.byType(TextField)).controller!.text,
    'Recalled',
  );
  expect(find.text('经常遗忘 · 外刊 · 四级'), findsOneWidget);
  expect(find.text('recall'), findsOneWidget);
}

Future<void> runVocabularyFlow(WidgetTester tester) async {
  final fixture = VocabularyFixture();
  Future<void> tap(String label) => hit(tester, find.text(label));
  await openBook(tester, fixture);
  await hit(tester, find.byTooltip('收藏 recall 和原句'));
  expect(fixture.bodies('/generations/entry/word').single, {
    'word': 'recall',
    'sentence': 2,
    'target': true,
    'favorite': true,
  });
  await tap('已收藏');
  await tap('选入前 2 词');
  await tap('原句复练 · 2');
  await tap('art');
  await tap('下一题');
  await tap('art');
  await tap('提交闪练');
  expect(find.text('答对 1 / 2'), findsOneWidget);
  await tap('只练错词');
  await tap('Recalled');
  await tap('提交闪练');
  expect(find.text('答对 1 / 1'), findsOneWidget);
  final rounds = fixture.bodies('/reviews/flash');
  expect(rounds.length, 2);
  expect(rounds.first['attempt_id'], isNot(rounds.last['attempt_id']));
  expect(rounds.last['wordbook'], true);
  expect(rounds.last['items'], [
    {
      'word': 'recall',
      'answer': 'Recalled',
      'story_id': 'entry',
      'sentence': 2,
    },
  ]);
  await tap('返回词库');
  await hit(tester, find.byTooltip('取消收藏 recall'));
  await tap('移除收藏');
  expect(fixture.bodies('/vocabulary/remove').single, {'word': 'recall'});
  expect(find.text('recall'), findsNothing);
  await tap('近期难词');
  expect(find.textContaining('2026-12-30 忘记'), findsOneWidget);
  await tap('unlisted');
  expect(find.text('暂无释义和例句'), findsOneWidget);
}
