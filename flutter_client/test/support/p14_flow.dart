import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:storyvocab_flutter/core/models/session.dart';
import 'package:storyvocab_flutter/core/models/vocabulary.dart';
import 'package:storyvocab_flutter/core/network/api_exception.dart';
import 'package:storyvocab_flutter/core/storage/study_draft_store.dart';
import 'package:storyvocab_flutter/features/learning/learning_api.dart';
import 'package:storyvocab_flutter/features/mobile/mobile_tools.dart';

import 'exam_flow.dart';
import 'fakes.dart';
import 'generation_flow.dart';
import 'learning_flow.dart';
import 'word_exam_flow.dart';

Future<void> _back(WidgetTester t) async {
  await t.binding.handlePopRoute();
  await t.pumpAndSettle();
}

Future<void> runTraining(WidgetTester t) async {
  final fixture = WordExamFixture();
  final requests = <String>[];
  var fails = false;
  final auth = FakeAuthApi(
    session: const Session(
      mode: 'email',
      email: 'reader@example.com',
      studyGoal: {'exam': '考研英语一'},
    ),
  );
  await t.pumpWidget(
    buildApp(
      controller: buildController(api: auth),
      learning: LearningApi(
        FixtureClient((path, body) async {
          requests.add(path);
          if (path == '/cet') {
            return {
              'items': [
                {
                  ...samplePaper,
                  'kind': 'bank',
                  'title': 'City Schools',
                  'minutes': 10,
                },
                {
                  ...samplePaper,
                  '_id': 'custom',
                  'kind': 'bank',
                  'exam': 'personal',
                  'title': 'Morning Walk',
                },
              ],
            };
          }
          if (path == '/postgraduate') {
            if (fails) throw ApiException('网络暂时不可用', isNetwork: true);
            return {
              'items': [
                {
                  ...fixture.info,
                  'kind': 'cloze',
                  'minutes': 15,
                  'progress': 'active',
                },
              ],
            };
          }
          return fixture.handle(path, body);
        }),
      ),
    ),
  );
  await t.pumpAndSettle();
  Future<void> tap(String label) => hit(t, find.text(label));
  await tap('考试');
  expect(requests, contains('/postgraduate'));
  expect(requests, isNot(contains('/cet')));
  expect(find.textContaining('15 分钟'), findsOneWidget);
  fails = true;
  await tap('全部');
  expect(find.text('City Schools'), findsOneWidget);
  expect(find.text('考研专项加载失败'), findsOneWidget);
  fails = false;
  await tap('重试');
  expect(requests.where((r) => r == '/cet'), hasLength(1));
  expect(find.text('继续作答'), findsOneWidget);
  await tap('考研英语一 · 专项练习');
  await hit(t, examKey('exam-option-A'));
  await t.pump(const Duration(milliseconds: 550));
  await t.pumpAndSettle();
  expect(blankText(t, 1).data, 'recorded');
  await _back(t);
  expect(fixture.current!['responses'], {'1': 'A'});
  await tap('个人短文');
  expect(find.text('Morning Walk'), findsOneWidget);
  expect(find.text('City Schools'), findsNothing);
  await tap('公开卷');
  await tap('专项');
  expect(find.text('Morning Walk'), findsOneWidget);
  expect(find.text('City Schools'), findsNothing);
}

class FrequencyFixture extends ExamFixture {
  final queries = <Object?>[];
  int reviews = 0;
  @override
  Future<Map<String, dynamic>> handle(String path, Object? payload) async {
    if (path == '/paper-words?scope=public') {
      return {
        'items': [
          examWord,
          for (final word in ['gate', 'robin'])
            {
              ...examWord,
              'word': word,
              'forms': <String>[],
              'pending': 0,
              'wrong': 0,
            },
        ],
        'years': [2026],
        'paperCount': 1,
      };
    }
    if (path == '/reviews') {
      reviews++;
      return {
        'mastery_counts': {
          'familiar': 1,
          'mastered': 1,
          'learning': 0,
          'struggling': 0,
        },
        'mastery': [
          {'word': 'gate', 'level': 'mastered'},
          {'word': 'robin', 'level': 'familiar'},
        ],
        'flash_available': 0,
        'due': [],
      };
    }
    if (path == '/study/word-status') {
      queries.add(payload);
      return {
        'items': [
          {'spelling': 'landed', 'status': 'learned'},
          {'spelling': 'gate', 'status': 'unlearned'},
        ],
      };
    }
    return super.handle(path, payload);
  }
}

