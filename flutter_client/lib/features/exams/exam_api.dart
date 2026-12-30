import '../../core/network/api_client.dart';
import '../../core/network/api_exception.dart';
import '../../core/utils/word_utils.dart';
import '../learning/learning_models.dart';
import 'exam_models.dart';

String _path(String path, Map<String, Object?> filters) => Uri(
  path: path,
  queryParameters: {
    for (final e in filters.entries)
      if (e.value != null && e.value != '') e.key: e.value.toString(),
  },
).toString();

class ExamApi {
  ExamApi(this._client);
  final ApiClient _client;
  String _base(Paper paper) => '/papers/${Uri.encodeComponent(paper.id)}';

  Future<Listing> library(
    String scope, {
    String exam = '',
    int? year,
    String query = '',
    String kind = '',
    int page = 1,
  }) async {
    if (scope == 'training') {
      final paths = [
        if (!exam.startsWith('postgraduate')) '/cet',
        if (exam.isEmpty || exam.startsWith('postgraduate')) '/postgraduate',
      ];
      final results = await Future.wait(paths.map(_client.get));
      return (
        papers: [
          for (final result in results)
            for (final row in rows(result['items']))
              if (exam.isEmpty || row['exam'] == exam) Paper(row),
        ],
        years: <int>[],
        pages: 1,
      );
    }
    final private = scope == 'private';
    final data = await _client.get(
      _path(private ? '/private-papers' : '/papers', {
        'page': page,
        'exam': exam,
        'year': year,
        'q': query.trim(),
        if (private) 'kind': kind,
      }),
    );
    return (
      papers: rows(data['items']).map(Paper.new).toList(),
      years: List<int>.from(data['years']),
      pages: count(data['pages']),
    );
  }

  Future<Paper> fromStory(String id) async => Paper(
    await _client.post('/generations/${Uri.encodeComponent(id)}/cet', body: {}),
  );

  Future<Sheet> open(Paper paper, {bool drill = false, int? mistake}) async {
    final data = await _client.get(
      _path(_base(paper), {
        'revision': paper.revision,
        if (drill) 'drill': 1,
        'mistake': mistake,
      }),
    );
    final sheet = Sheet(data, drill: drill, mistake: mistake);
    if (sheet.paper.id != paper.id ||
        sheet.paper.revision != paper.revision ||
        sheet.paper.private != paper.private) {
      malformed();
    }
    return sheet;
  }

  Future<Attempt> start(
    Paper paper, {
    required int previous,
    int minutes = 0,
    List<int>? numbers,
  }) async {
    if (minutes < 0 || minutes > 240) throw ApiException('请输入 1–240 分钟。');
    if (numbers != null &&
        (numbers.isEmpty ||
            numbers.length > 150 ||
            numbers.toSet().length != numbers.length ||
            minutes != 0)) {
      throw ApiException('请在同一份试卷中选择要复练的错题。');
    }
    final result = await _client.post(
      '${_base(paper)}/${numbers == null ? 'attempts' : 'drills'}',
      body: {
        'revision': paper.revision,
        'previous': previous,
        'minutes': minutes,
        'numbers': ?numbers,
      },
    );
    return Attempt(result);
  }

  Future<Attempt> update(
    Sheet sheet,
    Attempt last, {
    Map<String, String>? answers,
    int? section,
    bool submit = false,
  }) async {
    final path =
        '${_base(sheet.paper)}/${sheet.drill ? 'drills' : 'attempts'}/${Uri.encodeComponent(last.id)}';
    final result = Attempt(
      await _client.post(
        path,
        body: {
          'revision': sheet.paper.revision,
          'action': answers == null
              ? 'check'
              : submit
              ? 'submit'
              : 'save',
          if (answers != null) ...{
            'version': last.version,
            'responses': answers,
            'section': section,
          },
        },
      ),
    );
    if (result.id != last.id ||
        result.run != last.run ||
        result.version < last.version ||
        (!result.finished &&
            (submit || answers != null && result.version == last.version))) {
      malformed();
    }
    sheet.validate(result);
    return result;
  }

  Future<List<Mistakes>> mistakes() async =>
      rows((await _client.get('/paper-mistakes'))['items'])
          .map(Mistakes.new)
          .toList();

  Future<Map<String, dynamic>> original(Paper paper) async {
    final data = await _client.get(
      '/private-papers/${Uri.encodeComponent(paper.id)}',
    );
    if (data['_id'] != paper.id || data['private'] != true) malformed();
    positive(data['version']);
    return data;
  }

  Future<void> savePrivate(
    Map<String, dynamic> fields, {
    required bool ready,
    Map? original,
  }) async {
    final data = await _client.post(
      '/private-papers',
      body: {
        ...fields,
        'action': original == null ? 'create' : 'save',
        'ready': ready,
        if (original != null) ...{
          'id': original['_id'],
          'version': original['version'],
        },
      },
    );
    final id = requiredText(data['id']);
    if ((original != null && id != original['_id']) || data['ready'] != ready) {
      malformed();
    }
    positive(data['version']);
    positive(data['revision']);
  }

  Future<void> deletePrivate(Map original) async {
    final result = await _client.post(
      '/private-papers',
      body: {
        'action': 'delete',
        'confirmed': true,
        'id': original['_id'],
        'version': original['version'],
      },
    );
    if (result['ok'] != true) malformed();
  }

  Future<WordList> words(
    String scope, {
    Paper? paper,
    String exam = '',
    int? year,
  }) async {
    final data = await _client.get(
      _path('/paper-words', {
        'scope': scope,
        'paper': paper?.id,
        'revision': paper?.revision,
        'exam': exam,
        'year': year,
      }),
    );
    return (
      items: rows(data['items']).map(PaperWord.new).toList(),
      years: List<int>.from(data['years']),
      papers: count(data['paperCount']),
    );
  }

  Future<void> queue(List<PaperWord> words, {bool remove = false}) async {
    if (words.isEmpty || words.length > 1000) {
      throw ApiException('每批请选择 1–1000 个词。');
    }
    final result = await _client.post(
      '/paper-words',
      body: {
        'action': remove ? 'remove' : 'add',
        'items': [
          for (final w in words)
            remove
                ? w.word
                : {
                    'word': w.word,
                    'paper_id': w.paperId,
                    'revision': w.revision,
                  },
        ],
      },
    );
    if (result['ok'] != true) malformed();
  }

  Future<Map<String, String>> statuses(List<PaperWord> words) async {
    final forms = {
      for (final item in words)
        ...[item.word, ...item.forms].map(normalizeWord),
    }.toList()..sort();
    final states = <String, String>{};
    for (int start = 0; start < forms.length; start += 1000) {
      final batch = forms.skip(start).take(1000).toList();
      final result = await _client.post(
        '/study/word-status',
        body: {'spellings': batch},
      );
      for (final item in rows(result['items'])) {
        states[requiredText(item['spelling'])] = field(item['status']);
      }
    }
    return {
      for (final item in words)
        item.word: _status(
          [item.word, ...item.forms].map((v) => states[normalizeWord(v)]),
        ),
    };
  }

  String _status(Iterable<String?> values) => values.contains('learned')
      ? '已学'
      : values.every((v) => v == 'unlearned')
      ? '未学'
      : '未知';
}
