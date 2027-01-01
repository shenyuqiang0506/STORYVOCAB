import 'package:material_ui/material_ui.dart';

import '../../app/theme.dart';
import '../../core/models/exam_target.dart';
import '../../core/models/study_goal.dart';
import '../study/data/study_api.dart';
import '../study/data/today.dart' show MemoProgress, ReviewSummary;
import '../study/exam_selection.dart';
import 'exam_word_index.dart';
import 'learning_models.dart';
import 'learning_scope.dart';
import 'word_sheet.dart';

class ReportPage extends StatefulWidget {
  const ReportPage({
    super.key,
    required this.study,
    required this.connected,
    this.target,
  });
  final StudyApi study;
  final bool connected;
  final ExamTarget? target;
  @override
  State<ReportPage> createState() => _ReportPageState();
}

class _ReportPageState extends State<ReportPage> {
  int _revision = 0;
  @override
  Widget build(BuildContext context) {
    final api = LearningScope.of(context).api;
    return Scaffold(
      appBar: AppBar(
        title: const Text('学习报告'),
        actions: [
          IconButton(
            tooltip: '刷新学习报告',
            onPressed: () => setState(() => _revision++),
            icon: const Icon(Icons.refresh),
          ),
        ],
      ),
      body: SafeArea(
        child: SingleChildScrollView(
          padding: const EdgeInsets.fromLTRB(24, 16, 24, 36),
          child: Column(
            key: ValueKey(_revision),
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              _Section<StudyReport>('近 30 天 · 墨墨首次反馈', api.report, _feedback),
              if (widget.connected)
                _Section<MemoProgress>('今日墨墨进度', widget.study.progress, _today),
              _Section<ReviewSummary>('累计掌握度', widget.study.reviews, _mastery),
            ],
          ),
        ),
      ),
    );
  }

  Widget _today(MemoProgress progress) {
    if (progress.date != dayKey(beijingDay())) return const Text('今天还没有同步进度');
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          '${progress.fixture ? '示例 · ' : ''}已完成 ${progress.finished}${progress.total == null ? '' : ' / ${progress.total}'}  ·  ${progress.elapsed}',
        ),
        if (progress.total != null && progress.total! > 0) ...[
          const SizedBox(height: 10),
          LinearProgressIndicator(
            value: progress.finished / progress.total!,
            minHeight: 8,
          ),
        ],
      ],
    );
  }

  Widget _mastery(ReviewSummary reviews) {
    if (reviews.total == 0) return const Text('还没有掌握度记录');
    final target = widget.target;
    const colors = [
      AppColors.red,
      AppColors.warning,
      AppColors.accentLine,
      AppColors.green,
    ];
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text('已练 ${reviews.total} 词  ·  到期 ${reviews.due.length} 词'),
        _Distribution([
          for (final (i, label) in ReviewSummary.labels.values.indexed)
            (label, reviews.counts[i], colors[i], null),
        ]),
        if (target != null && reviews.mastery != null)
          _Section<ExamWordIndex>('${target.goal}词表', ExamWordIndex.load, (
            index,
          ) {
            final selection = ExamSelection(index, target, reviews.mastery);
            final covered = selection.coverage!;
            final total = selection.pool.length;
            if (total == 0) return const Text('词表暂不可用');
            return Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  '已练 ${covered.practiced} / $total 词  ·  稳定掌握 ${covered.mastered} 词',
                ),
                const SizedBox(height: 10),
                LinearProgressIndicator(
                  value: covered.practiced / total,
                  minHeight: 8,
                ),
              ],
            );
          }),
      ],
    );
  }

  Widget _feedback(StudyReport report) {
    if (report.dates.isEmpty) return const Text('近 30 天还没有同步记录');
    final theme = Theme.of(context).textTheme;
    const blocks = {
      'FORGET': ('忘记', AppColors.red),
      'VAGUE': ('模糊', AppColors.warning),
      'FAMILIAR': ('认识', AppColors.green),
      'WELL_FAMILIAR': ('熟知', AppColors.accentLine),
      'CANCEL_WELL_FAMILIAR': ('取消熟知', AppColors.muted),
    };
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text('${report.samples} 次', style: theme.headlineLarge),
        Text('${report.range}（北京时间）', style: theme.bodySmall),
        Text(
          [
            '覆盖 ${report.dates.length} 天',
            if (report.missing > 0) '未分类 ${report.missing} 次，未计入占比',
          ].join('  ·  '),
          style: theme.bodySmall,
        ),
        if (report.samples > 0)
          _Distribution([
            for (final entry in report.counts.entries)
              if (entry.value > 0)
                (
                  blocks[entry.key]?.$1 ?? '其他',
                  entry.value,
                  blocks[entry.key]?.$2 ?? AppColors.muted,
                  report.percentage(entry.key),
                ),
          ]),
        if (report.difficult.isNotEmpty) ...[
          const SizedBox(height: 22),
          ExpansionTile(
            tilePadding: EdgeInsets.zero,
            title: Text('高频难词', style: theme.titleMedium),
            initiallyExpanded: report.difficult.length <= 3,
            children: [
              for (final word in report.difficult)
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  onTap: () => showWordSheet(context, word.word),
                  title: Text(word.word, style: readingStyle),
                  subtitle: Text(
                    '记录 ${word.days} 天  ·  忘记 ${word.forget} 次  ·  模糊 ${word.vague} 次',
                  ),
                  trailing: const Icon(Icons.chevron_right),
                ),
            ],
          ),
        ],
      ],
    );
  }
}

class _Distribution extends StatelessWidget {
  const _Distribution(this.items);
  final List<(String, int, Color, String?)> items;
  @override
  Widget build(BuildContext context) => Column(
    children: [
      const SizedBox(height: 18),
      SizedBox(
        height: 12,
        child: Row(
          children: [
            for (final (_, count, color, _) in items)
              if (count > 0)
                Expanded(
                  flex: count,
                  child: ColoredBox(
                    color: color,
                    child: const SizedBox.expand(),
                  ),
                ),
          ],
        ),
      ),
      const SizedBox(height: 8),
      for (final (label, count, color, ratio) in items)
        Padding(
          padding: const EdgeInsets.symmetric(vertical: 4),
          child: Row(
            children: [
              ColoredBox(
                color: color,
                child: const SizedBox.square(dimension: 10),
              ),
              const SizedBox(width: 10),
              Expanded(child: Text(label)),
              Text('$count'),
              if (ratio != null)
                SizedBox(
                  width: 86,
                  child: Text(ratio, textAlign: TextAlign.right),
                ),
            ],
          ),
        ),
    ],
  );
}

class _Section<T extends Object> extends StatefulWidget {
  const _Section(this.title, this.fetch, this.content);
  final String title;
  final Future<T> Function() fetch;
  final Widget Function(T) content;
  @override
  State<_Section<T>> createState() => _SectionState<T>();
}

class _SectionState<T extends Object> extends State<_Section<T>> {
  late Future<T> _request = widget.fetch();
  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(bottom: 28),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text(widget.title, style: Theme.of(context).textTheme.titleMedium),
        const SizedBox(height: 10),
        FutureBuilder<T>(
          future: _request,
          builder: (context, snapshot) {
            if (snapshot.connectionState != ConnectionState.done) {
              return const LinearProgressIndicator();
            }
            if (snapshot.hasError) {
              return LoadProblem(
                snapshot.error!,
                () => setState(() {
                  _request = widget.fetch();
                }),
              );
            }
            return widget.content(snapshot.requireData);
          },
        ),
      ],
    ),
  );
}