Future<void> runFrequency(WidgetTester t) async {
  final fixture = FrequencyFixture();
  await t.pumpWidget(
    buildApp(
      controller: buildController(
        api: FakeAuthApi()
          ..loggedIn = true
          ..sessionMode = 'fixture',
      ),
      learning: LearningApi(FixtureClient(fixture.handle)),
    ),
  );
  await t.pumpAndSettle();
  Future<void> tap(String label) => hit(t, find.text(label));
  await tap('考试');
  await tap('复练清单');
  expect(find.text('清单暂无可复练的词'), findsOneWidget);
  await _back(t);
  await tap('真题词频');
  await tap('生词候选');
  expect(find.text('land'), findsOneWidget);
  expect(find.text('gate'), findsNothing);
  await tap('查询墨墨状态');
  await tap('取消');
  expect(fixture.queries, isEmpty);
  await tap('查询墨墨状态');
  await tap('查询');
  expect(fixture.queries, [
    {
      'spellings': ['gate', 'land', 'landed', 'robin'],
    },
  ]);
  expect(find.text('gate'), findsOneWidget);
  expect(find.text('land'), findsNothing);
  await tap('全选本组');
  await tap('已选');
  expect(find.text('加入复练清单 · 1'), findsOneWidget);
  await tap('全部');
  await tap('未知');
  expect(find.text('robin'), findsOneWidget);
  await tap('已学');
  expect(find.text('land'), findsOneWidget);
  await tap('未学');
  expect(find.text('gate'), findsOneWidget);
  await tap('已选');
  await tap('取消本组');
  expect(find.text('没有符合条件的词'), findsOneWidget);
}

Future<void> runSessionBoundary(WidgetTester t) async {
  final drafts = MemoryStudyDraftStore();
  await drafts.writeSelection(generationScope, const [
    VocabularyEntry(word: 'gate'),
    VocabularyEntry(word: 'land'),
  ]);
  final session = FakeAuthApi()..loggedIn = true;
  final auth = buildController(api: session);
  await t.pumpWidget(
    buildApp(
      controller: auth,
      drafts: drafts,
      learning: LearningApi(FixtureClient(LearningFixture().handle)),
    ),
  );
  await t.pumpAndSettle();
  expect(find.text('已选 2 / 30'), findsOneWidget);
  await hit(t, find.text('我的'));
  await hit(t, find.text('学习报告'));
  session.fetchError = ApiException('断网', isNetwork: true);
  await auth.refreshSession();
  await t.pumpAndSettle();
  expect(find.textContaining('覆盖 3 天'), findsOneWidget);
  session.fetchError = ApiException('会话失效', status: 401);
  await auth.refreshSession();
  await t.pumpAndSettle();
  expect(find.textContaining('覆盖 3 天'), findsNothing);
  expect(find.text('登录'), findsOneWidget);
  session.fetchError = null;
  await auth.login(email: 'other@example.test', password: 'fixture-only');
  await t.pumpAndSettle();
  expect(find.text('已选 0 / 30'), findsOneWidget);
  expect(await drafts.readSelection(generationScope), hasLength(2));
  await hit(t, find.text('我的'));
  expect(find.text('other@example.test'), findsOneWidget);
  expect(find.text('reader@example.com'), findsNothing);
}

