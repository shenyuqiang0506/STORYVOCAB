import 'package:material_ui/material_ui.dart';

import '../../app/theme.dart';
import '../../core/network/api_exception.dart';
import '../../core/storage/study_draft_store.dart';
import 'story_api.dart';
import 'story.dart';
import 'story_page.dart';

class HistoryPage extends StatefulWidget {
  const HistoryPage({
    super.key,
    required this.api,
    required this.drafts,
    required this.scope,
  });
  final StoryApi api;
  final StudyDraftStore drafts;
  final String scope;

  @override
  State<HistoryPage> createState() => _HistoryPageState();
}

class _HistoryPageState extends State<HistoryPage> {
  final _items = <StorySummary>[];
  int _page = 0;
  bool _more = true;
  bool _loading = false;
  String? _opening;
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
    if (_loading || _opening != null) return;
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
      _items.addAll(data.items.where((i) => ids.add(i.id)));
      _page = page;
      _more = data.hasMore;
    } catch (e) {
      _refreshFailed = refresh && _items.isNotEmpty;
      _error = e is ApiException ? e.message : '未能加载练习历史。';
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _open(StorySummary entry) async {
    if (_opening != null || _loading) return;
    setState(() => _opening = entry.id);
    try {
      final story = await widget.api.fetchStory(entry.id);
      if (!mounted || ModalRoute.isCurrentOf(context) != true) return;
      await Navigator.push<void>(
        context,
        MaterialPageRoute(
          builder: (_) => StoryPage(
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
                  _open(entry);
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
    final busy = _loading || _opening != null;
    return Scaffold(
      appBar: AppBar(
        title: const Text('练习历史'),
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
                  padding: const EdgeInsets.symmetric(horizontal: 24),
                  sliver: SliverList.separated(
                    itemCount: _items.length,
                    separatorBuilder: (_, _) => const Divider(),
                    itemBuilder: (context, index) => _row(_items[index], busy),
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
    final resume = widget.drafts.readPractice(widget.scope, item.id) != null;
    return ListTile(
      key: ValueKey('history-${item.id}'),
      contentPadding: const EdgeInsets.symmetric(vertical: 8),
      onTap: busy ? null : () => _open(item),
      title: Text(
        item.title,
        maxLines: 2,
        overflow: TextOverflow.ellipsis,
        style: readingStyle.copyWith(height: 1.35),
      ),
      subtitle: Text(
        [if (resume) '作答中', item.caption].join(' · '),
        style: TextStyle(
          color: resume ? AppColors.green : AppColors.muted,
          height: 1.7,
        ),
      ),
      trailing: _opening == item.id
          ? const SizedBox.square(
              dimension: 20,
              child: CircularProgressIndicator(
                strokeWidth: 2,
                semanticsLabel: '正在打开短文',
              ),
            )
          : const Icon(Icons.chevron_right),
    );
  }
}
