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

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load({bool refresh = false}) async {
    if (_loading || _opening != null) return;
    setState(() {
      _loading = true;
      _error = null;
    });
    final page = refresh ? 1 : _page + 1;
    try {
      final data = await widget.api.history(page);
      if (refresh) _items.clear();
      final ids = _items.map((i) => i.id).toSet();
      _items.addAll(data.items.where((i) => ids.add(i.id)));
      _page = page;
      _more = data.hasMore;
    } catch (e) {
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
      if (!mounted) return;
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
          ),
        );
      }
    } finally {
      if (mounted) setState(() => _opening = null);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('练习历史')),
      body: SafeArea(
        child: RefreshIndicator(
          onRefresh: () => _load(refresh: true),
          child: ListView.separated(
            physics: const AlwaysScrollableScrollPhysics(),
            padding: const EdgeInsets.fromLTRB(20, 4, 20, 24),
            itemCount: _items.length + 1,
            separatorBuilder: (_, _) =>
                const Divider(height: 1, color: AppColors.line),
            itemBuilder: (_, index) {
              if (index == _items.length) {
                if (_loading) {
                  return const Padding(
                    padding: EdgeInsets.all(28),
                    child: Center(child: CircularProgressIndicator()),
                  );
                }
                if (_error != null) {
                  return Column(
                    children: [
                      Text(_error!),
                      TextButton(
                        onPressed: () =>
                            _load(refresh: _items.isEmpty || !_more),
                        child: const Text('重试'),
                      ),
                    ],
                  );
                }
                if (_items.isEmpty) {
                  return const Padding(
                    padding: EdgeInsets.only(top: 80),
                    child: Center(child: Text('还没有短文，先去学习台导入一篇吧。')),
                  );
                }
                return _more
                    ? TextButton(onPressed: _load, child: const Text('加载更多'))
                    : const SizedBox.shrink();
              }
              final item = _items[index];
              final resume =
                  widget.drafts.readPractice(widget.scope, item.id) != null;
              return ListTile(
                contentPadding: const EdgeInsets.symmetric(vertical: 8),
                onTap: () => _open(item),
                title: Text(
                  item.title,
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                  style: readingStyle.copyWith(height: 1.35),
                ),
                subtitle: Text(
                  [if (resume) '作答中', item.caption].join(' · '),
                  style: const TextStyle(color: AppColors.muted, height: 1.7),
                ),
                trailing: _opening == item.id
                    ? const SizedBox.square(
                        dimension: 20,
                        child: CircularProgressIndicator(strokeWidth: 2),
                      )
                    : const Icon(Icons.chevron_right),
              );
            },
          ),
        ),
      ),
    );
  }
}
