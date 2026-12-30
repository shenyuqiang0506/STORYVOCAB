import 'dart:math' as math;

import 'package:material_ui/material_ui.dart';

import '../../app/theme.dart';
import '../../core/models/study_goal.dart';
import '../../core/storage/study_draft_store.dart';
import '../../core/utils/word_utils.dart';
import '../learning/flash_page.dart';
import '../learning/learning_scope.dart';
import '../story/story.dart';
import '../story/story_api.dart';
import '../story/story_page.dart';
import 'data/study_api.dart';
import 'data/today.dart';
import 'study_desk_controller.dart';

/// 每项单独加载和重试，选词变化不会重新请求首页。
class TodayPanel extends StatefulWidget {
  const TodayPanel({
    super.key,
    required this.api,
    required this.desk,
    required this.stories,
    required this.drafts,
    required this.child,
    required this.today,
    required this.reload,
    required this.history,
  });
  final StudyApi api;
  final StudyDeskController desk;
  final StoryApi stories;
  final StudyDraftStore drafts;
  final Widget child;
  final DateTime today;
  final VoidCallback reload;
  final Future<void> Function() history;
  @override
  State<TodayPanel> createState() => _TodayPanelState();
}

class _TodayPanelState extends State<TodayPanel> {
  bool _expanded = false;
  String? _opening;
  StudyDeskController get desk => widget.desk;

  Future<void> _story(StorySummary item) async {
    if (_opening != null) return;
    setState(() => _opening = item.id);
    try {
      final story = await widget.stories.fetchStory(item.id);
      if (!mounted || ModalRoute.isCurrentOf(context) != true) return;
      final page = StoryPage(
        story: story,
        api: widget.stories,
        scope: desk.scope,
        drafts: widget.drafts,
      );
      await Navigator.push<void>(
        context,
        MaterialPageRoute(builder: (_) => page),
      );
      if (mounted) widget.reload();
    } catch (e) {
      if (mounted) notifyLearner(context, learningError(e));
    } finally {
      if (mounted) setState(() => _opening = null);
    }
  }

  Future<void> _flash() async {
    await Navigator.push<void>(
      context,
      MaterialPageRoute(builder: (_) => const FlashPage()),
    );
    if (mounted) widget.reload();
  }

