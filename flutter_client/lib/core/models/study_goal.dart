import '../network/api_exception.dart';

DateTime beijingDay([DateTime? instant]) {
  final time = (instant ?? DateTime.now()).toUtc().add(
    const Duration(hours: 8),
  );
  return DateTime.utc(time.year, time.month, time.day);
}

String dayKey(DateTime day) => DateTime.utc(
  day.year,
  day.month,
  day.day,
).toIso8601String().split('T').first;

class StudyGoal {
  const StudyGoal(this.exam, {this.date = '', this.topics = const []});
  static const exams = ['英语四级', '英语六级', '考研英语一', '考研英语二', '日常英语'];
  static const interests = ['社会', '教育', '经济', '科技', '自然', '文化', '健康', '校园'];
  final String exam;
  final String date;
  final List<String> topics;

  static StudyGoal? parse(Object? data) {
    if (data is! Map || !exams.contains(data['exam'])) return null;
    final date = data['date'] ?? '';
    final topics = data['topics'] ?? [];
    if (date is! String ||
        topics is! List ||
        topics.length > 3 ||
        topics.toSet().length != topics.length ||
        !topics.every(interests.contains)) {
      return null;
    }
    if (date.isNotEmpty) {
      final day = DateTime.tryParse('${date}T00:00:00Z');
      if (day == null ||
          day.year < 1000 ||
          day.year > 9999 ||
          dayKey(day) != date) {
        return null;
      }
    }
    return StudyGoal(
      data['exam'] as String,
      date: date,
      topics: List<String>.unmodifiable(topics),
    );
  }

  Map<String, Object> toJson() => {
    'exam': exam,
    'date': date,
    'topics': topics,
  };
  String caption(DateTime today) {
    if (date.isEmpty) return exam;
    final days = DateTime.parse('${date}T00:00:00Z').difference(today).inDays;
    return '$exam · ${days == 0
        ? '今天考试'
        : days > 0
        ? '还有 $days 天'
        : '已结束'}';
  }
}

class GoalUpdate {
  const GoalUpdate(this.goal, this.version);
  final StudyGoal? goal;
  final int version;
  factory GoalUpdate.fromJson(Map<String, dynamic> json) {
    final goal = StudyGoal.parse(json['study_goal']);
    final version = json['goal_version'];
    if (version is! int ||
        version < 0 ||
        !json.containsKey('study_goal') ||
        (json['study_goal'] != null && goal == null)) {
      throw ApiException('无法确认学习目标，请重新加载。');
    }
    return GoalUpdate(goal, version);
  }
}
