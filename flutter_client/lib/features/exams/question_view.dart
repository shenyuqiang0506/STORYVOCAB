import 'package:material_ui/material_ui.dart';

import '../../app/theme.dart';
import '../learning/learning_models.dart';
import 'exam_models.dart';
import 'exam_widgets.dart';

class QuestionView extends StatelessWidget {
  const QuestionView({
    super.key,
    required this.sheet,
    required this.index,
    required this.answers,
    this.onAnswer,
    this.correct,
    this.solution,
    this.locked = false,
  });
  final Sheet sheet;
  final int index;
  final Map<String, String> answers;
  final ValueChanged<String>? onAnswer;
  final String? correct;
  final Map? solution;
  final bool locked;

  @override
  Widget build(BuildContext context) {
    final loc = sheet.questions[index];
    final s = sheet.sections[loc.section];
    final q = loc.question;
    final answer = answers['${q.number}'] ?? '';
    final review = onAnswer == null;
    final image = sheet.images[q.number];
    final text = Theme.of(context).textTheme;
    final evidence = field(solution?['evidence']);
    final marker = s.kind == 'matching'
        ? '(${q.number})'
        : s.kind == 'longMatch' && correct != null
        ? '[$correct]'
        : '【${q.number}】';
    final paragraphs = s.passage.split(RegExp(r'\n(?=\[[A-Z]\])'));
    final passages = {
      if (s.kind == 'longMatch')
        for (final part in paragraphs)
          if (RegExp(r'^\[[A-Z]\]').hasMatch(part))
            part[1]: part.substring(3).trim(),
    };
    final options = s.options(q);
    final used = {
      for (final item in s.questions)
        if (item != q && answers.containsKey('${item.number}'))
          answers['${item.number}']!: item.number,
    };
    return SingleChildScrollView(
      padding: const EdgeInsets.fromLTRB(20, 18, 20, 24),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(s.title, style: text.titleMedium),
          if (s.passage.isNotEmpty) ...[
            const SizedBox(height: 10),
            _Passage(
              s.passage,
              highlight: evidence.isNotEmpty && s.passage.contains(evidence)
                  ? evidence
                  : marker,
              expand: s.written || s.kind == 'cloze' || s.kind == 'bank',
            ),
          ],
          if (s.order.isNotEmpty)
            Padding(
              padding: const EdgeInsets.only(top: 12),
              child: Wrap(
                spacing: 8,
                runSpacing: 8,
                children: [
                  for (final slot in s.order)
                    Text(
                      slot is String ? slot : answers['$slot'] ?? '[$slot]',
                      style: text.titleMedium?.copyWith(
                        color: slot == q.number
                            ? AppColors.green
                            : AppColors.muted,
                        decoration: slot == q.number
                            ? TextDecoration.underline
                            : null,
                      ),
                    ),
                ],
              ),
            ),
          const Divider(height: 32),
          Text(q.name, style: text.titleMedium),
          if (image != null)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 14),
              child: ExamImage(image),
            ),
          if (q.stem.isNotEmpty)
            Padding(
              padding: const EdgeInsets.only(top: 6),
              child: Text(
                q.stem,
                style: readingStyle.copyWith(fontSize: 18, height: 1.55),
              ),
            ),
          const SizedBox(height: 16),
          if (s.written) ...[
            if (!review)
              TextFormField(
                initialValue: answer,
                onTapOutside: (_) => FocusScope.of(context).unfocus(),
                readOnly: locked,
                onChanged: onAnswer,
                minLines: 5,
                maxLines: null,
                maxLength: 5000,
                decoration: InputDecoration(
                  hintText: s.kind == 'writing' ? '写下英文短文' : '输入译文',
                ),
              )
            else
              Text(
                answer.trim().isEmpty ? '未作答' : answer,
                style: readingStyle.copyWith(fontSize: 18),
              ),
            Text('主观题 · 不自动判分', style: text.bodySmall),
            if (review && s.kind == 'translation') ...[
              const Divider(height: 30),
              Text('参考译文', style: text.titleMedium),
              Text(
                field(solution?['translation']).isEmpty
                    ? '本题未提供参考译文。'
                    : field(solution?['translation']),
              ),
            ],
          ] else ...[
            if (review) ...[
              Text(
                '${sheet.review != null
                    ? '最近错选'
                    : answer.isEmpty
                    ? '未答'
                    : '你的答案'} $answer    正确答案 $correct',
                style: text.titleMedium?.copyWith(
                  color: answer == correct ? AppColors.green : AppColors.red,
                ),
              ),
              if (solution != null) ...[
                if (field(solution?['explanation']).isNotEmpty)
                  Text(field(solution?['explanation'])),
                if (evidence.isNotEmpty)
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: 12),
                    child: Text(
                      '“$evidence”',
                      style: readingStyle.copyWith(fontSize: 17),
                    ),
                  ),
              ] else
                const Text('本题未提供详细解析。'),
              const SizedBox(height: 18),
            ],
            for (final e in options.entries) ...[
              _choice(
                e.key,
                passages[e.key] ?? (e.value == e.key ? '' : e.value),
                answer == e.key,
                s.order.contains(e.key),
                s.unique && !review ? used[e.key] : null,
              ),
              if (field(solution?['options']?[e.key]).isNotEmpty)
                Padding(
                  padding: const EdgeInsets.fromLTRB(12, 6, 12, 10),
                  child: Text(
                    field(solution?['options']?[e.key]),
                    style: text.bodySmall,
                  ),
                ),
              const Divider(),
            ],
          ],
        ],
      ),
    );
  }

  Widget _choice(
    String key,
    String label,
    bool selected,
    bool fixed,
    int? owner,
  ) {
    final right = correct == key;
    final wrong = selected && correct != null && !right;
    final color = wrong
        ? AppColors.red
        : right || selected
        ? AppColors.green
        : AppColors.muted;
    return Material(
      color: wrong
          ? AppColors.errorBg
          : right || selected
          ? AppColors.tint
          : Colors.transparent,
      child: InkWell(
        onTap: locked || fixed || onAnswer == null
            ? null
            : () => onAnswer!(key),
        child: Semantics(
          selected: selected,
          button: true,
          child: Padding(
            padding: const EdgeInsets.symmetric(vertical: 14, horizontal: 10),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                SizedBox(
                  width: 32,
                  child: Text(
                    key,
                    style: TextStyle(
                      fontSize: 17,
                      color: color,
                      fontWeight: FontWeight.bold,
                    ),
                  ),
                ),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      if (label.isNotEmpty)
                        Text(
                          label,
                          style: readingStyle.copyWith(
                            fontSize: 17,
                            height: 1.48,
                          ),
                        ),
                      if (fixed || owner != null)
                        Text(
                          fixed ? '题面已给定' : '第 $owner 题已选 · 点按调换',
                          style: const TextStyle(
                            color: AppColors.muted,
                            fontSize: 13,
                          ),
                        ),
                    ],
                  ),
                ),
                if (right || selected || fixed)
                  Icon(
                    fixed
                        ? Icons.lock_outline
                        : wrong
                        ? Icons.close
                        : Icons.check,
                    size: 20,
                    color: color,
                  ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _Passage extends StatelessWidget {
  const _Passage(this.passage, {required this.highlight, required this.expand});
  final String passage, highlight;
  final bool expand;

  @override
  Widget build(BuildContext context) {
    final at = passage.indexOf(highlight);
    final style = readingStyle.copyWith(fontSize: 18, height: 1.65);
    if (!expand && passage.length > 310) {
      return ExpansionTile(
        tilePadding: EdgeInsets.zero,
        shape: const Border(),
        title: Text(at < 0 ? '查看原文' : '查看原文依据'),
        subtitle: Text(
          passage,
          maxLines: 2,
          overflow: TextOverflow.ellipsis,
          style: style,
        ),
        children: [_body(style, at)],
      );
    }
    return _body(style, at);
  }

  Widget _body(TextStyle style, int at) => at < 0
      ? Text(passage, style: style)
      : Text.rich(
          TextSpan(
            children: [
              TextSpan(text: passage.substring(0, at)),
              TextSpan(
                text: highlight,
                style: const TextStyle(
                  backgroundColor: AppColors.highlight,
                  fontWeight: FontWeight.w600,
                ),
              ),
              TextSpan(text: passage.substring(at + highlight.length)),
            ],
          ),
          style: style,
        );
}
