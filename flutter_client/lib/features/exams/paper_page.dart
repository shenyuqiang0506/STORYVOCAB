import 'package:material_ui/material_ui.dart';

import '../../app/theme.dart';
import '../learning/learning_scope.dart';
import 'attempt_controller.dart';
import 'exam_models.dart';
import 'exam_files.dart';
import 'exam_settings_page.dart';
import 'exam_widgets.dart';
import 'mistakes_page.dart';
import 'paper_words_page.dart';
import 'question_view.dart';

class PaperPage extends StatelessWidget {
  const PaperPage({
    super.key,
    required this.paper,
    this.drill = false,
    this.mistake,
  });
  final Paper paper;
  final bool drill;
  final int? mistake;
  @override
  Widget build(BuildContext context) {
    final api = LearningScope.of(context).api.exams;
    return Scaffold(
      appBar: AppBar(
        actions: [
          if (mistake == null)
            IconButton(
              tooltip: '答题设置',
              onPressed: () => ExamSettingsPage.open(context),
              icon: const Icon(Icons.tune),
            ),
        ],
        title: Text(
          mistake != null
              ? '错题解析'
              : drill
              ? '错题复练'
              : paper.title,
        ),
      ),
      body: SafeArea(
        child: ExamLoad<Sheet>(
          load: () => api.open(paper, drill: drill, mistake: mistake),
          builder: (sheet, reload) => mistake != null
              ? QuestionView(
                  sheet: sheet,
                  index: 0,
                  answers: {'$mistake': sheet.review!['selected']},
                  solution: sheet.review!['solution'],
                  correct: sheet.review!['key'],
                )
              : _Session(key: ObjectKey(sheet), sheet: sheet, reload: reload),
        ),
      ),
    );
  }
}

class _Session extends StatefulWidget {
  const _Session({super.key, required this.sheet, required this.reload});
  final Sheet sheet;
  final VoidCallback reload;
  @override
  State<_Session> createState() => _SessionState();
}

class _SessionState extends State<_Session> {
  Sheet get sheet => widget.sheet;
  AttemptController? _current;
  late final AppLifecycleListener _lifecycle;
  late final _minutes = TextEditingController(text: sheet.suggested.toString());
  late bool _timed = sheet.paper.minutes != null;
  bool _starting = false, _leaving = false;
  Object? _error;
  int _index = 0;
  bool _review = false;

