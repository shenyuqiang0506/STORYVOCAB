import 'package:material_ui/material_ui.dart';

import '../../app/theme.dart';
import '../../core/models/practice_draft.dart';
import '../../core/network/api_exception.dart';
import '../../core/storage/study_draft_store.dart';
import '../exams/exam_split_view.dart';
import '../story/story.dart';
import '../story/story_api.dart';
import 'learning_api.dart';
import 'learning_models.dart';
import 'learning_scope.dart';

class ReadingQuizPage extends StatefulWidget {
  const ReadingQuizPage({
    super.key,
    required this.story,
    required this.api,
    required this.drafts,
    required this.scope,
    this.retry = false,
    required this.lines,
  });
  final Story story;
  final StoryApi api;
  final StudyDraftStore drafts;
  final String scope;
  final bool retry;
  final List<List<Line>> lines;

  @override
  State<ReadingQuizPage> createState() => _ReadingQuizPageState();
}

class _ReadingQuizPageState extends State<ReadingQuizPage> {
  final _anchor = GlobalKey();
  final _singleQuestion = GlobalKey();
  late final _lines = widget.lines.expand((p) => p).toList();
  ReadingDetail get _detail => widget.story.reading;
  ReadingScore? get _score => _detail.comprehension;
  String get _id => widget.story.summary.id;
  late List<int> _indices;
  late PracticeDraft _draft;
  int _cursor = 0;
  bool _review = false, _retry = false, _busy = false, _refresh = false;
  int get _index => _indices[_cursor];
  ReadingAnswer? get _grade => _review ? _score!.items[_index] : null;
  String get _draftKey =>
      'quiz:$_id:${_score?.checkedAt ?? "new"}:${_retry ? "wrong" : "all"}';
  String? _answer(int i) => _draft.answers['${i + 1}'];

  @override
  void initState() {
    super.initState();
    final retry = widget.retry && _score?.wrong.isNotEmpty == true;
    _start(review: _score != null && !retry, retry: retry);
  }

  void _start({bool review = false, bool retry = false, int index = 0}) {
    _review = review;
    _retry = retry;
    _indices = retry
        ? _score!.wrong
        : List.generate(_detail.questions.length, (i) => i);
    _draft = review
        ? PracticeDraft()
        : widget.drafts.readPractice(widget.scope, _draftKey) ??
              PracticeDraft();
    final pending = _indices.indexWhere((i) => !choices.contains(_answer(i)));
    _cursor = review
        ? index
        : pending < 0
        ? 0
        : pending;
    _showCurrent();
  }

