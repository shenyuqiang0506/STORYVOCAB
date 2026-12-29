import 'package:material_ui/material_ui.dart';

import '../../app/theme.dart';
import 'learning_models.dart';
import 'learning_scope.dart';
import 'word_sheet.dart';

class ReportPage extends StatefulWidget {
  const ReportPage({super.key});
  @override
  State<ReportPage> createState() => _ReportPageState();
}

class _ReportPageState extends State<ReportPage> {
  Future<StudyReport>? _request;
  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _request ??= LearningScope.of(context).api.report();
  }

  void _refresh() =>
      setState(() => _request = LearningScope.of(context).api.report());

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(
      title: const Text('学习报告'),
      actions: [
        IconButton(
          tooltip: '刷新学习报告',
          onPressed: _refresh,
          icon: const Icon(Icons.refresh),
        ),
      ],
    ),
    body: SafeArea(
      child: FutureBuilder<StudyReport>(
        future: _request,
        builder: (context, snapshot) {
          if (snapshot.hasError) return LoadProblem(snapshot.error!, _refresh);
          final report = snapshot.data;
          if (report == null ||
              snapshot.connectionState == ConnectionState.waiting) {
            return const Center(child: CircularProgressIndicator());
          }
          if (report.dates.isEmpty) {
            return const Center(child: Text('近 30 天还没有同步记录'));
          }
          final theme = Theme.of(context).textTheme;
          final blocks = [
            ('FORGET', '忘记', AppColors.red),
            ('VAGUE', '模糊', AppColors.warning),
            ('FAMILIAR', '认识', AppColors.green),
            ('WELL_FAMILIAR', '熟知', AppColors.accentLine),
            ('CANCEL_WELL_FAMILIAR', '取消熟知', AppColors.muted),
          ];
          return ListView(
            padding: const EdgeInsets.fromLTRB(24, 16, 24, 36),
            children: [
              Text('近 30 天 · 首次反馈', style: theme.bodyMedium),
              const SizedBox(height: 8),
              Text('${report.samples} 次', style: theme.headlineLarge),
              Text(
                '覆盖 ${report.dates.length} 天  ·  未反馈 ${report.missing} 次',
                style: theme.bodySmall,
              ),
              if (report.samples > 0) ...[
                const SizedBox(height: 20),
                SizedBox(
                  height: 14,
                  child: Row(
                    children: [
                      for (final (code, _, color) in blocks)
                        if ((report.counts[code] ?? 0) > 0)
                          Expanded(
                            flex: report.counts[code]!,
                            child: ColoredBox(
                              color: color,
                              child: const SizedBox.expand(),
                            ),
                          ),
                    ],
                  ),
                ),
                const SizedBox(height: 14),
                Wrap(
                  spacing: 18,
                  runSpacing: 8,
                  children: [
                    for (final (code, label, color) in blocks)
                      if ((report.counts[code] ?? 0) > 0)
                        Text(
                          '$label ${report.counts[code]}',
                          style: TextStyle(
                            color: color == AppColors.accentLine
                                ? AppColors.ink
                                : color,
                          ),
                        ),
                  ],
                ),
              ],
              const SizedBox(height: 36),
              Text('高频难词', style: theme.titleLarge),
              const SizedBox(height: 12),
              if (report.difficult.isEmpty) const Text('这段时间没有忘记或模糊的词'),
              for (final word in report.difficult) ...[
                const Divider(),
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
            ],
          );
        },
      ),
    ),
  );
}
