import 'package:material_ui/material_ui.dart';

import '../../app/theme.dart';
import '../../core/models/study_goal.dart';
import '../../core/network/api_exception.dart';
import '../auth/auth_controller.dart';
import '../learning/learning_scope.dart';

class GoalPage extends StatefulWidget {
  const GoalPage(this.auth, {super.key});
  final AuthController auth;
  @override
  State<GoalPage> createState() => _GoalPageState();
}

class _GoalPageState extends State<GoalPage> {
  late int _version;
  late String _exam, _date;
  late Set<String> _topics;
  bool _busy = false, _conflict = false, _existing = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _read();
  }

  void _read() {
    final session = widget.auth.session!;
    final goal = session.goal;
    _existing = goal != null;
    _version = session.goalVersion;
    _exam = goal?.exam ?? StudyGoal.exams.first;
    _date = goal?.date ?? '';
    if (_date.compareTo(dayKey(beijingDay())) < 0) _date = '';
    _topics = {...?goal?.topics};
    _conflict = false;
  }

  Future<void> _pick() async {
    final today = beijingDay();
    final initial = DateTime.tryParse(_date);
    final picked = await showDatePicker(
      context: context,
      firstDate: today,
      lastDate: DateTime(9999, 12, 31),
      currentDate: today,
      initialDate:
          initial == null || dayKey(initial).compareTo(dayKey(today)) < 0
          ? today
          : initial,
      helpText: '选择考试日期',
      cancelText: '取消',
      confirmText: '确定',
      initialEntryMode: DatePickerEntryMode.calendarOnly,
      builder: (context, child) => Localizations.override(
        context: context,
        locale: const Locale('zh', 'CN'),
        delegates: GlobalMaterialLocalizations.delegates,
        child: child!,
      ),
    );
    if (mounted && picked != null) setState(() => _date = dayKey(picked));
  }

  Future<void> _submit({bool clear = false}) async {
    if (_busy) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      if (_conflict) {
        await widget.auth.reloadGoal();
        if (mounted && widget.auth.isAuthenticated) setState(_read);
        return;
      }
      if (!clear &&
          _date.isNotEmpty &&
          _date.compareTo(dayKey(beijingDay())) < 0) {
        throw ApiException('请重新选择考试日期。');
      }
      final goal = clear
          ? null
          : StudyGoal(_exam, date: _date, topics: _topics.toList());
      await widget.auth.saveGoal(goal, _version);
      if (mounted) Navigator.pop(context);
    } catch (e) {
      if (mounted) {
        setState(() {
          if (e is ApiException && e.code == 'goal_changed') {
            _conflict = true;
            _error = '目标已在其他设备更新，请重新加载后再修改。';
          } else {
            _error = learningError(e);
          }
        });
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final style = Theme.of(context).textTheme.titleMedium;
    return PopScope(
      canPop: !_busy,
      child: Scaffold(
        appBar: AppBar(title: const Text('学习目标')),
        body: SafeArea(
          child: Center(
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 600),
              child: ListView(
                padding: const EdgeInsets.all(24),
                children: [
                  AbsorbPointer(
                    absorbing: _busy || _conflict,
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        Text('学习方向', style: style),
                        const SizedBox(height: 12),
                        Wrap(
                          spacing: 10,
                          runSpacing: 6,
                          children: [
                            for (final exam in StudyGoal.exams)
                              ChoiceChip(
                                label: Text(exam),
                                selected: _exam == exam,
                                onSelected: (_) => setState(() => _exam = exam),
                              ),
                          ],
                        ),
                        const SizedBox(height: 18),
                        ListTile(
                          contentPadding: EdgeInsets.zero,
                          leading: const Icon(Icons.event_outlined),
                          title: Text(_date.isEmpty ? '考试日期（可选）' : _date),
                          onTap: _pick,
                          trailing: _date.isEmpty
                              ? const Icon(Icons.chevron_right)
                              : IconButton(
                                  tooltip: '移除日期',
                                  onPressed: () => setState(() => _date = ''),
                                  icon: const Icon(Icons.close),
                                ),
                        ),
                        const SizedBox(height: 26),
                        Text('阅读兴趣 · 最多 3 项', style: style),
                        const SizedBox(height: 12),
                        Wrap(
                          spacing: 10,
                          runSpacing: 6,
                          children: [
                            for (final topic in StudyGoal.interests)
                              FilterChip(
                                label: Text(topic),
                                selected: _topics.contains(topic),
                                onSelected:
                                    !_topics.contains(topic) &&
                                        _topics.length >= 3
                                    ? null
                                    : (v) => setState(() {
                                        if (v) {
                                          _topics.add(topic);
                                        } else {
                                          _topics.remove(topic);
                                        }
                                      }),
                              ),
                          ],
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(height: 32),
                  if (_error != null)
                    Padding(
                      padding: const EdgeInsets.only(bottom: 12),
                      child: Semantics(
                        liveRegion: true,
                        child: Text(
                          _error!,
                          style: const TextStyle(color: AppColors.red),
                        ),
                      ),
                    ),
                  ElevatedButton(
                    onPressed: _busy ? null : () => _submit(),
                    child: Text(
                      _busy
                          ? '处理中…'
                          : _conflict
                          ? '重新加载'
                          : '保存目标',
                    ),
                  ),
                  if (_existing && !_conflict)
                    TextButton(
                      onPressed: _busy ? null : () => _submit(clear: true),
                      child: const Text('清除目标'),
                    ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}
