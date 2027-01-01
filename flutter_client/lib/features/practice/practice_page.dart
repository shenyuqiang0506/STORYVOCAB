import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../../app/theme.dart';
import '../../core/network/api_exception.dart';
import '../../core/models/practice_draft.dart';
import '../../core/models/vocabulary.dart';
import '../learning/learning_scope.dart';
import '../../core/storage/study_draft_store.dart';
import '../story/story_api.dart';
import '../story/story.dart';
import 'answer_review.dart';
import 'practice.dart';

class PracticePage extends StatefulWidget {
  const PracticePage({
    super.key,
    required this.story,
    required this.api,
    required this.drafts,
    required this.scope,
    this.returnLabel = '返回阅读',
  });

  final Story story;
  final StoryApi api;
  final StudyDraftStore drafts;
  final String scope;
  final String returnLabel;

  @override
  State<PracticePage> createState() => _PracticePageState();
}

class _PracticePageState extends State<PracticePage> {
  late PracticeDraft _draft;
  late final List<int> _order;
  final _fields = <int, TextEditingController>{};
  final _focus = <int, FocusNode>{};
  PracticeResult? _result;
  bool _busy = false;
  String? _error;
  String get _id => widget.story.draftId;

  @override
  void initState() {
    super.initState();
    _draft = widget.drafts.readPractice(widget.scope, _id) ?? PracticeDraft();
    _order = {
      ...widget.story.order,
      for (var i = 1; i <= widget.story.vocabulary.length; i++) i,
    }.toList();
    if (_active.isEmpty ||
        _draft.kept.any(
          (id) => !_order.contains(id) || !_draft.answers.containsKey('$id'),
        )) {
      _draft = PracticeDraft();
    }
    for (final id in _order) {
      _fields[id] = TextEditingController(text: _draft.answers['$id']);
      _focus[id] = FocusNode();
    }
  }

  List<int> get _active =>
      _order.where((id) => !_draft.kept.contains(id)).toList();

  @override
  void dispose() {
    for (final field in _fields.values) {
      field.dispose();
    }
    for (final node in _focus.values) {
      node.dispose();
    }
    super.dispose();
  }

  Future<void> _save(PracticeDraft? draft) =>
      widget.drafts.savePractice(widget.scope, _id, draft);

  void _edit(int id, String value) {
    if (_busy) return;
    setState(() {
      _draft = _draft.edit(id, value);
      _error = null;
    });
    unawaited(
      _save(_draft).catchError((Object _) {
        if (mounted && !_busy && _result == null) {
          setState(() => _error = '作答草稿未能保存，请检查设备空间。');
        }
      }),
    );
  }

  Future<void> _submit() async {
    if (_busy || _result != null) return;
    FocusScope.of(context).unfocus();
    setState(() {
      _busy = true;
      _error = null;
      _draft = _draft.forSubmission();
    });
    try {
      // 先持久化提交编号，断线或进程退出后可用相同编号重试。
      await _save(_draft);
      if (!mounted) return;
      final result = await widget.api.submit(widget.story, _draft);
      _result = result;
      await _save(null);
    } on ApiException catch (e) {
      _error = e.message;
    } catch (_) {
      _error = _result == null ? '未能完成提交，请重试。' : '成绩已保存，本机草稿未能清除。';
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _restart({bool mistakes = false}) async {
    if (_busy || _result == null) return;
    final next = mistakes ? _result!.retryMistakes() : PracticeDraft();
    setState(() => _busy = true);
    try {
      await _save(mistakes ? next : null);
      if (!mounted) return;
      for (final entry in _fields.entries) {
        entry.value.text = next.answers['${entry.key}'] ?? '';
      }
      setState(() {
        _draft = next;
        _result = null;
        _error = null;
      });
    } catch (_) {
      _error = '无法保存重练进度，请检查设备空间。';
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Widget _input(int id) {
    final active = _active;
    final index = active.indexOf(id);
    final last = index == active.length - 1;
    return SizedBox(
      width: 128,
      child: TextField(
        key: ValueKey('answer-$id'),
        controller: _fields[id],
        focusNode: _focus[id],
        readOnly: _busy,
        autocorrect: false,
        enableSuggestions: false,
        maxLength: 120,
        textInputAction: last ? TextInputAction.done : TextInputAction.next,
        onEditingComplete: () {
          if (last) {
            _focus[id]!.unfocus();
          } else {
            _focus[active[index + 1]]!.requestFocus();
          }
        },
        onChanged: (v) => _edit(id, v),
        style: const TextStyle(
          fontSize: 17,
          fontWeight: FontWeight.w500,
          color: AppColors.greenHover,
        ),
        decoration: InputDecoration(
          prefixIcon: Center(
            widthFactor: 1,
            child: Text(
              '$id',
              style: const TextStyle(fontSize: 12, color: AppColors.green),
            ),
          ),
          prefixIconConstraints: const BoxConstraints(minWidth: 28),
          counterText: '',
          contentPadding: const EdgeInsets.fromLTRB(0, 10, 6, 10),
          filled: true,
          fillColor: AppColors.tint,
          enabledBorder: const UnderlineInputBorder(
            borderSide: BorderSide(color: AppColors.accentLine),
          ),
          focusedBorder: const UnderlineInputBorder(
            borderSide: BorderSide(width: 2, color: AppColors.green),
          ),
        ),
      ),
    );
  }

  Widget _exercise() {
    final seen = <int>{};
    final active = _active;
    final total = active.length;
    final filled = active
        .where((id) => (_draft.answers['$id'] ?? '').trim().isNotEmpty)
        .length;
    return Column(
      children: [
        LinearProgressIndicator(value: filled / total, minHeight: 3),
        Expanded(
          child: SingleChildScrollView(
            keyboardDismissBehavior: ScrollViewKeyboardDismissBehavior.onDrag,
            padding: const EdgeInsets.fromLTRB(20, 20, 20, 32),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                for (final p in widget.story.paragraphs)
                  Padding(
                    padding: const EdgeInsets.only(bottom: 22),
                    child: Text.rich(
                      TextSpan(
                        children: [
                          for (final segment in p.segments)
                            if (segment.group case final int id)
                              if (_draft.kept.contains(id))
                                TextSpan(text: segment.text)
                              else if (seen.add(id))
                                WidgetSpan(
                                  alignment: PlaceholderAlignment.middle,
                                  child: _input(id),
                                )
                              else
                                TextSpan(
                                  text:
                                      ' $id · ${_fields[id]!.text.trim().isEmpty ? '______' : _fields[id]!.text} ',
                                  style: const TextStyle(
                                    fontSize: 17,
                                    color: AppColors.green,
                                    backgroundColor: AppColors.tint,
                                  ),
                                )
                            else
                              TextSpan(text: segment.text),
                        ],
                      ),
                      style: readingStyle.copyWith(height: 2.25),
                    ),
                  ),
                if (seen.length < total) ...[
                  const Text('未在原文中出现的目标词'),
                  for (final id in active.where((id) => !seen.contains(id)))
                    Padding(
                      padding: const EdgeInsets.only(top: 12),
                      child: _input(id),
                    ),
                ],
              ],
            ),
          ),
        ),
        if (_error != null)
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 20),
            child: Text(_error!, style: const TextStyle(color: AppColors.red)),
          ),
        Padding(
          padding: const EdgeInsets.fromLTRB(20, 10, 20, 12),
          child: ElevatedButton(
            onPressed: _busy ? null : _submit,
            child: Text(_busy ? '正在提交…' : '提交答案  $filled / $total'),
          ),
        ),
      ],
    );
  }

