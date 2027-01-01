import '../../../core/network/api_exception.dart';
import '../../../core/utils/word_utils.dart';

int _count(Object? value) {
  if (value is! int || value < 0) throw ApiException('学习数据有误，请刷新。');
  return value;
}

class MemoProgress {
  const MemoProgress(
    this.date,
    this.finished,
    this.total,
    this.duration, {
    this.fixture = false,
  });
  final String date;
  final int finished;
  final int? total;
  final Duration duration;
  final bool fixture;

  factory MemoProgress.fromJson(Map json) {
    final done = _count(json['finished']);
    final total = json['total'] == null ? null : _count(json['total']);
    return MemoProgress(
      json['study_date'] as String,
      done,
      total != null && total > 0 && total >= done ? total : null,
      Duration(milliseconds: _count(json['study_time_ms'])),
      fixture: json['source'] == 'fixture',
    );
  }
  String get elapsed {
    if (duration.inSeconds == 0 && duration.inMilliseconds > 0) return '不足 1 秒';
    if (duration.inMinutes == 0) return '${duration.inSeconds} 秒';
    final rest = duration.inSeconds % 60;
    return '${duration.inMinutes} 分${rest == 0 ? '钟' : ' $rest 秒'}';
  }
}

class DifficultWord {
  const DifficultWord(this.word, this.date, this.forgotten);
  final String word;
  final String date;
  final bool forgotten;

  static List<DifficultWord> parse(Map data) {
    final seen = <String>{};
    final result = <DifficultWord>[];
    for (final row in data['items'] as List) {
      final word = normalizeWord(row['spelling'] as String);
      final response = row['first_response'];
      if (isSelectableWord(word) &&
          const {'FORGET', 'VAGUE'}.contains(response) &&
          seen.add(word)) {
        result.add(
          DifficultWord(
            word,
            row['study_date'] as String,
            response == 'FORGET',
          ),
        );
      }
    }
    return result;
  }
}

typedef ReviewWord = ({String word, String level, bool due});

class ReviewSummary {
  const ReviewSummary(
    this.counts,
    this.due,
    this.available,
    this.next, {
    this.mastery,
  });
  final List<ReviewWord>? mastery;
  static const labels = {
    'struggling': '经常遗忘',
    'learning': '尚不熟练',
    'familiar': '基本掌握',
    'mastered': '稳定掌握',
  };
  final List<int> counts;
  final List<String> due;
  final int available;
  final String? next;
  int get total => counts.fold(0, (a, b) => a + b);
  factory ReviewSummary.fromJson(Map json) {
    final counts = json['mastery_counts'] as Map;
    return ReviewSummary(
      [for (final key in labels.keys) _count(counts[key])],
      List<String>.from(json['due'] as List),
      _count(json['flash_available']),
      json['next_date'] as String?,
      mastery: json['mastery'] is List
          ? [
              for (final row in (json['mastery'] as List).whereType<Map>())
                if (row['word'] is String && labels.containsKey(row['level']))
                  (
                    word: normalizeWord(row['word'] as String),
                    level: row['level'] as String,
                    due: row['is_due'] == true,
                  ),
            ]
          : null,
    );
  }
}
