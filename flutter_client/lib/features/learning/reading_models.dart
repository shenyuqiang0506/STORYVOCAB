part of 'learning_models.dart';

const readingMarks = {
  'forget': '遗忘词',
  'vague': '模糊词',
  'due': '待复练',
  'saved': '收藏词',
  'exam': '考纲词',
};

Map<String, Set<String>> parseMarks(Object? data) => data is Map
    ? {
        for (final entry in data.entries)
          normalizeWord(requiredText(entry.key)): strings(entry.value)
              .where(readingMarks.containsKey)
              .toSet(),
      }
    : {};

const choices = ['A', 'B', 'C', 'D'];

class ReadingQuestion {
  ReadingQuestion(Map row)
    : stem = requiredText(row['stem']),
      options = strings(row['options']) {
    if (options.length != 4) malformed();
  }
  final String stem;
  final List<String> options;

  String option(String letter) => options[choices.indexOf(letter)];
}

class ReadingAnswer {
  ReadingAnswer(Map row)
    : selected = requiredText(row['selected']),
      answer = requiredText(row['answer']),
      explanation = requiredText(row['explanation']),
      evidence = count(row['evidence']) {
    if (!choices.contains(selected) ||
        !choices.contains(answer) ||
        evidence == 0) {
      malformed();
    }
  }
  final String selected, answer, explanation;
  final int evidence;
  bool get correct => selected == answer;
}

class ReadingScore {
  ReadingScore(Map data, int total, int sentences)
    : items = rows(data['items']).map(ReadingAnswer.new).toList(),
      checkedAt = requiredText(data['checked_at']),
      correct = count(data['correct']) {
    if (total == 0 ||
        items.length != total ||
        items.any((a) => a.evidence > sentences) ||
        items.where((a) => a.correct).length != correct) {
      malformed();
    }
  }
  final List<ReadingAnswer> items;
  final int correct;
  final String checkedAt;
  List<int> get wrong => [
    for (final (i, a) in items.indexed)
      if (!a.correct) i,
  ];
  String get label => '$correct / ${items.length}';
}

class ReadingMistake {
  ReadingMistake(Map row)
    : question = ReadingQuestion(row),
      grade = ReadingAnswer(row),
      number = count(row['number']),
      quote = field(row['quote']),
      resolved = row['resolved'] == true {
    if (number < 1 || row['resolved'] is! bool) malformed();
  }
  final ReadingQuestion question;
  final ReadingAnswer grade;
  final int number;
  final String quote;
  final bool resolved;
}

class ReadingRecord {
  ReadingRecord(Map row)
    : article = Article(row),
      sentence = count(row['sentence'] ?? 0),
      excerpt = field(row['excerpt']),
      errors = rows(row['errors']).map(ReadingMistake.new).toList();
  final Article article;
  final int sentence;
  final String excerpt;
  final List<ReadingMistake> errors;
}

typedef ReadingRecords = ({List<ReadingRecord> items, bool more});
