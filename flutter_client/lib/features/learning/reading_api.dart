part of 'learning_api.dart';

extension ReadingOperations on LearningApi {
  Future<Map<String, String>> readingStatuses(Set<String> words) =>
      _client.spellingStatuses(words);

  Future<Set<String>> repeatedReadingWords() async {
    final data = await _client.get('/reviews');
    return {
      for (final entry in rows(data['mastery']))
        if (count(entry['wrong_count']) >= 2)
          normalizeWord(requiredText(entry['key'])),
    };
  }

  Future<ReadingRecords> history({
    required String query,
    required String date,
    required String level,
    required String difficulty,
    required bool mistakes,
    required int page,
  }) async {
    final data = await _client.post(
      '/reading/history',
      body: {
        'q': query.trim(),
        'date': date,
        'level': level,
        'difficulty': difficulty,
        'mistakes': mistakes,
        'page': page,
      },
    );
    if (data['has_more'] is! bool) malformed();
    return (
      items: rows(data['items']).map(ReadingRecord.new).toList(),
      more: data['has_more'] as bool,
    );
  }

  Future<ReadingScore> gradeReading(
    String id,
    ReadingDetail detail,
    List<String> answers, {
    ReadingScore? retry,
  }) async {
    final expected = retry == null
        ? answers
        : [for (final a in retry.items) a.selected];
    if (retry != null) {
      final wrong = retry.wrong;
      if (wrong.isEmpty || wrong.length != answers.length) malformed();
      for (final (i, index) in wrong.indexed) {
        expected[index] = answers[i];
      }
    }
    if (expected.length != detail.questions.length ||
        answers.isEmpty ||
        !answers.every(choices.contains)) {
      malformed();
    }
    final data = await _client.post(
      '/generations/${_id(id)}/comprehension',
      body: {'answers': answers, if (retry != null) 'retry': retry.checkedAt},
    );
    final result = ReadingScore(
      data,
      detail.questions.length,
      detail.sentenceCount,
    );
    for (final (i, item) in result.items.indexed) {
      if (item.selected != expected[i]) malformed();
    }
    return result;
  }

  Future<Set<(String, int)>> saveReadingWords(
    String id,
    Set<String> words,
    int sentenceCount,
  ) async {
    if (words.isEmpty || words.length > 1000) malformed();
    final data = await _client.post(
      '/generations/${_id(id)}/words',
      body: {'words': words.toList()},
    );
    final remaining = {...words};
    final saved = <(String, int)>{};
    for (final row in rows(data['origins'])) {
      final word = normalizeWord(requiredText(row['word']));
      final sentence = count(row['sentence']);
      if (row['story_id'] != id ||
          !remaining.remove(word) ||
          sentence < 1 ||
          sentence > sentenceCount) {
        malformed();
      }
      saved.add((word, sentence));
    }
    if (remaining.isNotEmpty) malformed();
    return saved;
  }
}
