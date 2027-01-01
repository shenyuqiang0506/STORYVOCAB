part of 'learning_models.dart';

const wordSources = {'reading': '外刊', 'import': '我的导入', 'ai': '生成短文'};

class Example {
  Example(Map row)
    : id = field(row['story_id']),
      sentence = count(row['sentence'] ?? 0),
      pinned = row['pinned'] == true,
      headword = field(row['headword']),
      title = field(row['story_title'] ?? row['title']),
      publication = field(row['publication']),
      source = field(row['source']),
      meaning = field(row['meaning']),
      zh = field(row['zh']),
      surface = field(row['surface']),
      hits = {
        if (row['segments'] is List)
          for (final s in rows(row['segments']))
            if (s['hit'] == true) normalizeWord(requiredText(s['text'])),
        if (field(row['surface']).isNotEmpty)
          normalizeWord(field(row['surface'])),
      },
      en = row['segments'] is List
          ? rows(row['segments']).map((s) => s['text'] as String).join().trim()
          : field(row['en']);
  Example._combined(Example origin, Example other)
    : id = origin.id,
      sentence = origin.sentence,
      pinned = origin.pinned,
      headword = origin.headword.isEmpty ? other.headword : origin.headword,
      title = origin.title.isEmpty ? other.title : origin.title,
      publication = origin.publication,
      source = origin.source,
      en = origin.en,
      zh = origin.zh.isEmpty ? other.zh : origin.zh,
      meaning = origin.meaning.isEmpty ? other.meaning : origin.meaning,
      surface = origin.surface.isEmpty ? other.surface : origin.surface,
      hits = {...origin.hits, ...other.hits};
  final String id,
      headword,
      title,
      publication,
      source,
      meaning,
      zh,
      en,
      surface;
  final Set<String> hits;
  final bool pinned;
  final int sentence;
  String get caption => [
    if (publication.isNotEmpty) publication,
    if (title.isNotEmpty) title,
    if (sentence > 0) '第 $sentence 句',
  ].join(' · ');

  // Dictionary contexts can be a single sentence inside a bilingual line.
  int locate(ReadingDetail detail) {
    final lines = detail.lines.expand((p) => p).toList();
    String clean(String text) =>
        normalizeWord(text).replaceAll(RegExp(r'\s+'), ' ');
    final needle = clean(en);
    if (needle.isEmpty) return 0;
    if (sentence > 0 &&
        sentence <= lines.length &&
        clean(lines[sentence - 1].en) == needle) {
      return sentence;
    }
    final exact = lines.indexWhere((line) => clean(line.en) == needle);
    if (exact >= 0) return exact + 1;
    return lines.indexWhere(
          (line) =>
              paragraphLines({'en': line.en})
                  .any((part) => clean(part.en) == needle),
        ) +
        1;
  }
}

List<Example> mergeExamples(List<Example> local, List<Example> remote) {
  final result = [...local.where((e) => e.en.isNotEmpty)];
  for (final e in remote) {
    if (e.en.isEmpty) continue;
    final index = result.indexWhere(
      (old) =>
          old.id == e.id &&
          old.en == e.en &&
          (old.sentence == e.sentence || e.sentence == 0 || old.sentence == 0),
    );
    if (index < 0) {
      result.add(e);
    } else {
      result[index] = Example._combined(result[index], e);
    }
  }
  return result;
}

class Mastery {
  Mastery(Map row)
    : level = field(row['level']),
      due = row['is_due'] == true,
      next = field(row['due']),
      correct = count(row['correct_count'] ?? 0),
      wrong = count(row['wrong_count'] ?? 0);
  final String level, next;
  final int correct, wrong;
  final bool due;
  int get total => correct + wrong;
  String get schedule => due
      ? '今日待复练'
      : next.isEmpty
      ? ''
      : '下次复练 $next';
}

class WordInfo {
  WordInfo(Map row)
    : word = normalizeWord(requiredText(row['word'])),
      headword = normalizeWord(
        field(row['headword']).isEmpty
            ? requiredText(row['word'])
            : field(row['headword']),
      ),
      saved = row['saved'] == true,
      meaning = field(row['meaning']),
      phonetic = field(row['phonetic']),
      mastery = row['mastery'] is Map ? Mastery(row['mastery']) : null,
      examples = rows(row['contexts'] ?? []).map(Example.new).toList(),
      sources = strings(row['sources'] ?? []).toSet() {
    sources.addAll(
      examples.map((e) => e.source).where(wordSources.containsKey),
    );
  }
  final String word, headword, meaning, phonetic;
  final Mastery? mastery;
  final bool saved;
  final List<Example> examples;
  final Set<String> sources;
  bool get due => mastery?.due == true;
  bool get canPractice =>
      examples.any((e) => e.sentence > 0 && e.id.isNotEmpty && e.en.isNotEmpty);
  String get gloss =>
      examples.where((e) => e.meaning.isNotEmpty).firstOrNull?.meaning ??
      meaning;
  bool matches(String query) =>
      query.isEmpty ||
      word.contains(query) ||
      headword.contains(query) ||
      normalizeWord(meaning).contains(query) ||
      examples.any(
        (e) => [
          e.title,
          e.publication,
          e.surface,
          e.meaning,
        ].any((s) => normalizeWord(s).contains(query)),
      );
}

class Definition {
  Definition(Map data)
    : headword = field(data['entry']?['word']),
      meaning = field(data['entry']?['meaning']),
      phonetic = field(data['entry']?['phonetic']),
      mastery = data['mastery'] is Map ? Mastery(data['mastery']) : null,
      maimemo = data['maimemo'] == true,
      examples = rows(data['contexts']?['items'] ?? [])
          .map(Example.new)
          .toList();
  final String headword, meaning, phonetic;
  final Mastery? mastery;
  final bool maimemo;
  final List<Example> examples;
}

class MemoStudyRecord {
  MemoStudyRecord(Map row)
    : word = normalizeWord(requiredText(row['spelling'])),
      times = count(row['study_count']),
      added = requiredText(row['add_date']),
      first = field(row['first_study_date']),
      last = field(row['last_study_date']),
      next = field(row['next_study_date']),
      response = field(row['last_response']);
  final String word, added, first, last, next, response;
  final int times;
}

typedef DailyFeedback = ({String word, String date, String response});

class MemoStudyHistory {
  MemoStudyHistory(Map data, Set<String> requested)
    : fixture = data['source'] == 'fixture',
      records = rows(data['records']).map(MemoStudyRecord.new).toList(),
      feedback = [
        for (final row in rows(data['feedback']))
          (
            word: normalizeWord(requiredText(row['spelling'])),
            date: requiredText(row['study_date']),
            response: requiredText(row['first_response']),
          ),
      ] {
    if (records.any((r) => !requested.contains(r.word)) ||
        feedback.any((r) => !requested.contains(r.word))) {
      malformed();
    }
  }
  final bool fixture;
  final List<MemoStudyRecord> records;
  final List<DailyFeedback> feedback;
}