  Widget _review(PracticeResult result) {
    final total = result.items.length;
    return ListView(
      padding: const EdgeInsets.fromLTRB(24, 16, 24, 24),
      children: [
        Row(
          children: [
            SizedBox.square(
              dimension: 86,
              child: Stack(
                alignment: Alignment.center,
                children: [
                  SizedBox.expand(
                    child: CircularProgressIndicator(
                      value: result.correct / total,
                      strokeWidth: 6,
                      strokeCap: StrokeCap.round,
                    ),
                  ),
                  Text(
                    '${result.percent}%',
                    style: const TextStyle(
                      fontSize: 18,
                      color: AppColors.green,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                ],
              ),
            ),
            const SizedBox(width: 26),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  const Text('答对', style: TextStyle(color: AppColors.muted)),
                  Text(
                    '${result.correct} / $total',
                    style: readingStyle.copyWith(
                      fontSize: 32,
                      height: 1.3,
                      fontWeight: FontWeight.bold,
                    ),
                  ),
                ],
              ),
            ),
          ],
        ),
        if (_error != null)
          Text(_error!, style: const TextStyle(color: AppColors.red)),
        const SizedBox(height: 26),
        if (result.hasMistakes) ...[
          ElevatedButton(
            onPressed: _busy ? null : () => _restart(mistakes: true),
            child: const Text('仅重做错题'),
          ),
          if (LearningScope.maybeOf(context)?.returnWords case final send?) ...[
            const SizedBox(height: 10),
            OutlinedButton.icon(
              onPressed: _busy
                  ? null
                  : () {
                      final targets = result.items
                          .where((item) => !item.correct)
                          .map(
                            (item) => widget.story.practiceTarget(item.group),
                          );
                      send([
                        for (final word in targets)
                          VocabularyEntry(
                            word: word.word,
                            meaning: word.meaning,
                          ),
                      ]);
                    },
              icon: const Icon(Icons.playlist_add),
              label: const Text('错词带回选词'),
            ),
          ],
        ],
        for (final item in result.items) AnswerReview(widget.story, item),
        const SizedBox(height: 22),
        OutlinedButton(
          onPressed: _busy ? null : _restart,
          child: const Text('再练一次'),
        ),
        const SizedBox(height: 8),
        TextButton(
          onPressed: _busy ? null : () => Navigator.pop(context),
          child: Text(widget.returnLabel),
        ),
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    final result = _result;
    return PopScope(
      canPop: !_busy,
      child: Scaffold(
        appBar: AppBar(
          title: Text(
            result != null
                ? '练习成绩'
                : _draft.kept.isEmpty
                ? '挖空练习'
                : '错题重练',
          ),
        ),
        body: SafeArea(child: result == null ? _exercise() : _review(result)),
      ),
    );
  }
}
