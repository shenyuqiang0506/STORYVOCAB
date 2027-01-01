import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:storyvocab_flutter/core/models/session.dart';
import 'package:storyvocab_flutter/core/models/vocabulary.dart';
import 'package:storyvocab_flutter/core/storage/study_draft_store.dart';
import 'package:storyvocab_flutter/features/learning/learning_api.dart';
import 'package:storyvocab_flutter/features/study/data/today.dart';

import 'exam_flow.dart' show examWord;
import 'fakes.dart';
import 'generation_flow.dart';
import 'learning_flow.dart';

class ExamStudyFixture extends FakeStudyApi {
  @override
  Future<ReviewSummary> reviews() async => ReviewSummary.fromJson({
    'mastery_counts': {
      'struggling': 1,
      'learning': 1,
      'familiar': 0,
      'mastered': 1,
    },
    'due': ['recall'],
    'flash_available': 0,
    'mastery': [
      {'word': 'recall', 'level': 'struggling', 'is_due': true},
      {'word': 'campus', 'level': 'learning'},
      {'word': 'test', 'level': 'mastered'},
    ],
  });
}

Future<void> runExamStudy(WidgetTester t) async {
  final api = FakeGenerationApi();
  final reading = LearningFixture();
  final auth = buildController(
    api: FakeAuthApi(
      session: const Session(
        email: 'reader@example.com',
        mode: 'email',
        generation: GenerationInfo(mode: 'compatible'),
        studyGoal: {
          'exam': '英语六级',
          'topics': ['科技'],
        },
      ),
    ),
  );
  await t.pumpWidget(
    buildApp(
      controller: auth,
      studyApi: ExamStudyFixture(),
      generationApi: api,
      learning: LearningApi(FixtureClient(reading.handle)),
    ),
  );
  await t.pumpAndSettle();
  Future<void> tap(String text) => hit(t, find.text(text));
  await tap('阅读');
  await tap('六级阅读');
  expect(find.text('A second look'), findsNothing);
  expect(find.text('A walk by the sea'), findsOneWidget);
  await tap('首页');
  await tap('六级词表');
  expect(
    t.widget<ChoiceChip>(find.widgetWithText(ChoiceChip, '英语六级')).selected,
    isTrue,
  );
  await tap('考研英语二');
  expect(find.text('已练 3    已掌握 1'), findsOneWidget);
  await tap('选入推荐词');
  await tap('完成选词 · 2 / 30');
  await tap('AI 生成');
  expect(find.text('目标篇幅  350–420 词'), findsOneWidget);
  await tap('高级');
  await tap('生成短文');
  final first = api.starts.single;
  expect(first.words, ['recall', 'campus']);
  expect(first.style, '考研英语阅读');
  expect(first.level, '高级');
  expect(first.topics, ['科技']);
  await tap('取消生成');
  expect(api.cancellations, [first.id]);
  expect(find.text('已取消生成'), findsOneWidget);
  await tap('生成短文');
  expect(api.starts.map((r) => r.id), [first.id, first.id]);
  await t.pumpWidget(const SizedBox.shrink());
}

Future<void> runPaperReturn(WidgetTester t) async {
  final store = MemoryStudyDraftStore();
  await store.writeSelection(generationScope, const [
    VocabularyEntry(word: 'Recall', meaning: '记起'),
  ]);
  final paths = <String>[];
  final api = FakeGenerationApi();
  final auth = buildController(
    api: FakeAuthApi(
      session: const Session(
        email: 'reader@example.com',
        mode: 'email',
        generation: GenerationInfo(mode: 'unavailable'),
        studyGoal: {'exam': '考研英语一'},
      ),
    ),
  );
  await t.pumpWidget(
    buildApp(
      controller: auth,
      drafts: store,
      generationApi: api,
      learning: LearningApi(
        FixtureClient((path, _) async {
          paths.add(path);
          return {
            'items': [examWord],
            'years': [2026],
            'paperCount': 1,
          };
        }),
      ),
    ),
  );
  await t.pumpAndSettle();
  Future<void> tap(String text) => hit(t, find.text(text));
  await tap('考研词表');
  await tap('真题词频');
  expect(paths.last, '/paper-words?scope=public&exam=postgraduate1');
  await hit(t, find.byType(Checkbox));
  await hit(t, find.text('带回选词'));
  expect(find.text('已选 2 / 30'), findsOneWidget);
  expect(await store.readSelection(generationScope), const [
    VocabularyEntry(word: 'Recall', meaning: '记起'),
    VocabularyEntry(word: 'land', meaning: '落下'),
  ]);
  await tap('粘贴导入');
  expect(find.byKey(const ValueKey('import-en')), findsOneWidget);
  expect(api.starts, isEmpty);
  await t.pumpWidget(const SizedBox.shrink());
}

Future<void> runMistakeReturn(WidgetTester t) async {
  final store = MemoryStudyDraftStore();
  await t.pumpWidget(
    buildApp(
      controller: buildController(api: FakeAuthApi()..loggedIn = true),
      drafts: store,
      storyApi: FakeStoryApi()..result = generatedStory(),
    ),
  );
  await t.pumpAndSettle();
  Future<void> tap(String text) => hit(t, find.text(text));
  await tap('The Art Room');
  await tap('开始挖空练习');
  await t.enterText(find.byKey(const ValueKey('answer-1')), 'art');
  await t.pumpAndSettle();
  FocusManager.instance.primaryFocus?.unfocus();
  await t.pumpAndSettle();
  await tap('提交答案  1 / 2');
  await tap('错词带回选词');
  expect(find.text('已选 1 / 30'), findsOneWidget);
  expect(await store.readSelection(generationScope), const [
    VocabularyEntry(word: 'recall', meaning: '回想'),
  ]);
  expect(
    t
        .widget<ElevatedButton>(
          find.byKey(const ValueKey('study-import-button')),
        )
        .onPressed,
    isNull,
  );
  await t.pumpWidget(const SizedBox.shrink());
}