Future<void> runDeniedReminder(WidgetTester t) async {
  final messenger =
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
  var attempts = 0;
  messenger.setMockMethodCallHandler(MobileTools.channel, (call) async {
    if (call.method == 'setReminder') {
      attempts++;
      throw PlatformException(code: 'denied');
    }
    return null;
  });
  try {
    await t.pumpWidget(
      buildApp(
        controller: buildController(api: FakeAuthApi()..loggedIn = true),
      ),
    );
    await t.pumpAndSettle();
    await hit(t, find.text('我的'));
    await hit(t, find.text('学习提醒'));
    await hit(t, find.text('每天提醒我学习'));
    expect(find.text('请在系统设置中允许词境发送通知。'), findsOneWidget);
    expect(
      t.widget<SwitchListTile>(find.byType(SwitchListTile)).value,
      isFalse,
    );
    expect(attempts, 1);
    await _back(t);
    await hit(t, find.text('首页'));
    expect(find.text('已选 0 / 30'), findsOneWidget);
  } finally {
    messenger.setMockMethodCallHandler(MobileTools.channel, null);
  }
}

Future<void> runQueueBatch(WidgetTester t) async {
  final fixture = ExamFixture();
  final calls = <String>[];
  Map? flash;
  const words = [
    'land',
    'gate',
    'apple',
    'bird',
    'wave',
    'pond',
    'water',
    'field',
    'oak',
    'river',
    'spring',
  ];
  await t.pumpWidget(
    buildApp(
      controller: buildController(api: FakeAuthApi()..loggedIn = true),
      learning: LearningApi(
        FixtureClient((path, body) async {
          calls.add(path);
          if (path == '/vocabulary/flash') {
            flash = body as Map;
            return {
              'items': [
                for (final w in words.take(10))
                  {
                    'word': w,
                    'surface': w,
                    'paper': {'id': 'sample', 'revision': 3},
                    'segments': [
                      {'text': w, 'hit': true},
                    ],
                    'options': [w, 'other'],
                  },
              ],
            };
          }
          if (path == '/paper-words?scope=queue') {
            return {
              'items': [
                for (final word in words)
                  {...examWord, 'word': word, 'queued': true},
              ],
              'paperCount': 1,
              'years': [2026],
            };
          }
          return fixture.handle(path, body);
        }),
      ),
    ),
  );
  await t.pumpAndSettle();
  Future<void> tap(String label) => hit(t, find.text(label));
  await tap('考试');
  await tap('复练清单');
  await tap('全选本组');
  expect(find.text('练前 10 词'), findsOneWidget);
  await hit(t, find.byTooltip('移出清单'));
  expect(find.text('移除 11 个词？'), findsOneWidget);
  await tap('取消');
  await tap('练前 10 词');
  expect(find.text('真题复练'), findsOneWidget);
  expect(find.text('land'), findsOneWidget);
  expect(flash?['words'], words.take(10).toList());
  expect(flash?['sources'], hasLength(10));
  await _back(t);
  await tap('取消本组');
  await tap('选前 10 词');
  expect(find.text('原句复练 · 10'), findsOneWidget);
  await tap('已选');
  expect(find.textContaining('1 份试卷 · 10 词'), findsOneWidget);
  await tap('取消本组');
  expect(find.text('没有符合条件的词'), findsOneWidget);
  expect(calls.where((path) => path.startsWith('/paper-words')), [
    '/paper-words?scope=queue',
  ]);
}

Future<void> runGradedReading(WidgetTester t) async {
  await t.pumpWidget(ExamFixture().app());
  await t.pumpAndSettle();
  Future<void> tap(String label) => hit(t, find.text(label));
  await tap('考试');
  await tap('最近短文');
  expect(find.text('练习历史'), findsOneWidget);
  await t.pageBack();
  await t.pumpAndSettle();
  await tap('考研英语二');
  await tap('分级阅读选词');
  expect(
    t.widget<ChoiceChip>(find.widgetWithText(ChoiceChip, '考研英语二')).selected,
    isTrue,
  );
  await t.pageBack();
  await t.pumpAndSettle();
  expect(find.text('考试训练'), findsOneWidget);
  await tap('分级阅读选词');
  await tap('随机抽 10 词');
  await tap('完成选词 · 10 / 30');
  expect(find.text('已选 10 / 30'), findsOneWidget);
  expect(find.text('考研词表'), findsOneWidget);
  expect(find.text('考试训练'), findsNothing);
}
