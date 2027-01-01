import 'package:material_ui/material_ui.dart';

import '../../app/theme.dart';
import '../story/story.dart';
import 'learning_models.dart';
import 'learning_scope.dart';

class FeedbackPage extends StatefulWidget {
  const FeedbackPage(this.story, {super.key});
  final StorySummary story;
  @override
  State<FeedbackPage> createState() => _FeedbackPageState();
}

class _FeedbackPageState extends State<FeedbackPage> {
  FeedbackKind _kind = FeedbackKind.translation;
  final _notes = <FeedbackKind, String>{};
  final _sent = <FeedbackKind, String>{};
  final _text = TextEditingController();
  bool _busy = false;
  String? _error;

  @override
  void dispose() {
    _text.dispose();
    super.dispose();
  }

  Future<void> _send() async {
    final note = _text.text.trim();
    if (_busy || _sent[_kind] == note) return;
    FocusScope.of(context).unfocus();
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await LearningScope.of(context).api
          .feedback(widget.story.id, _kind, note);
      _sent[_kind] = note;
    } catch (error) {
      _error = learningError(error);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final sent = _sent[_kind] == _text.text.trim();
    return PopScope(
      canPop: !_busy,
      child: Scaffold(
        appBar: AppBar(title: const Text('报错与反馈')),
        body: SafeArea(
          child: ListView(
            padding: const EdgeInsets.fromLTRB(24, 14, 24, 28),
            children: [
              Text(
                widget.story.title,
                style: readingStyle.copyWith(
                  fontSize: 22,
                  fontWeight: FontWeight.bold,
                ),
              ),
              const SizedBox(height: 24),
              Wrap(
                spacing: 8,
                runSpacing: 4,
                children: [
                  for (final kind in FeedbackKind.values)
                    ChoiceChip(
                      label: Text(kind.label),
                      selected: _kind == kind,
                      showCheckmark: false,
                      onSelected: _busy
                          ? null
                          : (_) {
                              setState(() {
                                _notes[_kind] = _text.text;
                                _kind = kind;
                                _text.text = _notes[kind] ?? '';
                                _error = null;
                              });
                            },
                    ),
                ],
              ),
              const SizedBox(height: 16),
              TextField(
                controller: _text,
                minLines: 4,
                maxLines: 8,
                maxLength: 500,
                readOnly: _busy,
                decoration: InputDecoration(
                  labelText: _kind == FeedbackKind.other ? '问题描述' : '问题描述（可选）',
                  alignLabelWithHint: true,
                  hintText: '写下段落、单词或题号',
                  errorText: _error,
                ),
                onChanged: (_) => setState(() => _error = null),
              ),
              const SizedBox(height: 8),
              Text(
                '管理员可见标题、类型和描述。同篇同类反馈会替换上次提交的内容。',
                style: Theme.of(context).textTheme.bodySmall,
              ),
              const SizedBox(height: 24),
              ElevatedButton(
                onPressed: _busy || sent ? null : _send,
                child: Text(
                  _busy
                      ? '提交中…'
                      : sent
                      ? '已收到反馈'
                      : _sent.containsKey(_kind)
                      ? '更新反馈'
                      : '提交反馈',
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
