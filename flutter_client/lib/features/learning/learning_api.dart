import '../../core/network/api_client.dart';
import '../../core/network/api_exception.dart';
import '../../core/utils/word_utils.dart';
import '../exams/exam_api.dart';
import 'learning_models.dart';
import 'word_status.dart';

part 'reading_api.dart';

class LearningApi {
  LearningApi(this._client);
  final ApiClient _client;
  late final exams = ExamApi(_client);
  String _id(String id) => Uri.encodeComponent(requiredText(id));

  Future<Edition> reading() async {
    final data = await _client.get('/reading?private=1');
    return (
      articles: rows(data['items']).map(Article.new).toList(),
      nextIssueMs: data['next_issue_ms'] as int?,
    );
  }

  Future<String> open(Article article) async {
    if (article.storyId.isNotEmpty) return article.storyId;
    if (article.private) throw ApiException('找不到这篇导入文章，请刷新后重试。');
    final data = await _client.post(
      '/reading/${_id(article.id)}/open',
      body: {},
    );
    return requiredText(data['id']);
  }

  Future<void> favorite(String id, bool value) async {
    final data = await _client.post(
      '/reading/${_id(id)}/favorite',
      body: {'favorite': value},
    );
    if (data['favorite'] != value) malformed();
  }

  Future<void> savePosition(String id, int position) async {
    final data = await _client.post(
      '/generations/${_id(id)}/reading-progress',
      body: {'position': position.clamp(0, 10000)},
    );
    if (data['ok'] != true) malformed();
  }

  Future<List<Line>> translate(String id, int index) async {
    final data = await _client.post(
      '/generations/${_id(id)}/paragraphs/$index/translate',
      body: {},
    );
    final lines = rows(data['sentences']).map(parseLine).toList();
    if (lines.isEmpty || lines.any((line) => line.zh.isEmpty)) malformed();
    return lines;
  }

  Future<void> bookmark(
    String id,
    String word,
    int sentence, {
    required bool target,
  }) async {
    final data = await _client.post(
      '/generations/${_id(id)}/word',
      body: {
        'word': word,
        'sentence': sentence,
        'favorite': true,
        'target': target,
      },
    );
    if (data['favorite'] != true || data['sentence'] != sentence) malformed();
  }

  Future<void> remove(String word) async {
    final data = await _client.post('/vocabulary/remove', body: {'word': word});
    if (data['favorite'] != false) malformed();
  }

  Future<List<WordInfo>> vocabulary() async {
    final data = await _client.get('/vocabulary');
    return rows(data['items']).map(WordInfo.new).toList();
  }

  Future<Definition> dictionary(String word) async {
    final key = normalizeWord(word);
    if (!isSelectableWord(key)) throw ApiException('请输入一个不超过 60 个字符的英文单词。');
    return Definition(
      await _client.get('/dictionary?word=${Uri.encodeQueryComponent(key)}'),
    );
  }

  Future<MemoStudyHistory> studyRecords(String word, String headword) async {
    final keys = {
      word,
      headword,
    }.map(normalizeWord).where(isSelectableWord).toSet();
    if (keys.isEmpty) malformed();
    final data = await _client.post(
      '/study/records',
      body: {'spellings': keys.toList()},
    );
    return MemoStudyHistory(data, keys);
  }

  Future<void> feedback(String id, FeedbackKind kind, String note) async {
    final text = note.trim();
    if (kind == FeedbackKind.other && text.isEmpty) {
      throw ApiException('请填写问题描述。');
    }
    if (text.length > 500) throw ApiException('问题描述最多 500 个字符。');
    final data = await _client.post(
      '/generations/${_id(id)}/feedback',
      body: {'category': kind.name, 'note': text},
    );
    if (data['ok'] != true) throw ApiException('未收到确认，请重试。');
  }

  Future<StudyReport> report() async =>
      StudyReport(await _client.get('/stats/forget?days=30'));

  Future<List<FlashItem>> flash(List<String>? words) async {
    if (words != null && (words.isEmpty || words.length > 10)) {
      throw ApiException('每轮请选择 1–10 个词。');
    }
    final data = words == null
        ? await _client.get('/reviews/flash?limit=8')
        : await _client.post('/vocabulary/flash', body: {'words': words});
    final items = rows(data['items'])
        .map((e) => FlashItem(e, wordbook: words != null))
        .toList();
    if (items.length > 10 || (words != null && items.length != words.length)) {
      malformed();
    }
    if (words != null) {
      for (final (i, item) in items.indexed) {
        if (normalizeWord(item.word) != normalizeWord(words[i])) malformed();
      }
    }
    return items;
  }

