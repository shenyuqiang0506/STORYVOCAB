import '../learning/learning_models.dart';

const exams = {
  'cet4': '四级',
  'cet6': '六级',
  'postgraduate1': '考研英语一',
  'postgraduate2': '考研英语二',
};
const kinds = {
  'whole': '整卷',
  'reading': '阅读理解',
  'cloze': '完形填空',
  'bank': '选词填空',
  'longMatch': '长篇匹配',
  'matching': '考研新题型',
  'gap': '段落填空',
  'order': '段落排序',
  'heading': '小标题匹配',
  'correspondence': '多项对应',
  'listening': '听力',
  'translation': '翻译',
  'writing': '写作',
};
const libraries = {'training': '专项', 'public': '公开卷', 'private': '私密卷'};

int positive(Object? value) => count(value) == 0 ? malformed() : value as int;
Map<String, String> _values(Object? value) =>
    value is Map ? Map<String, String>.from(value) : malformed();

class Paper {
  Paper(Map data)
    : id = requiredText(data['_id']),
      revision = positive(data['revision']),
      title = requiredText(data['title']),
      exam = requiredText(data['exam']),
      year = positive(data['year']),
      edition = field(data['edition']),
      kind = field(data['kind']),
      sections = strings(data['kinds'] ?? const []),
      progress = field(data['progress']),
      private = data['private'] == true,
      ready = data['ready'] != false,
      size = count(data['published_count'] ?? data['count'] ?? 0),
      issues = count(data['issues'] ?? 0),
      minutes = data['minutes'] as int?;

  final String id, title, exam, edition, kind, progress;
  final List<String> sections;
  final int revision, year, size, issues;
  final int? minutes;
  final bool private, ready;
  String get library => private
      ? 'private'
      : kind.isNotEmpty
      ? 'training'
      : 'public';
  String get caption => [
    exams[exam] ?? '个人短文',
    '$year 年',
    if (edition.isNotEmpty) edition,
    if (private) ...[
      if (sections.contains('whole'))
        '整卷'
      else
        for (final key in sections) ?kinds[key],
    ],
    if (size > 0) '$size 题',
    if (minutes != null && minutes! > 0) '$minutes 分钟',
  ].join(' · ');
  String get state => !ready
      ? (issues > 0 ? '草稿 · $issues 处待校对' : '草稿')
      : switch (progress) {
          'active' => '继续作答',
          'drilling' => '继续复练',
          'submitted' => '已交卷',
          _ => '',
        };
}

typedef Listing = ({List<Paper> papers, List<int> years, int pages});

class Question {
  Question(Map data)
    : number = positive(data['number']),
      stem = field(data['stem']),
      label = field(data['label']),
      options = _values(data['options'] ?? {});
  final int number;
  final String stem, label;
  final Map<String, String> options;
  String get name => label.isNotEmpty ? label : '第 $number 题';
}

class Section {
  Section(Map data)
    : title = requiredText(data['title']),
      kind = requiredText(data['kind']),
      passage = field(data['passage']),
      order = List<Object>.from(data['order'] ?? []),
      choices = _values(data['choices'] ?? {}),
      questions = rows(data['questions']).map(Question.new).toList() {
    if (questions.isEmpty) malformed();
  }
  final String title, kind, passage;
  final List<Object> order;
  final Map<String, String> choices;
  final List<Question> questions;
  bool get written => kind == 'writing' || kind == 'translation';
  bool get unique =>
      choices.isNotEmpty && (kind == 'bank' || kind == 'matching');
  Map<String, String> options(Question question) {
    if (choices.isNotEmpty) return choices;
    if (kind == 'matching') {
      return {for (final letter in 'ABCDEFG'.split('')) letter: ''};
    }
    return question.options;
  }
}

class Score {
  Score(Map data)
    : correct = count(data['correct']),
      wrong = count(data['wrong']),
      blank = count(data['blank']),
      total = count(data['total']),
      keys = _values(data['keys']) {
    if (correct + wrong + blank != total || keys.length != total) malformed();
  }
  final int correct, wrong, blank, total;
  final Map<String, String> keys;
}

DateTime _date(Object? value) =>
    DateTime.tryParse(requiredText(value)) ?? malformed();

