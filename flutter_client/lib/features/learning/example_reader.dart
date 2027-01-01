import 'package:material_ui/material_ui.dart';

import '../../core/network/api_exception.dart';
import '../../core/storage/study_draft_store.dart';
import '../../core/utils/word_utils.dart';
import '../story/story.dart';
import '../story/story_api.dart';
import '../story/story_page.dart';
import 'learning_models.dart';
import 'learning_scope.dart';

/// Open a personal copy by ID. No new article is created for a dictionary hit.
class ExampleReader {
  const ExampleReader(this.api, this.drafts, this.scope);
  final StoryApi api;
  final StudyDraftStore drafts;
  final String scope;

  Future<({Story story, int sentence})> resolve(Example example) async {
    final story = await api.fetchStory(example.id);
    final sentence = example.locate(story.reading);
    if (sentence == 0) throw ApiException('原句已变更，请重新查词。');
    return (story: story, sentence: sentence);
  }

  Future<void> open(BuildContext context, Example example) async {
    final ref = await resolve(example);
    if (!context.mounted || ModalRoute.isCurrentOf(context) != true) return;
    await Navigator.push<void>(
      context,
      MaterialPageRoute(
        builder: (_) => StoryPage(
          story: ref.story,
          api: api,
          drafts: drafts,
          scope: scope,
          initialSentence: ref.sentence,
        ),
      ),
    );
  }

  Future<void> save(BuildContext context, Example example, String word) async {
    final learning = LearningScope.of(context);
    final sentence = example.sentence > 0
        ? example.sentence
        : (await resolve(example)).sentence;
    if (!context.mounted || ModalRoute.isCurrentOf(context) != true) return;
    await learning.api.bookmark(
      example.id,
      normalizeWord(word),
      sentence,
      target: true,
    );
  }
}