  Future<List<FlashItem>> paperFlash(
    List<String> words,
    List<PaperSource> sources,
  ) async {
    if (words.isEmpty || words.length > 10 || words.length != sources.length) {
      throw ApiException('每轮请选择 1–10 个词。');
    }
    final data = await _client.post(
      '/vocabulary/flash',
      body: {
        'paper': true,
        'words': words,
        'sources': [
          for (final ref in sources) {'id': ref.id, 'revision': ref.revision},
        ],
      },
    );
    final cards = rows(data['items']);
    if (cards.length != words.length) malformed();
    return [
      for (final (i, row) in cards.indexed)
        if (row['word'] == words[i])
          FlashItem(row, wordbook: false, paper: sources[i])
        else
          malformed(),
    ];
  }

  Future<FlashScore> grade(
    List<FlashItem> cards,
    List<String> answers,
    String attempt,
  ) async {
    final data = await _client.post(
      '/reviews/flash',
      body: {
        'attempt_id': attempt,
        if (cards.first.sentence != null) 'wordbook': true,
        if (cards.first.paper != null) 'paper': true,
        'items': [
          for (final (i, card) in cards.indexed) card.answer(answers[i]),
        ],
      },
    );
    final responses = rows(data['items']);
    if (data['attempt_id'] != attempt ||
        data['total_count'] != cards.length ||
        responses.length != cards.length) {
      malformed();
    }
    final results = <bool>[];
    for (final (i, row) in responses.indexed) {
      if (row['group_id'] != i + 1 ||
          normalizeWord(field(row['word'])) != normalizeWord(cards[i].word) ||
          row['correct'] is! bool) {
        malformed();
      }
      results.add(row['correct'] as bool);
    }
    final correct = count(data['correct_count']);
    if (results.where((r) => r).length != correct) malformed();
    return (correct: correct, results: results);
  }

  Future<NotepadPage> books(int offset) async {
    final data = await _client.get('/study/writes/notepads?offset=$offset');
    final next = data['next'] as int?;
    if (next != null && next <= offset) malformed();
    return (
      items: [
        for (final item in rows(data['items']))
          (id: requiredText(item['id']), title: requiredText(item['title'])),
      ],
      next: next,
    );
  }

  Future<WriteReceipt> preview(
    MemoAction action,
    List<String> words, {
    String? bookId,
    String? title,
  }) async {
    final receipt = WriteReceipt(
      await _client.post(
        '/study/writes/preview',
        body: {
          'action': action.name,
          'words': words,
          if (action == MemoAction.notepad && bookId != null) 'book_id': bookId,
          if (action == MemoAction.notepad && bookId == null)
            'title': title?.trim(),
        },
      ),
    );
    // 存在未决操作时，服务端可能优先返回另一批词的回执。只允许核对。
    if (!receipt.unsettled && receipt.action != action) malformed();
    if (receipt.canConfirm) {
      if (action == MemoAction.notepad &&
          receipt.creating != (bookId == null)) {
        malformed();
      }
      final expected = words.map(normalizeWord).toSet();
      final planned = [
        ...receipt.pending,
        ...receipt.skipped,
        ...receipt.missing,
      ].map(normalizeWord).toList();
      if (planned.length != expected.length ||
          !planned.toSet().containsAll(expected)) {
        malformed();
      }
    }
    return receipt;
  }

  Future<WriteReceipt> confirm(WriteReceipt receipt) async {
    if (!receipt.canConfirm) throw ApiException('请重新预览墨墨操作。');
    return _result(
      await _client.post(
        '/study/writes/confirm',
        body: {
          'id': receipt.id,
          'action': receipt.action.name,
          'confirmed': true,
        },
      ),
      receipt,
    );
  }

  Future<WriteReceipt> check(WriteReceipt receipt) async => _result(
    await _client.post('/study/writes/check', body: {'id': receipt.id}),
    receipt,
  );

  WriteReceipt _result(Map data, WriteReceipt prior) {
    final result = WriteReceipt(data);
    if (result.id != prior.id || result.action != prior.action) malformed();
    return result;
  }
}
