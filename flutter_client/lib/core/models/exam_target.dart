/// 与 shared/study-plan.mjs 和真题的 exam 标识对应。
enum ExamTarget {
  cet4('英语四级', '四级', 'cet4', '220–280'),
  cet6('英语六级', '六级', 'cet6', '280–350'),
  postgraduate1('考研英语一', '考研', 'ky', '350–420'),
  postgraduate2('考研英语二', '考研', 'ky', '350–420');

  const ExamTarget(this.goal, this.label, this.pool, this.length);
  final String goal, label, pool, length;
  String get style => '$label英语阅读';

  static ExamTarget? forGoal(String? goal) =>
      values.where((t) => t.goal == goal).firstOrNull;
  static ExamTarget? forPaper(String? id) =>
      values.where((t) => t.name == id).firstOrNull;
  static ExamTarget? forStyle(String style) =>
      values.where((t) => t.style == style).firstOrNull;
}
