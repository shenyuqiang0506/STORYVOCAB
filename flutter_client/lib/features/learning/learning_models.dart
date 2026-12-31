import '../../core/network/api_exception.dart';
import '../../core/utils/word_utils.dart';

part 'reading_models.dart';

Never malformed() => throw ApiException('返回的学习数据不完整，请重试。');

String field(Object? value) => value is String ? value.trim() : '';
String requiredText(Object? value) =>
    field(value).isEmpty ? malformed() : field(value);
int count(Object? value) => value is int && value >= 0 ? value : malformed();
List<Map> rows(Object? value) {
  if (value is! List || value.any((e) => e is! Map)) malformed();
  return value.cast<Map>();
}

List<String> strings(Object? value) => value is List
    ? value.map(requiredText).toList(growable: false)
    : malformed();

class Article {
  Article(Map data)
    : id = requiredText(data['id']),
      storyId = field(data['storyId']),
      title = requiredText(data['title']),
      publication = field(data['publication']),
      level = field(data['level']),
      difficulty = field(data['difficulty']),
      guide = field(data['guide']),
      minutes = data['minutes'] as int?,
      date = field(data['date']),
      issue = data['issue'] is Map,
      favorite = data['favorite'] == true,
      progress = count(data['progress'] ?? 0).clamp(0, 10000),
      private = data['provider'] == 'private';

  final String id, storyId, title, publication, level, difficulty, guide, date;
  final int? minutes;
  final int progress;
  final bool issue, favorite, private;
  bool get reading => storyId.isNotEmpty && progress < 10000;
  String get byline => [
    if (publication.isNotEmpty) publication,
    if (level.isNotEmpty) level,
    if (difficulty.isNotEmpty) difficulty,
    if (minutes != null) '约 $minutes 分钟',
  ].join(' · ');
}

typedef Edition = ({List<Article> articles, int? nextIssueMs});
typedef Line = ({String en, String zh});
typedef SyntaxNote = ({
  String core,
  String structure,
  String phrases,
  String tip,
});

Line parseLine(Map row) => (en: requiredText(row['en']), zh: field(row['zh']));

/// 老文章可能只有整段英文。已有句对时始终使用服务器的原句与顺序。
List<Line> paragraphLines(Map paragraph) {
  final pairs = rows(paragraph['sentences'] ?? []);
  if (pairs.isNotEmpty) return pairs.map(parseLine).toList();
  final en = requiredText(paragraph['en']);
  final parts = <String>[];
  var start = 0;
  for (final match in _end.allMatches(en)) {
    final fragment = en.substring(start, match.end).trim();
    if (fragment.isEmpty || _title.hasMatch(fragment)) continue;
    parts.add(fragment);
    start = match.end;
  }
  if (start < en.length) parts.add(en.substring(start).trim());
  return [
    for (final text in parts)
      (en: text, zh: parts.length == 1 ? field(paragraph['zh']) : ''),
  ];
}

final _end = RegExp(r'''(?<=[.?!])["’”')\]]*\s+(?=[^a-z\s])''');
final _title = RegExp(r'\b(?:Mr|Mrs|Ms|Dr|Prof|St)\.$', caseSensitive: false);

class ReadingDetail {
  ReadingDetail(Map data, Map story)
    : questions = rows(story['questions'] ?? [])
          .map(ReadingQuestion.new)
          .toList(),
      marks = parseMarks(data['reading_marks']),
      lines = rows(story['paragraphs']).map(paragraphLines).toList(),
      position = count(data['reading_position'] ?? 0).clamp(0, 10000),
      progress = count(data['reading_progress'] ?? 0).clamp(0, 10000),
      attribution = story['attribution'] as Map? ?? const {},
      guide = field(story['guide']),
      analyses = {
        for (final a in rows(story['analyses'] ?? []))
          count(a['id']): (
            core: field(a['core']),
            structure: field(a['structure']),
            phrases: field(a['phrases']),
            tip: field(a['tip']),
          ),
      },
      saved = {
        for (final row in rows(data['saved_sentences'] ?? []))
          (normalizeWord(requiredText(row['word'])), count(row['sentence'])),
      } {
    if (data['comprehension'] case final Map score) {
      comprehension = ReadingScore(score, questions.length, sentenceCount);
    } else if (data['comprehension'] != null) {
      malformed();
    }
  }

  int get sentenceCount => lines.fold(0, (total, p) => total + p.length);
  final List<ReadingQuestion> questions;
  final Map<String, Set<String>> marks;
  ReadingScore? comprehension;
  final List<List<Line>> lines;
  final int position, progress;
  final Map attribution;
  final String guide;
  final Map<int, SyntaxNote> analyses;
  final Set<(String, int)> saved;
}

