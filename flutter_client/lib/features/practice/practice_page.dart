import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../../app/theme.dart';
import '../../core/network/api_exception.dart';
import '../../core/models/practice_draft.dart';
import '../../core/storage/study_draft_store.dart';
import '../story/story_api.dart';
import '../story/story.dart';
import 'practice.dart';

class PracticePage extends StatefulWidget {
  const PracticePage({
    super.key,
    required this.story,
    required this.api,
    required this.drafts,
    required this.scope,
  });

  final Story story;
  final StoryApi api;
  final StudyDraftStore drafts;
  final String scope;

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
  String get _id => widget.story.summary.id;

  @override
  void initState() {
    super.initState();
    _draft = widget.drafts.readPractice(widget.scope, _id) ?? PracticeDraft();
    _order = {
      ...widget.story.order,
      for (var i = 1; i <= widget.story.vocabulary.length; i++) i,
    }.toList();
    for (final id in _order) {
      _fields[id] = TextEditingController(text: _draft.answers['$id']);
      _focus[id] = FocusNode();
    }
  }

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

  void _restart() {
    for (final field in _fields.values) {
      field.clear();
    }
    setState(() {
      _draft = PracticeDraft();
      _result = null;
      _error = null;
    });
  }

  Widget _input(int id) {
    final index = _order.indexOf(id);
    final last = index == _order.length - 1;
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
            _focus[_order[index + 1]]!.requestFocus();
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
    final total = _order.length;
    final filled = _draft.answers.values
        .where((v) => v.trim().isNotEmpty)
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
                              if (seen.add(id))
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
                  for (final id in _order.where((id) => !seen.contains(id)))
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
        for (final item in result.items) _reviewLine(item),
        const SizedBox(height: 22),
        ElevatedButton(onPressed: _restart, child: const Text('再练一次')),
        const SizedBox(height: 8),
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: const Text('返回阅读'),
        ),
      ],
    );
  }

  Widget _reviewLine(AnswerItem item) {
    final word = widget.story.vocabulary[item.group - 1];
    final answer = item.answer.trim();
    return Column(
      children: [
        const Divider(height: 26, color: AppColors.line),
        Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Padding(
              padding: const EdgeInsets.only(top: 4),
              child: Icon(
                item.correct
                    ? Icons.check_circle_outline
                    : Icons.cancel_outlined,
                semanticLabel: item.correct ? '正确' : '错误',
                color: item.correct ? AppColors.green : AppColors.red,
                size: 22,
              ),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    '${item.group}.  ${word.word}',
                    style: readingStyle.copyWith(
                      height: 1.45,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                  if (word.meaning.isNotEmpty)
                    Text(
                      word.meaning,
                      style: const TextStyle(color: AppColors.muted),
                    ),
                  if (word.forms.isNotEmpty)
                    Text('文中词形  ${word.forms.join(' · ')}'),
                  const SizedBox(height: 4),
                  Text(
                    '你的答案  ${answer.isEmpty ? '未答' : answer}',
                    style: TextStyle(
                      color: item.correct ? AppColors.green : AppColors.red,
                    ),
                  ),
                ],
              ),
            ),
          ],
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
        appBar: AppBar(title: Text(result == null ? '挖空练习' : '练习成绩')),
        body: SafeArea(
          child: result == null || _busy ? _exercise() : _review(result),
        ),
      ),
    );
  }
}
