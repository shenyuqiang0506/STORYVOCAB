import 'package:material_ui/material_ui.dart';

import '../../app/theme.dart';
import '../study/data/study_models.dart';
import '../study/data/today.dart' show ReviewSummary;
import 'learning_models.dart';
import 'learning_scope.dart';

class WordHistory extends StatefulWidget {
  const WordHistory(this.word, this.headword, {super.key});
  final String word, headword;
  @override
  State<WordHistory> createState() => _WordHistoryState();
}

class _WordHistoryState extends State<WordHistory> {
  bool _busy = false;
  Object? _error;
  MemoStudyHistory? _history;

  Future<void> _load() async {
    if (_busy) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      _history = await LearningScope.of(context).api
          .studyRecords(widget.word, widget.headword);
    } catch (e) {
      _error = e;
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  String _feedback(String response) {
    final label = StudyItem.responseLabel(response);
    return label.isEmpty ? '未知反馈' : label;
  }

  Widget _line(String title, String value) => Padding(
    padding: const EdgeInsets.only(top: 5),
    child: Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(title, style: const TextStyle(color: AppColors.muted)),
        const SizedBox(width: 12),
        Expanded(child: Text(value, textAlign: TextAlign.end)),
      ],
    ),
  );

  @override
  Widget build(BuildContext context) {
    final data = _history;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (data == null) ...[
          TextButton.icon(
            onPressed: _busy ? null : _load,
            icon: const Icon(Icons.history, size: 19),
            label: Text(
              _busy
                  ? '查询中…'
                  : _error != null
                  ? '重试查询'
                  : '查看墨墨学习记录',
            ),
          ),
          if (_error != null)
            Text(
              learningError(_error!),
              style: const TextStyle(color: AppColors.red),
            ),
        ] else ...[
          const Divider(height: 30),
          Text(
            data.fixture ? '模拟墨墨学习记录' : '墨墨学习记录',
            style: Theme.of(context).textTheme.titleMedium,
          ),
          if (data.records.isEmpty) const Text('暂无学习记录'),
          for (final item in data.records) ...[
            const SizedBox(height: 12),
            Text(
              '${item.word} · 学习 ${item.times} 次',
              style: const TextStyle(fontWeight: FontWeight.w600),
            ),
            _line('加入墨墨', item.added),
            _line('首次学习', item.first.isEmpty ? '暂无记录' : item.first),
            _line(
              '上次学习',
              [
                item.last.isEmpty
                    ? (item.times > 0 ? '日期未知' : '暂无记录')
                    : item.last,
                if (item.response.isNotEmpty) _feedback(item.response),
              ].join(' · '),
            ),
            _line('下次学习', item.next.isEmpty ? '暂无安排' : item.next),
          ],
          if (data.feedback.isNotEmpty)
            ExpansionTile(
              tilePadding: EdgeInsets.zero,
              title: const Text('近 30 天首次反馈'),
              children: [
                for (final day in data.feedback)
                  _line(day.date, '${day.word} · ${_feedback(day.response)}'),
              ],
            ),
        ],
      ],
    );
  }
}

class MasteryLine extends StatelessWidget {
  const MasteryLine(this.data, {super.key, this.compact = false});
  final Mastery data;
  final bool compact;
  @override
  Widget build(BuildContext context) {
    final label = ReviewSummary.labels[data.level];
    return Wrap(
      spacing: 10,
      runSpacing: 4,
      crossAxisAlignment: WrapCrossAlignment.center,
      children: [
        if (label != null)
          Text(
            label,
            style: TextStyle(
              fontSize: 13,
              color: data.level == 'struggling'
                  ? AppColors.warning
                  : AppColors.green,
              fontWeight: FontWeight.w600,
            ),
          ),
        if (data.total > 0)
          Text(
            '答对 ${data.correct} · 答错 ${data.wrong}',
            style: Theme.of(context).textTheme.bodySmall,
          ),
        if (!compact && data.total > 0)
          Text(
            '正确率 ${(100 * data.correct / data.total).round()}%',
            style: Theme.of(context).textTheme.bodySmall,
          ),
        if (data.schedule.isNotEmpty)
          Text(
            data.schedule,
            style: TextStyle(
              fontSize: 13,
              color: data.due ? AppColors.warning : AppColors.muted,
            ),
          ),
      ],
    );
  }
}
