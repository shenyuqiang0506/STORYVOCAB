import 'package:material_ui/material_ui.dart';

import '../../app/theme.dart';
import '../../core/network/api_exception.dart';
import '../../core/storage/study_draft_store.dart';
import '../learning/learning_scope.dart';
import '../learning/translation_page.dart';
import '../importing/import_page.dart';
import '../practice/practice_history_page.dart';
import 'story_api.dart';
import 'story.dart';
import 'story_page.dart';

class HistoryPage extends StatefulWidget {
  const HistoryPage({
    super.key,
    required this.api,
    required this.drafts,
    required this.scope,
    this.onDeleted,
    this.translation = false,
  });
  final StoryApi api;
  final StudyDraftStore drafts;
  final String scope;
  final ValueChanged<String>? onDeleted;
  final bool translation;

  @override
  State<HistoryPage> createState() => _HistoryPageState();
}

class _HistoryPageState extends State<HistoryPage> {
  final _items = <StorySummary>[];
  int _page = 0;
  bool _more = true;
  bool _loading = false;
  String? _opening;
  bool _deleting = false;
  final _deleted = <String>{};
  String? _error;
  bool _refreshFailed = false;
  final _scroll = ScrollController();
  final _refresh = GlobalKey<RefreshIndicatorState>();

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _scroll.dispose();
    super.dispose();
  }

  Future<void> _load({bool refresh = false}) async {
    if (_loading || _opening != null || _deleting) return;
    setState(() {
      _loading = true;
      _error = null;
      _refreshFailed = false;
    });
    final page = refresh ? 1 : _page + 1;
    try {
      final data = await widget.api.history(page);
      if (!mounted) return;
      if (refresh) {
        _items.clear();
        if (_scroll.hasClients && _scroll.offset > 0) _scroll.jumpTo(0);
      }
      final ids = _items.map((i) => i.id).toSet();
      _items.addAll(
        data.items.where((i) => !_deleted.contains(i.id) && ids.add(i.id)),
      );
      _page = page;
      _more = data.hasMore;
    } catch (e) {
      _refreshFailed = refresh && _items.isNotEmpty;
      _error = e is ApiException ? e.message : '未能加载练习历史。';
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _delete(StorySummary entry) async {
    if (_loading || _opening != null || _deleting) return;
    final removeCopy = LearningScope.maybeOf(context)?.library
        ?.removalFor(entry.id);
    final drafts = widget.drafts;
    final scope = widget.scope;
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('永久删除这篇短文？'),
        scrollable: true,
        content: Text('「${entry.title}」及其练习成绩、相关训练记录、本机作答和离线副本将被删除，无法恢复。'),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: const Text('取消'),
          ),
          TextButton(
            onPressed: () => Navigator.pop(context, true),
            child: const Text('永久删除', style: TextStyle(color: AppColors.red)),
          ),
        ],
      ),
    );
    if (!mounted || confirmed != true || _deleting) return;
    setState(() => _deleting = true);
    try {
      await widget.api.deleteStory(entry.id);
    } catch (error) {
      if (mounted) {
        setState(() => _deleting = false);
        notifyLearner(
          context,
          error is ApiException && !error.isNetwork
              ? error.message
              : '未确认删除结果，请刷新历史记录。',
        );
      }
      return;
    }
    _deleted.add(entry.id);
    _items.removeWhere((item) => item.id == entry.id);
    if (mounted) widget.onDeleted?.call(entry.id);
    Future<void> clean() async {
      try {
        await Future.wait([
          drafts.clearStoryDrafts(scope, entry.id),
          if (removeCopy != null) removeCopy(),
        ]);
      } catch (_) {
        if (mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(
              content: const Text('短文已删除，本机数据未完全清除。'),
              action: SnackBarAction(
                label: '重试清理',
                onPressed: () {
                  if (mounted) clean();
                },
              ),
            ),
          );
        }
      }
    }

    await clean();
    if (!mounted) return;
    setState(() => _deleting = false);
    // 删除会改变后续页偏移，重新从第一页取数，避免跳过下一页首条。
    if (_more || _page > 1) await _load(refresh: true);
  }

  Widget _translate(Story story) =>
      TranslationPage(story: story, scope: widget.scope, drafts: widget.drafts);

  void _import() {
    Navigator.push<void>(
      context,
      MaterialPageRoute(
        builder: (_) => ImportPage(
          selection: const [],
          quick: true,
          scope: widget.scope,
          storyApi: widget.api,
          drafts: widget.drafts,
          openImported: _translate,
          onStoryClosed: () {
            if (mounted) _load(refresh: true);
          },
        ),
      ),
    );
  }

  Future<void> _open(StorySummary entry, {bool rounds = false}) async {
    if (_opening != null ||
        _loading ||
        _deleting ||
        _deleted.contains(entry.id)) {
      return;
    }
    setState(() => _opening = entry.id);
    try {
      final story = await widget.api.fetchStory(entry.id);
      if (!mounted || ModalRoute.isCurrentOf(context) != true) return;
      await Navigator.push<void>(
        context,
        MaterialPageRoute(
          builder: (_) => widget.translation
              ? _translate(story)
              : rounds
              ? PracticeHistoryPage(
                  story: story,
                  api: widget.api,
                  scope: widget.scope,
                  drafts: widget.drafts,
                )
              : StoryPage(
                  story: story,
                  api: widget.api,
                  scope: widget.scope,
                  drafts: widget.drafts,
                ),
        ),
      );
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(e is ApiException ? e.message : '打开短文失败，请重试。'),
            action: SnackBarAction(
              label: '重试',
              onPressed: () {
                if (mounted && ModalRoute.isCurrentOf(context) == true) {
                  _open(entry, rounds: rounds);
                }
              },
            ),
          ),
        );
      }
    } finally {
      if (mounted) setState(() => _opening = null);
    }
  }

  @override
  Widget build(BuildContext context) {
    final busy = _loading || _opening != null || _deleting;
    return PopScope(
      canPop: !_deleting,
      child: Scaffold(
        appBar: AppBar(
          title: Text(widget.translation ? '写作翻译' : '练习历史'),
          actions: [
            IconButton(
              tooltip: '刷新历史',
              icon: const Icon(Icons.refresh),
              onPressed: busy ? null : () => _refresh.currentState?.show(),
            ),
          ],
        ),
        body: SafeArea(
          child: RefreshIndicator(
            key: _refresh,
            onRefresh: () => _load(refresh: true),
            child: CustomScrollView(
              controller: _scroll,
              physics: const AlwaysScrollableScrollPhysics(),
              slivers: [
                if (widget.translation)
                  SliverToBoxAdapter(
                    child: Padding(
                      padding: const EdgeInsets.fromLTRB(24, 14, 24, 4),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          ElevatedButton.icon(
                            onPressed: _opening == null ? _import : null,
                            icon: const Icon(Icons.add),
                            label: const Text('导入双语短文'),
                          ),
                          const SizedBox(height: 28),
                          Text(
                            '最近练习',
                            style: Theme.of(context).textTheme.titleMedium,
                          ),
                        ],
                      ),
                    ),
                  ),
                if (_deleting)
                  const SliverToBoxAdapter(
                    child: LinearProgressIndicator(minHeight: 2),
                  ),
                if (_refreshFailed)
                  SliverToBoxAdapter(child: _retry(refresh: true)),
                if (_items.isEmpty)
                  SliverFillRemaining(
                    hasScrollBody: false,
                    child: Center(
                      child: _loading
                          ? _progress()
                          : _error != null
                          ? _retry(refresh: true)
                          : const Text(
                              '暂无练习记录',
                              style: TextStyle(color: AppColors.muted),
                            ),
                    ),
                  )
                else ...[
                  SliverPadding(
                    padding: const EdgeInsets.only(left: 24, right: 12),
                    sliver: SliverList.separated(
                      itemCount: _items.length,
                      separatorBuilder: (_, _) => const Divider(),
                      itemBuilder: (context, index) =>
                          _row(_items[index], busy),
                    ),
                  ),
                  if (_more)
                    SliverToBoxAdapter(
                      child: Padding(
                        padding: const EdgeInsets.symmetric(vertical: 12),
                        child: _loading
                            ? _progress()
                            : _error != null && !_refreshFailed
                            ? _retry(refresh: false)
                            : TextButton(
                                onPressed: busy ? null : _load,
                                child: const Text('加载更多'),
                              ),
                      ),
                    ),
                ],
              ],
            ),
          ),
        ),
      ),
    );
  }

  Widget _progress() => const Center(
    child: SizedBox.square(
      dimension: 22,
      child: CircularProgressIndicator(
        strokeWidth: 2,
        semanticsLabel: '加载练习历史',
      ),
    ),
  );

  Widget _retry({required bool refresh}) => Padding(
    padding: const EdgeInsets.fromLTRB(24, 14, 24, 4),
    child: Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        Semantics(
          liveRegion: true,
          child: Text(_error!, style: const TextStyle(color: AppColors.red)),
        ),
        TextButton(
          onPressed: () => _load(refresh: refresh),
          child: const Text('重试'),
        ),
      ],
    ),
  );

  Widget _row(StorySummary item, bool busy) {
    final resume = widget.translation
        ? widget.drafts
              .practiceKeys(widget.scope)
              .any((key) => key.startsWith('translation:${item.id}:'))
        : widget.drafts.readPractice(widget.scope, item.id) != null ||
              widget.drafts.savedBlanks(widget.scope, item.id).isNotEmpty;
    return ListTile(
      key: ValueKey('history-${item.id}'),
      contentPadding: const EdgeInsets.symmetric(vertical: 8),
      horizontalTitleGap: 4,
      onTap: busy ? null : () => _open(item),
      title: Text(
        item.title,
        maxLines: 2,
        overflow: TextOverflow.ellipsis,
        style: readingStyle.copyWith(height: 1.35),
      ),
      subtitle: Text(
        [
          if (resume) widget.translation ? '继续自译' : '作答中',
          item.caption,
        ].join(' · '),
        style: TextStyle(
          color: resume ? AppColors.green : AppColors.muted,
          height: 1.7,
        ),
      ),
      trailing: _opening == item.id
          ? const SizedBox.square(
              dimension: 48,
              child: Center(
                child: SizedBox.square(
                  dimension: 20,
                  child: CircularProgressIndicator(
                    strokeWidth: 2,
                    semanticsLabel: '正在打开短文',
                  ),
                ),
              ),
            )
          : widget.translation
          ? const Icon(Icons.chevron_right)
          : PopupMenuButton<String>(
              tooltip: '更多操作 · ${item.title}',
              enabled: !busy,
              icon: const Icon(Icons.more_horiz),
              onSelected: (action) {
                if (action == 'rounds') {
                  _open(item, rounds: true);
                } else if (action == 'delete') {
                  _delete(item);
                }
              },
              itemBuilder: (_) => const [
                PopupMenuItem(value: 'rounds', child: Text('练习记录')),
                PopupMenuItem(
                  value: 'delete',
                  child: Text('删除短文', style: TextStyle(color: AppColors.red)),
                ),
              ],
            ),
    );
  }
}
