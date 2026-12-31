import 'package:flutter/gestures.dart';
import 'package:material_ui/material_ui.dart';

import '../../app/theme.dart';
import '../../core/utils/word_utils.dart';
import '../story/story.dart';
import 'learning_models.dart';
import 'learning_scope.dart';

class ReadingParagraph extends StatefulWidget {
  const ReadingParagraph({
    super.key,
    required this.lines,
    required this.translation,
    required this.first,
    required this.expanded,
    required this.analyses,
    required this.cloze,
    required this.onWord,
    required this.onTranslate,
    this.focused = 0,
    this.anchor,
    this.underlines = const {},
  });
  final int focused;
  final GlobalKey? anchor;
  final Map<String, Color> underlines;
  final List<Line> lines;
  final String translation;
  final int first;
  final bool expanded;
  final Map<int, SyntaxNote> analyses;
  final Cloze cloze;
  final void Function(String word, int? group, int sentence) onWord;
  final Future<void> Function()? onTranslate;
  @override
  State<ReadingParagraph> createState() => _ReadingParagraphState();
}

class _ReadingParagraphState extends State<ReadingParagraph> {
  final _taps = <(int, String), TapGestureRecognizer>{};
  final _revealed = <int>{};
  bool _translating = false;

  @override
  void dispose() {
    for (final recognizer in _taps.values) {
      recognizer.dispose();
    }
    super.dispose();
  }

  @override
  void didUpdateWidget(ReadingParagraph oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.expanded != widget.expanded ||
        oldWidget.lines != widget.lines) {
      _revealed.clear();
    }
  }

  List<InlineSpan> _words(Line line, int index) {
    final spans = <InlineSpan>[];
    var start = 0;
    for (final match in Cloze.tokens.allMatches(line.en)) {
      final word = match[0]!;
      if (!isSelectableWord(word)) continue;
      if (start < match.start) {
        spans.add(TextSpan(text: line.en.substring(start, match.start)));
      }
      final group = widget.cloze.groupFor(word);
      final color = widget.underlines[normalizeWord(word)];
      final tap = _taps.putIfAbsent((
        index,
        word,
      ), () => TapGestureRecognizer());
      tap.onTap = () => widget.onWord(word, group, widget.first + index);
      spans.add(
        TextSpan(
          text: word,
          recognizer: tap,
          style: TextStyle(
            color: group == null ? null : AppColors.greenHover,
            backgroundColor: group == null ? null : AppColors.highlight,
            fontWeight: group == null ? null : FontWeight.w600,
            decoration: color == null ? null : TextDecoration.underline,
            decorationColor: color,
            decorationThickness: 2,
          ),
        ),
      );
      start = match.end;
    }
    if (start < line.en.length) {
      spans.add(TextSpan(text: line.en.substring(start)));
    }
    return spans;
  }

  Future<void> _translate() async {
    if (_translating) return;
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('补充本段逐句译文？'),
        content: const Text('缺少的译文将由 AI 补充，可能消耗账号额度。'),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: const Text('取消'),
          ),
          TextButton(
            onPressed: () => Navigator.pop(context, true),
            child: const Text('确认补译'),
          ),
        ],
      ),
    );
    if (!mounted || confirmed != true) return;
    setState(() => _translating = true);
    try {
      await widget.onTranslate!();
    } catch (e) {
      if (mounted) notifyLearner(context, learningError(e));
    } finally {
      if (mounted) setState(() => _translating = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final hasPairs = widget.lines.any((line) => line.zh.isNotEmpty);
    final separate =
        widget.focused >= widget.first &&
            widget.focused < widget.first + widget.lines.length ||
        hasPairs ||
        List.generate(
          widget.lines.length,
          (i) => i + widget.first,
        ).any(widget.analyses.containsKey);
    return Padding(
      padding: const EdgeInsets.only(bottom: 22),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (!separate)
            Text.rich(
              TextSpan(
                children: [
                  for (final (i, line) in widget.lines.indexed) ...[
                    if (i > 0) const TextSpan(text: ' '),
                    ..._words(line, i),
                  ],
                ],
              ),
              style: readingStyle,
            )
          else
            for (final (i, line) in widget.lines.indexed) ...[
              if (i > 0) const SizedBox(height: 10),
              Text.rich(
                TextSpan(children: _words(line, i)),
                key: widget.first + i == widget.focused ? widget.anchor : null,
                style: widget.first + i == widget.focused
                    ? readingStyle.copyWith(backgroundColor: AppColors.tint)
                    : readingStyle,
              ),
              if (line.zh.isNotEmpty &&
                  (widget.expanded || _revealed.contains(i)))
                _translation(line.zh),
              if (line.zh.isNotEmpty && !widget.expanded ||
                  widget.analyses.containsKey(widget.first + i))
                Wrap(
                  crossAxisAlignment: WrapCrossAlignment.center,
                  spacing: 10,
                  children: [
                    if (line.zh.isNotEmpty && !widget.expanded)
                      TextButton.icon(
                        key: ValueKey('sentence-${widget.first + i}'),
                        onPressed: () => setState(() {
                          if (!_revealed.add(i)) _revealed.remove(i);
                        }),
                        icon: const Icon(Icons.translate, size: 17),
                        label: Text(_revealed.contains(i) ? '收起译文' : '看译文'),
                      ),
                    if (widget.analyses[widget.first + i]
                        case final SyntaxNote note)
                      TextButton.icon(
                        onPressed: () => _showNote(line, note),
                        icon: const Icon(Icons.account_tree_outlined, size: 18),
                        label: const Text('长难句'),
                      ),
                  ],
                ),
            ],
          if (!hasPairs && widget.expanded && widget.translation.isNotEmpty)
            _translation(widget.translation),
          if (widget.onTranslate != null &&
              widget.lines.any((line) => line.zh.isEmpty) &&
              widget.expanded)
            Align(
              alignment: Alignment.centerLeft,
              child: TextButton.icon(
                onPressed: _translating ? null : _translate,
                icon: const Icon(Icons.translate, size: 18),
                label: Text(_translating ? '补译中…' : '补译本段'),
              ),
            ),
        ],
      ),
    );
  }

  Widget _translation(String zh) => Padding(
    padding: const EdgeInsets.only(top: 8),
    child: Text(
      zh,
      style: const TextStyle(
        fontSize: 16,
        height: 1.65,
        color: AppColors.muted,
      ),
    ),
  );

  void _showNote(Line line, SyntaxNote note) {
    showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      showDragHandle: true,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(12)),
      ),
      builder: (context) => SafeArea(
        top: false,
        child: SingleChildScrollView(
          padding: const EdgeInsets.fromLTRB(24, 0, 24, 24),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text(line.en, style: readingStyle),
              if (line.zh.isNotEmpty) _translation(line.zh),
              for (final (title, text) in [
                ('句子主干', note.core),
                ('句子结构', note.structure),
                ('重点搭配', note.phrases),
                ('翻译技巧', note.tip),
              ])
                if (text.isNotEmpty) ...[
                  const SizedBox(height: 24),
                  Text(title, style: Theme.of(context).textTheme.titleMedium),
                  const SizedBox(height: 6),
                  Text(text),
                ],
            ],
          ),
        ),
      ),
    );
  }
}
