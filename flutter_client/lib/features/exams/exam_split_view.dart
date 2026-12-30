import 'package:material_ui/material_ui.dart';

import '../../app/theme.dart';

/// 保留同一篇原文的阅读位置，每次换题只重置下栏。
class ExamSplitView extends StatefulWidget {
  const ExamSplitView({
    super.key,
    required this.passage,
    required this.question,
    required this.number,
    required this.wordChoices,
  });

  final Widget passage, question;
  final int number;
  final bool wordChoices;

  @override
  State<ExamSplitView> createState() => _ExamSplitViewState();
}

class _ExamSplitViewState extends State<ExamSplitView> {
  double? _fraction;

  @override
  Widget build(BuildContext context) => LayoutBuilder(
    builder: (context, constraints) {
      final handle = constraints.maxHeight < 260 ? 24.0 : 36.0;
      final space = (constraints.maxHeight - handle).clamp(
        1.0,
        double.infinity,
      );
      final initial = widget.wordChoices
          ? (1 - 184 / space).clamp(.46, .66)
          : .52;
      final fraction = _fraction ?? initial;
      final minimum = (104 / space).clamp(.25, .42);
      final current = fraction.clamp(minimum, 1 - minimum);
      void move(double delta) {
        setState(
          () => _fraction = (current + delta).clamp(minimum, 1 - minimum),
        );
      }

      return Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          ConstrainedBox(
            constraints: BoxConstraints(maxHeight: space * current),
            child: SingleChildScrollView(
              key: const ValueKey('exam-passage'),
              primary: false,
              padding: const EdgeInsets.fromLTRB(20, 12, 20, 8),
              child: widget.passage,
            ),
          ),
          Semantics(
            label: '调整原文高度',
            value: '${(current * 100).round()}%',
            increasedValue:
                '${((current + .1).clamp(minimum, 1 - minimum) * 100).round()}%',
            decreasedValue:
                '${((current - .1).clamp(minimum, 1 - minimum) * 100).round()}%',
            onIncrease: () => move(.1),
            onDecrease: () => move(-.1),
            child: GestureDetector(
              key: const ValueKey('exam-divider'),
              behavior: HitTestBehavior.opaque,
              onVerticalDragUpdate: (event) => move(event.delta.dy / space),
              onDoubleTap: () => setState(() => _fraction = null),
              child: SizedBox(
                height: handle,
                child: Row(
                  children: [
                    const Expanded(child: Divider(height: 1)),
                    Container(
                      height: 4,
                      width: 40,
                      margin: const EdgeInsets.symmetric(horizontal: 10),
                      decoration: BoxDecoration(
                        color: AppColors.fieldLine,
                        borderRadius: BorderRadius.circular(2),
                      ),
                    ),
                    const Expanded(child: Divider(height: 1)),
                  ],
                ),
              ),
            ),
          ),
          Expanded(
            child: SingleChildScrollView(
              key: ValueKey('exam-question-${widget.number}'),
              primary: false,
              padding: const EdgeInsets.fromLTRB(20, 0, 20, 12),
              child: widget.question,
            ),
          ),
        ],
      );
    },
  );
}
