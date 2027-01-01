import '../../core/models/vocabulary.dart';
import '../../core/network/api_client.dart';
import '../../core/network/api_exception.dart';
import '../../core/models/practice_draft.dart';
import '../practice/practice.dart';
import 'story.dart';

typedef StoryList = ({List<StorySummary> items, bool hasMore});

abstract class StoryApi {
  Future<StoryList> history(int page);
  Future<List<PracticeRound>> rounds(Story story);
  Future<List<String>> mistakes(String id, String attempt);
  Future<void> deleteStory(String id);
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

  String _path(String id) => '/generations/${Uri.encodeComponent(id)}';

  @override
  Future<List<PracticeRound>> rounds(Story story) async {
    final data = await _client.get('${_path(story.summary.id)}/practice');
    return PracticeRound.parse(story, data['items']);
  }

  @override
  Future<List<String>> mistakes(String id, String attempt) async {
    final data = await _client.get(
      '${_path(id)}/practice/${Uri.encodeComponent(attempt)}/mistakes',
    );
    final words = data['words'];
    if (words is! List ||
        words.any((word) => word is! String || word.trim().isEmpty)) {
      throw ApiException('错词记录不完整，请刷新。');
    }
    return words.cast<String>();
  }

  @override
  Future<void> deleteStory(String id) async {
    final data = await _client.post('${_path(id)}/delete', body: {});
    if (data['ok'] != true) throw ApiException('未确认删除结果，请刷新历史记录。');
  }

  @override
  Future<Story> fetchStory(String id) async {
    final data = await _client.get(_path(id));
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
