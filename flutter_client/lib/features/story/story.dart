import '../../core/network/api_exception.dart';
import '../learning/learning_models.dart';
import '../../core/utils/word_utils.dart';

part 'reading_words.dart';

class StoryWord {
  const StoryWord(this.word, {this.meaning = '', this.forms = const []});

  final String word;
  final String meaning;
  final List<String> forms;

  factory StoryWord.fromJson(Map json) {
    final forms = json['forms'];
    return StoryWord(
      json['word'] as String,
      meaning: json['meaning'] as String? ?? '',
      forms: forms is List ? forms.whereType<String>().toList() : const [],
    );
  }
}

typedef Segment = ({String text, int? group});
typedef Paragraph = ({List<Segment> segments, String translation});

/// 对齐 shared/cloze.mjs 的 buildWordGroups 和 segmentText。
/// 只使用服务端保存的词形，避免给未参与判分的拼写额外挖空。
class Cloze {
  Cloze(List<StoryWord> vocabulary) {
    for (final (i, entry) in vocabulary.indexed) {
      _groups[normalizeWord(entry.word)] = i + 1;
    }
    final heads = _groups.keys.toSet();
    for (final (i, entry) in vocabulary.indexed) {
      for (final form in entry.forms) {
        final key = normalizeWord(form);
        if (!isTargetWord(form.trim()) || heads.contains(key)) continue;
        _groups.update(
          key,
          (id) => id == i + 1 ? id : null,
          ifAbsent: () => i + 1,
        );
      }
    }
  }

  final _groups = <String, int?>{};
  int? groupFor(String word) => _groups[normalizeWord(word)];
  static final tokens = RegExp(
    r"[\p{L}\p{M}\p{N}]+(?:[-'’][\p{L}\p{M}\p{N}]+)*",
    unicode: true,
  );

  List<Segment> segment(String text) {
    final result = <Segment>[];
    var cursor = 0;
    for (final match in tokens.allMatches(text)) {
      final word = match[0]!;
      final id = _groups[normalizeWord(word)];
      if (id == null) continue;
      if (cursor < match.start) {
        result.add((text: text.substring(cursor, match.start), group: null));
      }
      result.add((text: word, group: id));
      cursor = match.end;
    }
    if (cursor < text.length) {
      result.add((text: text.substring(cursor), group: null));
    }
    return result;
  }
}

class StorySummary {
  const StorySummary({
    required this.id,
    required this.title,
    required this.source,
    this.createdAt,
  });
  final String id;
  final String title;
  final String source;
  final DateTime? createdAt;

  factory StorySummary.fromJson(Map json) {
    final id = json['id'];
    if (id is! String || id.isEmpty) throw ApiException('短文缺少编号。');
    return StorySummary(
      id: id,
      title: json['title'] as String? ?? '未命名短文',
      source: json['reading_id'] != null
          ? 'reading'
          : json['source'] as String? ?? 'import',
      createdAt: DateTime.tryParse(json['created_at']?.toString() ?? '')
          ?.toLocal(),
    );
  }

  String get caption {
    final date = createdAt;
    final label = switch (source) {
      'ai' => 'AI 生成',
      'reading' => '外刊精读',
      _ => '手动导入',
    };
    if (date == null) return label;
    String two(int n) => n.toString().padLeft(2, '0');
    return '$label · ${date.year}-${two(date.month)}-${two(date.day)}  ${two(date.hour)}:${two(date.minute)}';
  }
}

class Story {
  Story._(
    this.summary,
    this.reading,
    this.paragraphs,
    this.vocabulary,
    this.extraZh,
    this.tags, [
    this.positions,
    this._targets,
  ]);
  final List<StoryWord>? _targets;
  StoryWord practiceTarget(int group) => (_targets ?? vocabulary)[group - 1];
  final List<int>? positions;
  String get draftId => positions == null
      ? summary.id
      : 'reading:${summary.id}:${positions!.join(",")}';
  final StorySummary summary;
  final ReadingDetail reading;
  final List<Paragraph> paragraphs;
  final List<StoryWord> vocabulary;
  final List<String> extraZh;
  final List<String> tags;

  late final List<int> order = <int>{
    for (final p in paragraphs)
      for (final segment in p.segments)
        if (segment.group case final int group) group,
  }.toList();
  bool get hasTranslation =>
      extraZh.isNotEmpty ||
      reading.lines.any((p) => p.any((line) => line.zh.isNotEmpty)) ||
      paragraphs.any((p) => p.translation.isNotEmpty);

  factory Story.fromJson(Map json) {
    final story = json['story'];
    if (story is! Map ||
        story['paragraphs'] is! List ||
        (story['paragraphs'] as List).isEmpty) {
      throw ApiException('短文内容不完整，请从历史记录重新打开。');
    }
    final vocabulary = [
      for (final entry in story['vocabulary'] as List? ?? const [])
        StoryWord.fromJson(entry as Map),
    ];
    final cloze = Cloze(vocabulary);
    final reading = ReadingDetail(json, story);
    return Story._(
      StorySummary.fromJson({
        ...json,
        'title': story['title'],
        if (story['attribution'] is Map) 'reading_id': json['id'],
      }),
      reading,
      [
        for (final (index, p) in (story['paragraphs'] as List).indexed)
          (
            segments: cloze.segment(
              p['en'] as String? ??
                  reading.lines[index].map((l) => l.en).join(' '),
            ),
            translation: p['zh'] as String? ?? '',
          ),
      ],
      vocabulary,
      (story['extra_zh'] as List? ?? const []).whereType<String>().toList(),
      [
        for (final key in ['level', 'style'])
          if ((json[key] ?? story[key]) case final String tag) tag,
      ],
    );
  }
}
