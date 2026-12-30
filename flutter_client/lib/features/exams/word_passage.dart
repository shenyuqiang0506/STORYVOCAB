import 'package:flutter/rendering.dart' show RenderAbstractViewport;
import 'package:material_ui/material_ui.dart';

import '../../app/theme.dart';
import 'exam_models.dart';

/// 按原始题号查找所选字母对应的文本。复练卷可能只含原文中的部分题目。
class WordPassage extends StatefulWidget {
  WordPassage({
    super.key,
    required Section section,
    required this.current,
    required Map<String, String> answers,
    required this.follow,
    required bool fill,
  }) : passage = section.passage,
       words = {
         if (fill)
           for (final q in section.questions)
             if (section.options(q)[answers['${q.number}']]
                 case final String word)
               q.number: word,
       };

  final String passage;
  final int current;
  final bool follow;
  final Map<int, String> words;

  @override
  State<WordPassage> createState() => _WordPassageState();
}

class _WordPassageState extends State<WordPassage> {
  static final _blank = RegExp(r'【(\d+)】');
  final _target = GlobalKey();

  @override
  void initState() {
    super.initState();
    _reveal();
  }

  @override
  void didUpdateWidget(WordPassage oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.current != widget.current ||
        oldWidget.words[widget.current] != widget.words[widget.current]) {
      _reveal();
    }
  }

  void _reveal() {
    if (!widget.follow) return;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      final target = _target.currentContext;
      if (!mounted || target == null) return;
      final render = target.findRenderObject();
      if (render == null) return;
      final viewport = RenderAbstractViewport.of(render);
      final offset = Scrollable.of(target).position.pixels;
      // 空位已在阅读区内时保留上下文，改选不反复移动原文。
      if (offset >= viewport.getOffsetToReveal(render, 1).offset + 8 &&
          offset <= viewport.getOffsetToReveal(render, 0).offset - 8) {
        return;
      }
      Scrollable.ensureVisible(target, alignment: .45);
    });
  }

  @override
  Widget build(BuildContext context) {
    final passage = widget.passage;
    final spans = <InlineSpan>[];
    var from = 0;
    var located = false;
    for (final match in _blank.allMatches(passage)) {
      final number = int.tryParse(match[1]!);
      final active = number == widget.current;
      final word = widget.words[number];
      if (!active && (word == null || word.isEmpty)) continue;
      final filled = word != null && word.isNotEmpty;
      spans.add(TextSpan(text: passage.substring(from, match.start)));
      spans.add(
        WidgetSpan(
          alignment: PlaceholderAlignment.baseline,
          baseline: TextBaseline.alphabetic,
          child: KeyedSubtree(
            key: active && !located ? _target : null,
            child: Text(
              filled ? word : match[0]!,
              key: ValueKey('exam-blank-$number'),
              semanticsLabel: filled ? '第 $number 空，$word' : '第 $number 空',
              textScaler: TextScaler.noScaling,
              style: readingStyle.copyWith(
                fontSize: 18,
                height: 1.3,
                fontWeight: FontWeight.w600,
                color: active ? AppColors.ink : AppColors.green,
                backgroundColor: active ? AppColors.highlight : AppColors.tint,
              ),
            ),
          ),
        ),
      );
      located |= active;
      from = match.end;
    }
    spans.add(TextSpan(text: passage.substring(from)));
    return Text.rich(
      TextSpan(children: spans),
      style: readingStyle.copyWith(fontSize: 18, height: 1.65),
    );
  }
}
