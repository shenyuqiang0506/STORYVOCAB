import 'package:material_ui/material_ui.dart';

import '../../app/theme.dart';
import '../story/story.dart';
import 'practice.dart';

class AnswerReview extends StatelessWidget {
  const AnswerReview(this.story, this.item, {super.key});
  final Story story;
  final AnswerItem item;

  @override
  Widget build(BuildContext context) {
    final word = story.vocabulary[item.group - 1];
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
}