  @override
  void initState() {
    super.initState();
    _lifecycle = AppLifecycleListener(
      onPause: () => _current?.sync(),
      onResume: () {
        if (_current?.finished == true) {
          widget.reload();
        } else {
          _current?.sync(check: true);
        }
      },
    );
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_current == null && sheet.attempt != null) _bind(sheet.attempt!);
  }

  void _bind(Attempt attempt) {
    final next = AttemptController(
      LearningScope.of(context).api.exams,
      sheet,
      attempt,
    );
    _current?.dispose();
    _current = next;
    _review = false;
    _index = sheet.questions.indexWhere(
      (item) =>
          item.section == attempt.section &&
          (attempt.responses['${item.question.number}'] ?? '').trim().isEmpty,
    );
    if (_index < 0) {
      _index = sheet.questions.indexWhere(
        (item) => item.section == attempt.section,
      );
    }
  }

  @override
  void dispose() {
    _lifecycle.dispose();
    _current?.dispose();
    _minutes.dispose();
    super.dispose();
  }

  Future<void> _start() async {
    if (_starting) return;
    FocusManager.instance.primaryFocus?.unfocus();
    final minutes = _timed ? int.tryParse(_minutes.text.trim()) : 0;
    if (minutes == null || _timed && (minutes < 1 || minutes > 240)) {
      setState(() => _error = '请输入 1–240 分钟。');
      return;
    }
    setState(() {
      _starting = true;
      _error = null;
    });
    try {
      final attempt = await LearningScope.of(context).api.exams.start(
        sheet.paper,
        previous: _current?.attempt.run ?? 0,
        minutes: minutes,
      );
      if (mounted) _bind(attempt);
    } catch (e) {
      _error = learningError(e);
    } finally {
      if (mounted) setState(() => _starting = false);
    }
  }

  Future<void> _leave(AttemptController c) async {
    if (_leaving || c.submitting) return;
    _leaving = true;
    if (!c.conflict) await c.sync();
    if (!mounted) return;
    if (!c.finished &&
        (c.safeToLeave ||
            await examConfirm(
              context,
              '仍有答案未同步',
              '离开后只保留服务器已保存的内容。',
              '放弃本机更改',
            ))) {
      if (mounted) Navigator.pop(context);
    }
    _leaving = false;
  }

  Future<void> _reload(AttemptController c) async {
    if (c.dirty &&
        !await examConfirm(context, '读取最新作答？', '将放弃此设备未同步的答案。', '读取最新')) {
      return;
    }
    if (mounted) widget.reload();
  }

  Future<void> _submit(AttemptController c) async {
    if (c.locked) return;
    FocusScope.of(context).unfocus();
    final count = sheet.questions.length - _answered(c);
    final confirm = await examConfirm(
      context,
      count > 0 ? '还有 $count 题未作答' : '已完成全部题目',
      '交卷后本轮答案无法修改。',
      '确认交卷',
    );
    if (mounted && confirm && !c.locked) await c.sync(submit: true);
  }

  int _answered(AttemptController c) =>
      c.answers.values.where((v) => v.trim().isNotEmpty).length;
  void _jump(AttemptController c, int index) {
    FocusManager.instance.primaryFocus?.unfocus();
    if (!c.finished && c.locked) return;
    setState(() {
      _index = index;
      _review = c.finished;
      if (!c.finished) c.select(sheet.questions[index].section);
    });
  }

  Future<void> _card(AttemptController c) async {
    final index = await showModalBottomSheet<int>(
      context: context,
      showDragHandle: true,
      useSafeArea: true,
      isScrollControlled: true,
      builder: (context) => SingleChildScrollView(
        padding: const EdgeInsets.fromLTRB(20, 0, 20, 26),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text('答题卡', style: Theme.of(context).textTheme.titleLarge),
            for (final (i, s) in sheet.sections.indexed) ...[
              const SizedBox(height: 18),
              Text(s.title),
              const SizedBox(height: 6),
              Wrap(
                spacing: 6,
                runSpacing: 6,
                children: [
                  for (final (j, item) in sheet.questions.indexed)
                    if (item.section == i) _tile(context, c, j, item.question),
                ],
              ),
            ],
          ],
        ),
      ),
    );
    if (mounted && index != null) _jump(c, index);
  }

  Widget _tile(BuildContext context, AttemptController c, int j, Question q) {
    final answer = c.answers['${q.number}']?.trim() ?? '';
    final key = c.attempt.score?.keys['${q.number}'];
    final wrong = key != null && answer.isNotEmpty && answer != key;
    return TextButton(
      onPressed: () => Navigator.pop(context, j),
      style: TextButton.styleFrom(
        backgroundColor: answer.isEmpty
            ? AppColors.inset
            : wrong
            ? AppColors.errorBg
            : AppColors.tint,
        foregroundColor: wrong ? AppColors.red : AppColors.ink,
        side: j == _index ? const BorderSide(color: AppColors.green) : null,
      ),
      child: Text(
        [
          q.label.isEmpty ? '${q.number}' : q.label,
          if (answer.isEmpty)
            '–'
          else if (key != null)
            wrong ? '×' : '✓'
          else if (answer.length == 1 &&
              !sheet.sections[sheet.questions[j].section].written)
            answer
          else
            '✓',
        ].join(' '),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final c = _current;
    if (c == null) return PopScope(canPop: !_starting, child: _overview(null));
    return ListenableBuilder(
      listenable: c,
      builder: (context, _) {
        final review = c.finished && _review;
        return PopScope(
          canPop: !_starting && !review && c.safeToLeave,
          onPopInvokedWithResult: (popped, _) {
            if (popped || _starting) return;
            if (review) {
              setState(() => _review = false);
            } else {
              _leave(c);
            }
          },
          child: c.finished && !review ? _overview(c) : _work(c),
        );
      },
    );
  }

  Widget _overview(AttemptController? c) {
    final score = c?.attempt.score;
    final text = Theme.of(context).textTheme;
    return ListView(
      padding: const EdgeInsets.fromLTRB(22, 10, 22, 32),
      children: [
        Text(sheet.paper.caption, style: text.bodySmall),
        const SizedBox(height: 16),
        if (score != null && c != null) ...[
          if (c.attempt.timeout)
            const Text(
              '时间到，已按保存的答案交卷',
              style: TextStyle(color: AppColors.warning),
            ),
          if (score.total > 0) ...[
            Text(
              '客观题答对 ${score.correct} / ${score.total}',
              style: text.headlineMedium,
            ),
            const SizedBox(height: 14),
            LinearProgressIndicator(
              value: score.correct / score.total,
              minHeight: 6,
            ),
            const SizedBox(height: 8),
            Text(
              '正确率 ${(score.correct * 100 / score.total).round()}%    答错 ${score.wrong}    未答 ${score.blank}',
            ),
          ] else
            Text('作答已保存', style: text.headlineMedium),
          const SizedBox(height: 20),
          ElevatedButton(
            onPressed: _starting ? null : () => _jump(c, 0),
            child: const Text('逐题复盘'),
          ),
          Wrap(
            children: [
              if (score.wrong > 0)
                TextButton(
                  onPressed: _starting
                      ? null
                      : () async {
                          await Navigator.push(
                            context,
                            MaterialPageRoute(
                              builder: (_) => MistakesPage(only: sheet.paper),
                            ),
                          );
                          if (mounted) widget.reload();
                        },
                  child: const Text('复练错题'),
                ),
              if (sheet.paper.exam != 'personal')
                TextButton(
                  onPressed: _starting
                      ? null
                      : () => Navigator.push(
                          context,
                          MaterialPageRoute(
                            builder: (_) => PaperWordsPage(paper: sheet.paper),
                          ),
                        ),
                  child: const Text('本卷词频'),
                ),
            ],
          ),
          for (final (j, item) in sheet.questions.indexed)
            if (c
                    .attempt
                    .solutions['${item.question.number}']?['translation'] !=
                null)
              ListTile(
                contentPadding: EdgeInsets.zero,
                title: Text('${item.question.name} · 参考译文'),
                trailing: const Icon(Icons.chevron_right),
                onTap: _starting ? null : () => _jump(c, j),
              ),
          const Divider(height: 32),
        ],
        if (!sheet.drill) ...[
          ExamChoices(
            const {'free': '自由练习', 'timed': '限时训练'},
            _timed ? 'timed' : 'free',
            (v) => setState(() {
              _timed = v == 'timed';
              _error = null;
            }),
          ),
          if (_timed) ...[
            const SizedBox(height: 16),
            TextField(
              controller: _minutes,
              keyboardType: TextInputType.number,
              decoration: const InputDecoration(
                labelText: '训练时长',
                suffixText: '分钟',
              ),
            ),
            const SizedBox(height: 8),
            Text('离开后继续计时，到时按已保存的答案交卷。', style: text.bodySmall),
          ],
          if (sheet.sections.any((s) => s.written))
            Text('写作和翻译保留原稿，不计入客观题成绩。', style: text.bodySmall),
          if (sheet.sections.any((s) => s.kind == 'listening'))
            Text('听力需选择本机音频。', style: text.bodySmall),
          if (_error != null)
            Text('$_error', style: const TextStyle(color: AppColors.red)),
          const SizedBox(height: 20),
          ElevatedButton(
            onPressed: _starting ? null : _start,
            child: Text(
              _starting
                  ? '正在打开…'
                  : c == null
                  ? '开始作答'
                  : '再练一次',
            ),
          ),
        ],
        const SizedBox(height: 26),
        for (final (i, s) in sheet.sections.indexed) ...[
          ListTile(
            contentPadding: EdgeInsets.zero,
            title: Text(s.title),
            trailing: Text('${s.questions.length} 题'),
            onTap: c == null || _starting
                ? null
                : () => _jump(
                    c,
                    sheet.questions.indexWhere((q) => q.section == i),
                  ),
          ),
          const Divider(),
        ],
        if (sheet.attribution.isNotEmpty)
          ExpansionTile(
            title: const Text('原文与许可'),
            children: [
              for (final v in sheet.attribution.values)
                SelectableText(v is List ? v.join(' · ') : '$v'),
            ],
          ),
      ],
    );
  }

  Widget _work(AttemptController c) {
    final q = sheet.questions[_index].question;
    final n = '${q.number}';
    final remaining = c.remaining;
    final time = remaining == null
        ? null
        : '${remaining ~/ 60}:${(remaining % 60).toString().padLeft(2, '0')}';
    final last = _index == sheet.questions.length - 1;
    final keyboard = MediaQuery.viewInsetsOf(context).bottom > 0;
    return Column(
      children: [
        if (keyboard &&
            MediaQuery.sizeOf(context).height -
                    MediaQuery.viewInsetsOf(context).bottom >
                240)
          Row(
            mainAxisAlignment: MainAxisAlignment.end,
            children: [
              if (time != null) Text(time),
              IconButton(
                tooltip: '收起键盘',
                onPressed: () => FocusScope.of(context).unfocus(),
                icon: const Icon(Icons.keyboard_hide_outlined),
              ),
            ],
          ),
        if (!keyboard) ...[
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 12),
            child: Row(
              children: [
                Tooltip(
                  message: '答题卡',
                  child: TextButton.icon(
                    onPressed: () => _card(c),
                    icon: const Icon(Icons.grid_view, size: 18),
                    label: Text('${_answered(c)} / ${sheet.questions.length}'),
                  ),
                ),
                Expanded(
                  child: Center(
                    child: Text(
                      c.finished
                          ? '复盘'
                          : time ??
                                (c.busy
                                    ? '保存中'
                                    : c.dirty
                                    ? '待保存'
                                    : '已保存'),
                      style: TextStyle(
                        fontWeight: FontWeight.w600,
                        color: remaining != null && remaining < 60
                            ? AppColors.red
                            : AppColors.muted,
                      ),
                    ),
                  ),
                ),
                if (c.finished)
                  TextButton(
                    onPressed: () => setState(() => _review = false),
                    child: const Text('成绩'),
                  )
                else
                  TextButton(
                    onPressed: c.locked ? null : () => _submit(c),
                    child: Text(c.submitting ? '交卷中' : '交卷'),
                  ),
              ],
            ),
          ),
          LinearProgressIndicator(value: _answered(c) / sheet.questions.length),
        ],
        if (c.error != null)
          Flexible(
            flex: 0,
            child: Row(
              children: [
                const SizedBox(width: 16),
                Expanded(
                  child: Text(
                    learningError(c.error!),
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(color: AppColors.red),
                  ),
                ),
                TextButton(
                  onPressed: c.conflict
                      ? () => _reload(c)
                      : () => c.sync(check: true),
                  child: Text(c.conflict ? '读取最新' : '核对进度'),
                ),
              ],
            ),
          ),
        if (sheet.sections[sheet.questions[_index].section].kind == 'listening')
          const ListeningAudio(),
        Expanded(
          child: QuestionView(
            key: ValueKey((sheet.questions[_index].section, c.finished)),
            sheet: sheet,
            index: _index,
            answers: c.answers,
            correct: c.attempt.score?.keys[n],
            solution: c.attempt.solutions[n],
            onAnswer: c.finished ? null : (v) => c.answer(q, v),
            locked: c.locked,
          ),
        ),
        if (!keyboard)
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
            child: Row(
              children: [
                TextButton(
                  onPressed: _index == 0 ? null : () => _jump(c, _index - 1),
                  child: const Text('上一题'),
                ),
                const Spacer(),
                if (last && c.finished)
                  TextButton(
                    onPressed: () => setState(() => _review = false),
                    child: const Text('返回成绩'),
                  )
                else if (last)
                  TextButton(
                    onPressed: c.locked ? null : () => _submit(c),
                    child: const Text('检查并交卷'),
                  )
                else
                  TextButton(
                    onPressed: () => _jump(c, _index + 1),
                    child: const Text('下一题'),
                  ),
              ],
            ),
          ),
      ],
    );
  }
}
