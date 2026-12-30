import 'package:flutter_test/flutter_test.dart';
import 'package:storyvocab_flutter/core/models/session.dart';
import 'package:storyvocab_flutter/core/models/vocabulary.dart';
import 'package:storyvocab_flutter/core/storage/study_draft_store.dart';
import 'package:storyvocab_flutter/features/generation/generation_api.dart';
import 'package:storyvocab_flutter/features/story/story.dart';

import 'fakes.dart';

const generationScope = 'https://momo.nifawh.xyz|reader@example.com';

Story generatedStory() => Story.fromJson({
  'id': 'story-1',
  'source': 'ai',
  'story': {
    'title': 'The Art Room',
    'paragraphs': [
      {'en': 'I recall our art room.', 'zh': '我记得我们的美术教室。'},
    ],
    'vocabulary': [
      {'word': 'art', 'meaning': '美术'},
      {'word': 'recall', 'meaning': '回想'},
    ],
  },
});

// 完成生成后才出现在首页最近记录。
class _GeneratedStories extends FakeStoryApi {
  @override
  Future<Story> fetchStory(String id) async => result = generatedStory();
}

Future<void> loadGenerationDesk(
  WidgetTester tester,
  FakeGenerationApi api, {
  GenerationInfo info = const GenerationInfo(
    mode: 'compatible',
    deepThinkingModel: 'test',
  ),
  MemoryStudyDraftStore? store,
  List<String> words = const ['art', 'recall'],
}) async {
  final auth = buildController(
    api: FakeAuthApi(
      session: Session(
        email: 'reader@example.com',
        mode: 'email',
        generation: info,
        studyGoal: const {
          'topics': ['教育', '校园'],
        },
      ),
    ),
  );
  final drafts = store ?? MemoryStudyDraftStore();
  await drafts.writeSelection(generationScope, [
    for (final word in words) VocabularyEntry(word: word),
  ]);
  await tester.pumpWidget(
    buildApp(
      controller: auth,
      generationApi: api,
      drafts: drafts,
      storyApi: _GeneratedStories(),
    ),
  );
  await tester.pumpAndSettle();
}

Future<void> runGenerationFlow(WidgetTester tester) async {
  final api = FakeGenerationApi();
  final drafts = MemoryStudyDraftStore();
  await loadGenerationDesk(tester, api, store: drafts);

  Future<void> tap(Finder target) async {
    await tester.ensureVisible(target);
    await tester.pumpAndSettle();
    await tester.tap(target);
    await tester.pumpAndSettle();
  }

  await tap(find.text('AI 生成'));
  await tap(find.text('高级'));
  await tap(find.text('考研英语阅读'));
  await tap(find.text('深度思考'));
  await tap(find.text('生成短文'));
  final first = api.starts.single;
  expect(first.words, ['art', 'recall']);
  expect(first.level, '高级');
  expect(first.style, '考研英语阅读');
  expect(first.deepThinking, isTrue);
  expect(first.topics, ['教育', '校园']);
  expect(find.text('已用 1 秒'), findsOneWidget);
  await tap(find.text('取消生成'));
  expect(api.cancellations, [first.id]);
  expect(find.text('已取消生成'), findsOneWidget);
  expect(find.text('粘贴导入'), findsOneWidget);
  api.result = const Generated('story-1');
  await tap(find.text('生成短文'));
  expect(api.starts.last.id, first.id);
  await tester.pump(const Duration(milliseconds: 1500));
  await tester.pumpAndSettle();
  expect(find.text('The Art Room'), findsOneWidget);
  expect(find.text('开始挖空练习'), findsOneWidget);
  expect(drafts.readGeneration(generationScope), isNull);
  expect((await drafts.readSelection(generationScope)).length, 2);
  await tester.pageBack();
  await tester.pumpAndSettle();
  expect(find.text('今日学习'), findsOneWidget);
  expect(find.text('The Art Room'), findsOneWidget);
}
