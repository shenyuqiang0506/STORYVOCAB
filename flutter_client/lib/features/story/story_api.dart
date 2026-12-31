import '../../core/models/vocabulary.dart';
import '../../core/network/api_client.dart';
import '../../core/network/api_exception.dart';
import '../../core/models/practice_draft.dart';
import '../practice/practice.dart';
import 'story.dart';

typedef StoryList = ({List<StorySummary> items, bool hasMore});

abstract class StoryApi {
  Future<StoryList> history(int page);
  Future<Story> fetchStory(String id);
  Future<PracticeResult> submit(Story story, PracticeDraft draft);

  Future<Story> importStory({
    required String title,
    required List<String> enParagraphs,
    required List<String> zhParagraphs,
    required List<VocabularyEntry> vocabulary,
  });
}

class HttpStoryApi implements StoryApi {
  HttpStoryApi(this._client);

  final ApiClient _client;

  @override
  Future<Story> importStory({
    required String title,
    required List<String> enParagraphs,
    required List<String> zhParagraphs,
    required List<VocabularyEntry> vocabulary,
  }) async {
    final data = await _client.post(
      '/stories/import',
      body: {
        'title': title,
        'en_paragraphs': enParagraphs,
        'zh_paragraphs': zhParagraphs,
        'vocabulary': vocabulary.map((entry) => entry.toJson()).toList(),
      },
    );
    return Story.fromJson(data);
  }

  @override
  Future<StoryList> history(int page) async {
    final data = await _client.get('/generations?page=$page');
    final rows = data['items'];
    if (rows is! List ||
        rows.any((item) => item is! Map) ||
        (data['page'] != null && data['page'] != page)) {
      throw ApiException('历史记录格式有误。');
    }
    return (
      items: [for (final row in rows) StorySummary.fromJson(row as Map)],
      hasMore: data['has_more'] == true,
    );
  }

  @override
  Future<Story> fetchStory(String id) async {
    final data = await _client.get('/generations/${Uri.encodeComponent(id)}');
    final story = Story.fromJson(data);
    if (story.summary.id != id) throw ApiException('文章编号不匹配。');
    return story;
  }

  @override
  Future<PracticeResult> submit(Story story, PracticeDraft draft) async {
    final id = Uri.encodeComponent(story.summary.id);
    final data = await _client.post(
      '/generations/$id/practice',
      body: {
        ...draft.toJson(),
        if (story.positions != null) 'positions': story.positions,
      },
    );
    return PracticeResult.fromJson(
      data,
      attemptId: draft.attemptId!,
      total: story.vocabulary.length,
    );
  }
}
