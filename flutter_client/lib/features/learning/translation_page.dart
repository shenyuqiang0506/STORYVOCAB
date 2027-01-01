import 'dart:convert';

import 'package:crypto/crypto.dart';
import 'package:material_ui/material_ui.dart';

import '../../app/theme.dart';
import '../../core/models/practice_draft.dart';
import '../../core/storage/study_draft_store.dart';
import '../story/story.dart';
import 'feedback_page.dart';
import 'learning_scope.dart';
import 'learning_models.dart';

typedef TranslationUnit = ({String en, String zh, bool paragraph});

/// 缺少句对时保留整段译文，不能把段落翻译冒充首句译文。
List<TranslationUnit> translationUnits(
  Story story, [
  List<List<Line>>? current,
]) {
  final units = <TranslationUnit>[];
  for (final (index, lines) in (current ?? story.reading.lines).indexed) {
    final whole = story.paragraphs[index].translation.trim();
    if (whole.isNotEmpty &&
        lines.isNotEmpty &&
        lines.every((line) => line.zh.isEmpty)) {
      units.add((
        en: lines.map((line) => line.en).join(' '),
        zh: whole,
        paragraph: lines.length > 1,
      ));
    } else {
      for (final line in lines) {
        units.add((en: line.en, zh: line.zh, paragraph: false));
      }
    }
  }
  return units;
}

class TranslationPage extends StatefulWidget {
  const TranslationPage({
    super.key,
    required this.story,
    required this.drafts,
    required this.scope,
    this.lines,
  });
  final Story story;
  final List<List<Line>>? lines;
  final StudyDraftStore drafts;
  final String scope;
  @override
  State<TranslationPage> createState() => _TranslationPageState();
}

class _TranslationPageState extends State<TranslationPage> {
  late final _units = translationUnits(widget.story, widget.lines);
  // 英文或分句发生改变时，新题组不能套用旧译稿。
  late final _key =
      'translation:${widget.story.summary.id}:${sha256.convert(utf8.encode(jsonEncode(_units.map((u) => u.en).toList())))}';
  final _text = TextEditingController();
  final _scroll = ScrollController();
  final _answers = <String, String>{};
  int _at = 0;
  bool _show = false, _failed = false;
  int _revision = 0;

  @override
  void initState() {
    super.initState();
    if (_units.isEmpty) return;
    final draft = widget.drafts.readPractice(widget.scope, _key);
    if (draft == null) return;
    _answers.addAll(draft.answers);
    _at = (draft.cursor ?? 0).clamp(0, _units.length - 1);
    _text.text = _answers['$_at'] ?? '';
  }

  @override
  void dispose() {
    _text.dispose();
    _scroll.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    final revision = ++_revision;
    try {
      await widget.drafts.savePractice(
        widget.scope,
        _key,
        _answers.isEmpty && _at == 0
            ? null
            : PracticeDraft(answers: _answers, cursor: _at),
      );
      if (mounted && revision == _revision && _failed) {
        setState(() => _failed = false);
      }
    } catch (_) {
      if (mounted && revision == _revision) setState(() => _failed = true);
    }
  }

  void _move(int at) {
    FocusScope.of(context).unfocus();
    setState(() {
      _show = false;
      _at = at;
      _text.text = _answers['$_at'] ?? '';
    });
    if (_scroll.hasClients) _scroll.jumpTo(0);
    _save();
  }

  @override
  Widget build(BuildContext context) {
    if (_units.isEmpty) {
      return Scaffold(
        appBar: AppBar(title: const Text('逐句自译')),
        body: const Center(child: Text('这篇短文暂无可练习的原文')),
      );
    }
    final line = _units[_at];
    final last = _at == _units.length - 1;
    final theme = Theme.of(context).textTheme;
    return Scaffold(
      appBar: AppBar(
        title: const Text('逐句自译'),
        actions: [
          if (LearningScope.maybeOf(context) != null)
            IconButton(
              tooltip: '报错与反馈',
              icon: const Icon(Icons.outlined_flag),
              onPressed: () => Navigator.push<void>(
                context,
                MaterialPageRoute(
                  builder: (_) => FeedbackPage(widget.story.summary),
                ),
              ),
            ),
        ],
      ),
      body: SafeArea(
        child: Column(
          children: [
            LinearProgressIndicator(
              minHeight: 3,
              value: (_at + 1) / _units.length,
              semanticsLabel: '原文位置',
            ),
            Expanded(
              child: ListView(
                controller: _scroll,
                padding: const EdgeInsets.fromLTRB(24, 18, 24, 30),
                keyboardDismissBehavior:
                    ScrollViewKeyboardDismissBehavior.onDrag,
                children: [
                  Row(
                    children: [
                      Expanded(
                        child: Text(
                          widget.story.summary.title,
                          style: theme.bodySmall,
                          maxLines: 2,
                          overflow: TextOverflow.ellipsis,
                        ),
                      ),
                      const SizedBox(width: 12),
                      Text(
                        '${_at + 1} / ${_units.length}',
                        style: theme.bodySmall,
                      ),
                    ],
                  ),
                  const SizedBox(height: 20),
                  SelectableText(
                    line.en,
                    style: readingStyle.copyWith(fontSize: 23, height: 1.55),
                  ),
                  const SizedBox(height: 24),
                  TextField(
                    key: const ValueKey('translation-input'),
                    controller: _text,
                    minLines: 3,
                    maxLines: 8,
                    keyboardType: TextInputType.multiline,
                    decoration: const InputDecoration(
                      hintText: '写下你的译文',
                      alignLabelWithHint: true,
                    ),
                    onChanged: (value) {
                      if (value.trim().isEmpty) {
                        _answers.remove('$_at');
                      } else {
                        _answers['$_at'] = value;
                      }
                      _save();
                    },
                  ),
                  if (_failed)
                    TextButton(
                      onPressed: _save,
                      child: const Text('译稿保存失败，点此重试'),
                    ),
                  const SizedBox(height: 18),
                  if (line.zh.isEmpty)
                    const Text(
                      '暂无参考译文',
                      style: TextStyle(color: AppColors.muted),
                    )
                  else ...[
                    TextButton.icon(
                      onPressed: () {
                        FocusScope.of(context).unfocus();
                        setState(() => _show = !_show);
                      },
                      icon: Icon(
                        _show
                            ? Icons.visibility_off_outlined
                            : Icons.visibility_outlined,
                      ),
                      label: Text(
                        _show
                            ? '隐藏参考译文'
                            : line.paragraph
                            ? '查看整段译文'
                            : '查看参考译文',
                      ),
                    ),
                    if (_show)
                      SelectionArea(
                        child: Text(
                          line.zh,
                          style: theme.bodyLarge?.copyWith(height: 1.75),
                        ),
                      ),
                  ],
                ],
              ),
            ),
            Padding(
              padding: const EdgeInsets.fromLTRB(20, 8, 20, 12),
              child: Row(
                children: [
                  TextButton(
                    onPressed: _at == 0 ? null : () => _move(_at - 1),
                    child: const Text('上一句'),
                  ),
                  const Spacer(),
                  TextButton(
                    onPressed: () =>
                        last ? Navigator.pop(context) : _move(_at + 1),
                    child: Text(last ? '完成练习' : '下一句'),
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}