class Example {
  Example(Map row)
    : title = field(row['story_title'] ?? row['title']),
      meaning = field(row['meaning']),
      zh = field(row['zh']),
      surface = field(row['surface']),
      en = row['segments'] is List
          ? rows(row['segments']).map((s) => s['text'] as String).join()
          : field(row['en']);
  final String title, meaning, zh, en, surface;
}

class WordInfo {
  WordInfo(Map row)
    : word = requiredText(row['word']),
      saved = row['saved'] == true,
      meaning = field(row['meaning']),
      phonetic = field(row['phonetic']),
      level = row['mastery'] is Map ? field(row['mastery']['level']) : '',
      due = row['mastery'] is Map && row['mastery']['is_due'] == true,
      examples = rows(row['contexts'] ?? []).map(Example.new).toList();
  final String word, meaning, phonetic, level;
  final bool saved, due;
  final List<Example> examples;
  String get mastery => switch (level) {
    'struggling' => '薄弱',
    'learning' => '学习中',
    'familiar' => '熟悉',
    'mastered' => '已掌握',
    _ => '',
  };
}

typedef Definition = ({
  String meaning,
  String phonetic,
  List<Example> examples,
});

typedef PaperSource = ({String id, int revision});

class FlashItem {
  FlashItem(Map row, {required bool wordbook, this.paper})
    : word = requiredText(row['word']),
      surface = requiredText(row['surface']),
      storyId = paper == null ? requiredText(row['story_id']) : '',
      sentence = wordbook ? count(row['sentence']) : null,
      options = strings(row['options']),
      translation = field(row['zh']),
      meaning = field(row['meaning']),
      prompt = rows(row['segments'])
          .map((s) => s['hit'] == true ? '______' : s['text'] as String)
          .join() {
    if (paper != null &&
        (row['paper']?['id'] != paper!.id ||
            row['paper']?['revision'] != paper!.revision)) {
      malformed();
    }
    if (!prompt.contains('______') ||
        sentence == 0 ||
        options.isEmpty ||
        !options.any((o) => normalizeWord(o) == normalizeWord(surface))) {
      malformed();
    }
  }
  final PaperSource? paper;
  final String word, surface, storyId, prompt, translation, meaning;
  final int? sentence;
  final List<String> options;

  Map<String, dynamic> answer(String value) => {
    'word': word,
    'answer': value,
    if (paper == null) 'story_id': storyId,
    if (paper != null) ...{
      'paper': {'id': paper!.id, 'revision': paper!.revision},
      'surface': surface,
    },
    if (sentence != null) 'sentence': sentence,
  };
}

typedef FlashScore = ({int correct, List<bool> results});
typedef DifficultWord = ({String word, int days, int forget, int vague});

class StudyReport {
  StudyReport(Map data)
    : dates = strings(data['dates']),
      samples = count(data['sample_count']),
      missing = count(data['missing']),
      counts = (data['counts'] as Map).map(
        (k, v) => MapEntry(k as String, count(v)),
      ),
      difficult = [
        for (final row in rows(data['difficult']))
          (
            word: requiredText(row['spelling']),
            days: count(row['days']),
            forget: count(row['forget']),
            vague: count(row['vague']),
          ),
      ];
  final List<String> dates;
  final int samples, missing;
  final Map<String, int> counts;
  final List<DifficultWord> difficult;
}

enum MemoAction {
  add('加入学习规划'),
  advance('提前复习'),
  notepad('写入云词本');

  const MemoAction(this.label);
  final String label;
}

typedef Notepad = ({String id, String title});
typedef NotepadPage = ({List<Notepad> items, int? next});

class WriteReceipt {
  WriteReceipt(Map data)
    : id = field(data['id']),
      action = MemoAction.values.byName(requiredText(data['action'])),
      state = requiredText(data['state']),
      title = field(data['title']),
      message = field(data['message']),
      pending = strings(data['pending'] ?? []),
      skipped = strings(data['skipped'] ?? []),
      missing = strings(data['missing'] ?? []),
      creating = data['creating'] == true,
      success = data['count'] == null ? null : count(data['count']),
      observed = data['observed'] == null ? null : strings(data['observed']),
      blocked = data['state'] == 'blocked' {
    if (!const {
          'preview',
          'blocked',
          'running',
          'unknown',
          'done',
          'checked',
          'failed',
        }.contains(state) ||
        (!blocked && id.isEmpty) ||
        (state == 'done' && (success == null || success! > pending.length))) {
      malformed();
    }
  }
  final String id, state, title, message;
  final MemoAction action;
  final List<String> pending, skipped, missing;
  final int? success;
  final List<String>? observed;
  final bool blocked, creating;
  bool get canConfirm => state == 'preview' && !blocked && pending.isNotEmpty;
  bool get unsettled => state == 'running' || state == 'unknown';
}