  void _showCurrent() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      final question = _singleQuestion.currentContext;
      if (question != null) {
        Scrollable.ensureVisible(question);
      } else if (_grade != null) {
        _locate();
      }
    });
  }

  void _locate() {
    final target = _anchor.currentContext;
    if (target != null) Scrollable.ensureVisible(target, alignment: .25);
  }

  Future<void> _select(String letter) async {
    if (_busy || _review || _refresh) return;
    setState(() => _draft = _draft.edit(_index + 1, letter));
    try {
      await widget.drafts.savePractice(widget.scope, _draftKey, _draft);
    } catch (_) {
      if (mounted) notifyLearner(context, '本机未能保存答案，请在退出前提交。');
    }
  }

  Future<void> _submit() async {
    if (_busy) return;
    final key = _draftKey;
    final original = _score?.checkedAt;
    final index = _retry ? _indices.first : 0;
    setState(() => _busy = true);
    try {
      final result = await LearningScope.of(context).api.gradeReading(
        _id,
        _detail,
        [for (final i in _indices) _answer(i)!],
        retry: _retry ? _score : null,
      );
      _detail.comprehension = result;
      if (mounted) setState(() => _start(review: true, index: index));
      try {
        await widget.drafts.savePractice(widget.scope, key, null);
      } catch (_) {
        // A new grade version already invalidates this local draft.
      }
    } catch (e) {
      if (!mounted) return;
      if (e is ApiException && (e.code == 'score_changed' || e.isNetwork)) {
        _refresh = true;
        await _reload(original);
      } else {
        notifyLearner(context, learningError(e));
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _reload(String? original) async {
    setState(() => _busy = true);
    try {
      final latest = (await widget.api.fetchStory(_id)).reading.comprehension;
      if (!mounted) return;
      setState(() {
        _refresh = false;
        if (latest?.checkedAt != original) {
          _detail.comprehension = latest;
          _start(review: latest != null);
        }
      });
      notifyLearner(
        context,
        latest?.checkedAt == original ? '尚未提交，请重试。' : '已载入最新作答记录',
      );
    } catch (e) {
      if (mounted) notifyLearner(context, learningError(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Widget _passage() {
    int number = 0;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (final paragraph in widget.lines) ...[
          for (final line in paragraph) _sentence(line, ++number),
          const SizedBox(height: 14),
        ],
      ],
    );
  }

  Widget _sentence(Line line, int number) {
    final active = number == _grade?.evidence;
    return Text(
      line.en,
      key: active ? _anchor : null,
      style: active
          ? readingStyle.copyWith(backgroundColor: AppColors.highlight)
          : readingStyle,
    );
  }

  Widget _option(ReadingQuestion question, String letter) {
    final grade = _grade;
    final selected = (_review ? grade!.selected : _answer(_index)) == letter;
    final right = grade?.answer == letter;
    final wrong = selected && grade != null && !right;
    final color = wrong ? AppColors.red : AppColors.green;
    return Semantics(
      selected: selected,
      child: Material(
        color: wrong
            ? AppColors.errorBg
            : right || selected
            ? AppColors.tint
            : Colors.transparent,
        borderRadius: BorderRadius.circular(8),
        child: InkWell(
          key: ValueKey('reading-option-$letter'),
          onTap: _review || _busy || _refresh ? null : () => _select(letter),
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 12),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  letter,
                  style: TextStyle(
                    color: color,
                    fontWeight: FontWeight.bold,
                    fontSize: 17,
                  ),
                ),
                const SizedBox(width: 14),
                Expanded(
                  child: Text(
                    question.option(letter),
                    style: readingStyle.copyWith(fontSize: 17, height: 1.4),
                  ),
                ),
                if (right || selected)
                  Icon(
                    grade == null
                        ? Icons.radio_button_checked
                        : wrong
                        ? Icons.close
                        : Icons.check,
                    color: color,
                    size: 20,
                  ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  Widget _question() {
    final question = _detail.questions[_index];
    final grade = _grade;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text(
          '${_index + 1}. ${question.stem}',
          style: readingStyle.copyWith(
            fontWeight: FontWeight.w600,
            height: 1.45,
          ),
        ),
        const SizedBox(height: 10),
        if (grade != null) ...[
          Text(
            grade.correct
                ? '回答正确 · ${grade.answer}'
                : '已选 ${grade.selected}　正确答案 ${grade.answer}',
            style: TextStyle(
              color: grade.correct ? AppColors.green : AppColors.red,
              fontWeight: FontWeight.w600,
            ),
          ),
          const SizedBox(height: 6),
          Text(grade.explanation, style: const TextStyle(height: 1.6)),
          TextButton.icon(
            onPressed: _locate,
            icon: const Icon(Icons.format_quote),
            label: Text('定位原句 · 第 ${grade.evidence} 句'),
          ),
          if (_lines[grade.evidence - 1].zh.isNotEmpty)
            Text(
              _lines[grade.evidence - 1].zh,
              style: const TextStyle(color: AppColors.muted, height: 1.5),
            ),
        ],
        for (final letter in choices) _option(question, letter),
      ],
    );
  }

  void _move(int i) {
    setState(() => _cursor = i);
    _showCurrent();
  }

  @override
  Widget build(BuildContext context) {
    final prefs = LearningScope.of(context).examPreferences;
    final last = _cursor == _indices.length - 1;
    final missing = _indices.indexWhere((i) => !choices.contains(_answer(i)));
    return PopScope(
      canPop: !_busy,
      child: Scaffold(
        appBar: AppBar(
          title: Text(
            _review
                ? '答案解析  ${_score!.label}'
                : _retry
                ? '只练错题'
                : '阅读理解',
          ),
          actions: [
            if (_score != null && !_review)
              TextButton(
                onPressed: _busy
                    ? null
                    : () => setState(() => _start(review: true)),
                child: const Text('返回解析'),
              ),
          ],
        ),
        body: SafeArea(
          child: Column(
            children: [
              if (_review)
                Wrap(
                  spacing: 12,
                  children: [
                    if (_score!.wrong.isNotEmpty)
                      TextButton.icon(
                        onPressed: () => setState(() => _start(retry: true)),
                        icon: const Icon(Icons.replay),
                        label: const Text('只练错题'),
                      ),
                    TextButton(
                      onPressed: () => setState(() => _start()),
                      child: const Text('重新作答'),
                    ),
                  ],
                ),
              Expanded(
                child: ListenableBuilder(
                  listenable: prefs,
                  builder: (_, _) => prefs.split
                      ? ExamSplitView(
                          passage: _passage(),
                          question: _question(),
                          number: _index + (_review ? 1000 : 0),
                          wordChoices: false,
                        )
                      : SingleChildScrollView(
                          key: ValueKey((_index, _review)),
                          padding: const EdgeInsets.all(20),
                          child: Column(
                            children: [
                              _passage(),
                              KeyedSubtree(
                                key: _singleQuestion,
                                child: _question(),
                              ),
                            ],
                          ),
                        ),
                ),
              ),
              if (_busy) const LinearProgressIndicator(),
              Padding(
                padding: const EdgeInsets.symmetric(
                  horizontal: 12,
                  vertical: 6,
                ),
                child: Row(
                  children: [
                    IconButton(
                      tooltip: '上一题',
                      onPressed: _cursor == 0 || _busy
                          ? null
                          : () => _move(_cursor - 1),
                      icon: const Icon(Icons.chevron_left),
                    ),
                    Text('${_cursor + 1} / ${_indices.length}'),
                    const Spacer(),
                    if (_refresh)
                      TextButton(
                        onPressed: _busy
                            ? null
                            : () => _reload(_score?.checkedAt),
                        child: const Text('刷新作答记录'),
                      )
                    else if (!last)
                      TextButton(
                        onPressed: _busy ? null : () => _move(_cursor + 1),
                        child: const Text('下一题'),
                      )
                    else if (_review)
                      TextButton(
                        onPressed: () => Navigator.pop(context),
                        child: const Text('完成'),
                      )
                    else if (missing >= 0)
                      TextButton(
                        onPressed: missing == _cursor
                            ? null
                            : () => _move(missing),
                        child: Text('第 ${_indices[missing] + 1} 题未答'),
                      )
                    else
                      FilledButton(
                        onPressed: _busy ? null : _submit,
                        child: const Text('提交答案'),
                      ),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