class Attempt {
  Attempt(Map data)
    : id = requiredText(data['id']),
      run = positive(data['run']),
      version = count(data['version']),
      section = count(data['section']),
      responses = _values(data['responses']),
      serverTime = _date(data['server_time']),
      deadline = data['deadline'] == null ? null : _date(data['deadline']),
      timeout = data['reason'] == 'timeout',
      score = data['submitted_at'] == null ? null : Score(data['score']),
      solutions = data['submitted_at'] == null
          ? const {}
          : Map<String, Map>.from(data['solutions'] ?? {});
  final String id;
  final int run, version, section;
  final DateTime serverTime;
  final DateTime? deadline;
  final Map<String, String> responses;
  final Score? score;
  final Map<String, Map> solutions;
  final bool timeout;
  bool get finished => score != null;
}

typedef Location = ({int section, Question question});

class Sheet {
  Sheet(Map data, {this.drill = false, int? mistake})
    : paper = Paper(data),
      sections = rows(data['sections']).map(Section.new).toList(),
      images = {
        for (final item in rows(data['images'] ?? []))
          positive(item['number']): requiredText(item['data']),
      },
      attribution = data['attribution'] as Map? ?? {},
      attempt = data['attempt'] == null ? null : Attempt(data['attempt']),
      review = mistake == null ? null : data['mistake'] as Map? {
    if (sections.isEmpty ||
        questions.map((q) => q.question.number).toSet().length !=
            questions.length) {
      malformed();
    }
    if (drill && attempt == null) malformed();
    if (mistake != null &&
        (questions.length != 1 ||
            questions.first.question.number != mistake ||
            review?['number'] != mistake ||
            field(review?['key']).isEmpty ||
            field(review?['selected']).isEmpty)) {
      malformed();
    }
    if (attempt != null) validate(attempt!);
  }
  final Paper paper;
  final List<Section> sections;
  final Map<int, String> images;
  final Map attribution;
  final Attempt? attempt;
  final bool drill;
  final Map? review;
  late final List<Location> questions = [
    for (final (index, s) in sections.indexed)
      for (final q in s.questions) (section: index, question: q),
  ];

  void validate(Attempt a) {
    final all = {for (final item in questions) item.question.number.toString()};
    final objective = {
      for (final item in questions)
        if (!sections[item.section].written) item.question.number.toString(),
    };
    if (a.section >= sections.length ||
        !all.containsAll(a.responses.keys) ||
        (a.finished &&
            (a.score!.total != objective.length ||
                !objective.containsAll(a.score!.keys.keys)))) {
      malformed();
    }
  }

  int get suggested {
    if (paper.minutes != null) return paper.minutes!.clamp(1, 240);
    if (paper.exam.startsWith('postgraduate') && sections.length >= 8) {
      return 180;
    }
    if (!paper.exam.startsWith('cet')) return 30;
    final times = {
      'bank': 10,
      'longMatch': 15,
      'reading': 7.5,
      'listening': paper.exam == 'cet4' ? 25 : 30,
      'writing': 30,
      'translation': 30,
    };
    return sections
        .fold<num>(0, (n, s) => n + (times[s.kind] ?? 0))
        .ceil()
        .clamp(1, 240);
  }
}

class Mistakes {
  Mistakes(Map data)
    : paper = Paper(data),
      active = data['active'] == true,
      training = data['training'] == true,
      run = count(data['run']),
      questions = rows(data['questions']).map(Miss.new).toList();
  final Paper paper;
  final bool active, training;
  final int run;
  final List<Miss> questions;
}

class Miss {
  Miss(Map data)
    : number = positive(data['number']),
      wrong = positive(data['wrong_count']),
      stem = field(data['stem']),
      title = field(data['section']),
      resolved = data['resolved'] == true;
  final int number, wrong;
  final String stem, title;
  final bool resolved;
}

class PaperWord {
  PaperWord(Map data)
    : word = requiredText(data['word']),
      meaning = field(data['meaning']),
      frequency = positive(data['frequency']),
      pending = count(data['pending']),
      wrong = count(data['wrong']),
      forms = strings(data['forms']),
      stats = rows(data['stats']),
      queued = data['queued'] == true,
      source = data['source'] as Map,
      paperId = requiredText(data['source']['paper_id']),
      revision = positive(data['source']['revision']);
  final String word, meaning, paperId;
  final int frequency, pending, wrong, revision;
  final bool queued;
  final List<String> forms;
  final List<Map> stats;
  final Map source;
  PaperSource get ref => (id: paperId, revision: revision);
}

typedef WordList = ({List<PaperWord> items, List<int> years, int papers});