  Widget _progress(MemoProgress p) {
    final total = p.total;
    if (p.date != dayKey(widget.today)) return const Text('今日进度尚未更新');
    final snapshot = desk.snapshot;
    return Padding(
      padding: const EdgeInsets.only(bottom: 18),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Wrap(
            alignment: WrapAlignment.spaceBetween,
            spacing: 12,
            children: [
              Text(
                p.fixture ? '模拟进度' : '墨墨今日进度',
                style: Theme.of(context).textTheme.titleMedium,
              ),
              Text(
                '${p.finished}${total == null ? '' : ' / $total'} 词 · ${p.elapsed}',
              ),
            ],
          ),
          const SizedBox(height: 8),
          if (total != null)
            LinearProgressIndicator(
              value: p.finished / total,
              semanticsLabel: '墨墨今日完成进度',
              minHeight: 6,
            )
          else
            const Text('今日计划数暂不可用', style: TextStyle(color: AppColors.muted)),
          if (snapshot != null &&
              snapshot.studyDate == p.date &&
              snapshot.syncedAt != null &&
              p.finished > snapshot.items.length)
            Text(
              '当前已同步 ${snapshot.items.length} 词',
              style: Theme.of(context).textTheme.bodySmall,
            ),
        ],
      ),
    );
  }

  Widget _reviews(ReviewSummary r) {
    final counts = r.counts;
    const colors = [
      AppColors.red,
      AppColors.warning,
      Color(0xff679078),
      AppColors.green,
    ];
    final due = r.due;
    final selected = desk.selectedKeys;
    final pick = due
        .where(isSelectableWord)
        .where((w) => !selected.contains(normalizeWord(w)))
        .take(maxTargetWords - selected.length)
        .toList();
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Wrap(
          spacing: 12,
          crossAxisAlignment: WrapCrossAlignment.center,
          children: [
            Text(
              due.isEmpty ? '今日暂无待复练词' : '待复练 ${due.length} 词',
              style: Theme.of(context).textTheme.titleMedium,
            ),
            if (r.available > 0)
              TextButton.icon(
                onPressed: _flash,
                icon: const Icon(Icons.bolt),
                label: const Text('开始闪练'),
              )
            else if (pick.isNotEmpty)
              TextButton(
                onPressed: () => desk.addWords(pick),
                child: Text('选入 ${pick.length} 词'),
              ),
          ],
        ),
        if (due.isNotEmpty)
          Text(
            [
              ...due.take(3),
              if (due.length > 3) '+${due.length - 3}',
            ].join('    '),
            style: const TextStyle(
              fontFamily: AppText.readingFamily,
              fontSize: 18,
            ),
          )
        else if (r.next != null)
          Text('下次复练 ${r.next}'),
        if (r.total > 0) ...[
          const SizedBox(height: 22),
          Text(
            '词汇掌握度 · ${r.total} 词',
            style: Theme.of(context).textTheme.titleMedium,
          ),
          const SizedBox(height: 10),
          Row(
            children: [
              for (final (i, n) in counts.indexed)
                if (n > 0)
                  Expanded(
                    flex: n,
                    child: ColoredBox(
                      color: colors[i],
                      child: const SizedBox(height: 7),
                    ),
                  ),
            ],
          ),
          const SizedBox(height: 12),
          Wrap(
            spacing: 16,
            runSpacing: 8,
            children: [
              for (final (i, label) in ReviewSummary.labels.values.indexed)
                Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    ColoredBox(
                      color: colors[i],
                      child: const SizedBox.square(dimension: 8),
                    ),
                    const SizedBox(width: 6),
                    Text('$label ${counts[i]}'),
                  ],
                ),
            ],
          ),
        ] else
          const Text('完成练习后可查看词汇掌握度', style: TextStyle(color: AppColors.muted)),
      ],
    );
  }

  Widget _words(List<DifficultWord> words) {
    if (words.isEmpty) return const SizedBox.shrink();
    final selected = desk.selectedKeys;
    final batch = words
        .where((w) => !selected.contains(w.word))
        .take(math.min(10, maxTargetWords - selected.length))
        .map((w) => w.word)
        .toList();
    return Padding(
      padding: const EdgeInsets.only(top: 24),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Wrap(
            alignment: WrapAlignment.spaceBetween,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              Text('此前 7 天的难词', style: Theme.of(context).textTheme.titleMedium),
              if (batch.isNotEmpty)
                TextButton(
                  onPressed: () => desk.addWords(batch),
                  child: Text('选入前 ${batch.length} 词'),
                ),
            ],
          ),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              for (final w in words.take(_expanded ? words.length : 10))
                FilterChip(
                  selected: selected.contains(w.word),
                  onSelected:
                      selected.length >= maxTargetWords &&
                          !selected.contains(w.word)
                      ? null
                      : (_) => desk.toggleWord(w.word),
                  label: Column(
                    mainAxisSize: MainAxisSize.min,
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(w.word),
                      Text(
                        '${w.date.length == 10 ? w.date.substring(5) : w.date} · ${w.forgotten ? '忘记' : '模糊'}',
                        style: Theme.of(context).textTheme.bodySmall,
                      ),
                    ],
                  ),
                ),
            ],
          ),
          if (words.length > 10)
            TextButton(
              onPressed: () => setState(() => _expanded = !_expanded),
              child: Text(_expanded ? '收起' : '展开全部 ${words.length} 词'),
            ),
        ],
      ),
    );
  }

  Widget _recent(StoryList page) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      Wrap(
        alignment: WrapAlignment.spaceBetween,
        crossAxisAlignment: WrapCrossAlignment.center,
        children: [
          Text('最近练习', style: Theme.of(context).textTheme.titleMedium),
          TextButton(onPressed: widget.history, child: const Text('全部历史')),
        ],
      ),
      if (page.items.isEmpty)
        const Text('还没有练习记录', style: TextStyle(color: AppColors.muted)),
      for (final item in page.items.take(4))
        ListTile(
          contentPadding: EdgeInsets.zero,
          leading: Icon(
            item.source == 'import'
                ? Icons.description_outlined
                : Icons.menu_book_outlined,
          ),
          title: Text(item.title, maxLines: 2, overflow: TextOverflow.ellipsis),
          subtitle: Text(item.caption),
          onTap: _opening == null ? () => _story(item) : null,
          trailing: _opening == item.id
              ? const SizedBox.square(
                  dimension: 18,
                  child: CircularProgressIndicator(strokeWidth: 2),
                )
              : const Icon(Icons.chevron_right),
        ),
    ],
  );

  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      if (desk.connected) _Section('墨墨进度', widget.api.progress, _progress),
      widget.child,
      if (desk.connected) _Section('近期难词', widget.api.difficult, _words),
      const Padding(
        padding: EdgeInsets.symmetric(vertical: 22),
        child: Divider(height: 1),
      ),
      _Section('复练与掌握度', widget.api.reviews, _reviews),
      const SizedBox(height: 24),
      _Section<StoryList>('最近练习', () => widget.stories.history(1), _recent),
    ],
  );
}

class _Section<T> extends StatefulWidget {
  const _Section(this.name, this.load, this.content);
  final String name;
  final Future<T> Function() load;
  final Widget Function(T) content;
  @override
  State<_Section<T>> createState() => _SectionState<T>();
}

class _SectionState<T> extends State<_Section<T>> {
  late Future<T> _data = widget.load();
  @override
  Widget build(BuildContext context) => FutureBuilder<T>(
    future: _data,
    builder: (context, snapshot) {
      if (snapshot.hasError) {
        return Wrap(
          crossAxisAlignment: WrapCrossAlignment.center,
          children: [
            Text('${widget.name}加载失败'),
            TextButton(
              onPressed: () {
                final retry = widget.load();
                setState(() {
                  _data = retry;
                });
              },
              child: const Text('重试'),
            ),
          ],
        );
      }
      if (!snapshot.hasData) {
        return LinearProgressIndicator(semanticsLabel: '加载${widget.name}');
      }
      return widget.content(snapshot.requireData);
    },
  );
}
