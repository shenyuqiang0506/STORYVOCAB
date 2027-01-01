import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../../app/theme.dart';
import '../../core/models/exam_target.dart';
import '../../core/storage/study_draft_store.dart';
import '../mobile/offline_page.dart';
import '../story/story_api.dart';
import '../story/history_page.dart';
import '../story/story_page.dart';
import 'reading_history_page.dart';
import 'learning_models.dart';
import 'learning_scope.dart';

class ReadingPage extends StatefulWidget {
  const ReadingPage({
    super.key,
    required this.stories,
    required this.drafts,
    required this.scope,
    this.target,
  });
  final StoryApi stories;
  final StudyDraftStore drafts;
  final String scope;
  final ExamTarget? target;

  @override
  State<ReadingPage> createState() => _ReadingPageState();
}

class _ReadingPageState extends State<ReadingPage> {
  List<Article>? _items;
  final _favorites = <String>{};
  String _filter = '每日外刊';
  String? _opening, _saving;
  Timer? _timer;
  Object? _error;
  bool _loading = false;

  @override
  void didUpdateWidget(ReadingPage oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.target != widget.target && _filter.endsWith('阅读')) {
      _filter = '每日外刊';
    }
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_items == null && _error == null && !_loading) _load();
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  Future<void> _load() async {
    if (_loading || _saving != null) return;
    _timer?.cancel();
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final edition = await LearningScope.of(context).api.reading();
      if (!mounted) return;
      _items = edition.articles;
      _favorites
        ..clear()
        ..addAll(edition.articles.where((a) => a.favorite).map((a) => a.id));
      final delay = edition.nextIssueMs;
      if (delay != null && delay > 0) {
        _timer = Timer(Duration(milliseconds: delay + 1000), _load);
      }
    } catch (e) {
      _error = e;
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _open(Article item) async {
    if (_opening != null ||
        _saving != null ||
        ModalRoute.isCurrentOf(context) != true) {
      return;
    }
    setState(() => _opening = item.id);
    try {
      final id = await LearningScope.of(context).api.open(item);
      if (!mounted) return;
      final story = await widget.stories.fetchStory(id);
      if (!mounted || ModalRoute.isCurrentOf(context) != true) return;
      await Navigator.push<void>(
        context,
        MaterialPageRoute(
          builder: (_) => StoryPage(
            story: story,
            api: widget.stories,
            drafts: widget.drafts,
            scope: widget.scope,
          ),
        ),
      );
      if (mounted) await _load();
    } catch (e) {
      if (mounted) notifyLearner(context, learningError(e));
    } finally {
      if (mounted) setState(() => _opening = null);
    }
  }

  Future<void> _history(bool mistakes) async {
    await Navigator.push<void>(
      context,
      MaterialPageRoute(
        builder: (_) => ReadingHistoryPage(
          stories: widget.stories,
          drafts: widget.drafts,
          scope: widget.scope,
          mistakes: mistakes,
        ),
      ),
    );
    if (mounted) await _load();
  }

  Future<void> _favorite(Article item) async {
    if (_loading || _saving != null || _opening != null) return;
    final value = !_favorites.contains(item.id);
    setState(() => _saving = item.id);
    try {
      await LearningScope.of(context).api.favorite(item.id, value);
      if (value) {
        _favorites.add(item.id);
      } else {
        _favorites.remove(item.id);
      }
    } catch (e) {
      if (mounted) notifyLearner(context, learningError(e));
    } finally {
      if (mounted) setState(() => _saving = null);
    }
  }

  @override
  Widget build(BuildContext context) {
    final target = widget.target;
    final recommended = target == null ? null : '${target.label}阅读';
    final visible = (_items ?? <Article>[])
        .where(
          (a) => switch (_filter) {
            '在读' => a.reading,
            '收藏' => _favorites.contains(a.id),
            '已读' => a.progress == 10000,
            '我的导入' => a.private,
            _ =>
              !a.private &&
                  (_filter != recommended || a.level == target?.label),
          },
        )
        .toList();
    if (_filter == '每日外刊') {
      final i = visible.indexWhere((a) => a.issue);
      if (i > 0) visible.insert(0, visible.removeAt(i));
    }
    return SafeArea(
      bottom: false,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(22, 18, 12, 6),
            child: Row(
              children: [
                Expanded(
                  child: Text(
                    '阅读',
                    style: Theme.of(context).textTheme.headlineMedium,
                  ),
                ),
                IconButton(
                  tooltip: '阅读历史',
                  icon: const Icon(Icons.history),
                  onPressed: () => _history(false),
                ),
                IconButton(
                  tooltip: '外刊错题本',
                  icon: const Icon(Icons.fact_check_outlined),
                  onPressed: () => _history(true),
                ),
                if (LearningScope.of(context).library case final library?
                    when library.available)
                  IconButton(
                    tooltip: '离线阅读',
                    icon: const Icon(Icons.offline_pin_outlined),
                    onPressed: () => Navigator.push<void>(
                      context,
                      MaterialPageRoute(builder: (_) => OfflinePage(library)),
                    ),
                  ),
                IconButton(
                  tooltip: '刷新文章',
                  onPressed: _loading ? null : _load,
                  icon: const Icon(Icons.refresh),
                ),
              ],
            ),
          ),
          SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            padding: const EdgeInsets.symmetric(horizontal: 20),
            child: Row(
              children: [
                Tooltip(
                  message: '写作翻译',
                  child: TextButton.icon(
                    style: TextButton.styleFrom(
                      padding: const EdgeInsets.only(right: 14),
                    ),
                    icon: const Icon(Icons.translate, size: 19),
                    label: const Text('写作翻译'),
                    onPressed: () => Navigator.push<void>(
                      context,
                      MaterialPageRoute(
                        builder: (_) => HistoryPage(
                          translation: true,
                          api: widget.stories,
                          scope: widget.scope,
                          drafts: widget.drafts,
                        ),
                      ),
                    ),
                  ),
                ),
                for (final label in [
                  '每日外刊',
                  ?recommended,
                  '在读',
                  '收藏',
                  '已读',
                  '我的导入',
                ])
                  Padding(
                    padding: const EdgeInsets.only(right: 8),
                    child: ChoiceChip(
                      label: Text(label),
                      selected: label == _filter,
                      showCheckmark: false,
                      onSelected: (_) => setState(() => _filter = label),
                    ),
                  ),
              ],
            ),
          ),
          const SizedBox(height: 10),
          if (_loading && _items != null)
            const LinearProgressIndicator(minHeight: 2),
          if (_error != null && _items != null)
            TextButton(onPressed: _load, child: const Text('刷新失败，点此重试')),
          Expanded(
            child: _items == null
                ? _error == null
                      ? const Center(child: CircularProgressIndicator())
                      : LoadProblem(_error!, _load)
                : RefreshIndicator(
                    onRefresh: _load,
                    child: ListView.separated(
                      key: PageStorageKey('reading-$_filter'),
                      physics: const AlwaysScrollableScrollPhysics(),
                      padding: const EdgeInsets.fromLTRB(24, 8, 20, 32),
                      itemCount: visible.isEmpty ? 1 : visible.length,
                      separatorBuilder: (_, _) => const Divider(),
                      itemBuilder: (context, i) => visible.isEmpty
                          ? Padding(
                              padding: const EdgeInsets.only(top: 70),
                              child: Center(
                                child: Text(switch (_filter) {
                                  '在读' => '暂无在读文章',
                                  '收藏' => '还没有收藏文章',
                                  '已读' => '还没有读完的文章',
                                  '我的导入' => '还没有导入文章',
                                  _ =>
                                    _filter == recommended ? '暂无匹配的外刊' : '暂无外刊',
                                }),
                              ),
                            )
                          : _row(visible[i], i == 0 && _filter == '每日外刊'),
                    ),
                  ),
          ),
        ],
      ),
    );
  }

  Widget _row(Article article, bool lead) {
    final favorite = _favorites.contains(article.id);
    final theme = Theme.of(context).textTheme;
    return Padding(
      padding: EdgeInsets.only(top: lead ? 8 : 12, bottom: lead ? 26 : 18),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Expanded(
            child: InkWell(
              onTap: () => _open(article),
              child: Padding(
                padding: const EdgeInsets.only(top: 10, right: 4),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    if (article.byline.isNotEmpty)
                      Text(article.byline, style: theme.bodySmall),
                    const SizedBox(height: 8),
                    Text(
                      article.title,
                      style: readingStyle.copyWith(
                        fontWeight: FontWeight.w600,
                        fontSize: lead ? 29 : 21,
                        height: 1.25,
                      ),
                    ),
                    if (lead && article.guide.isNotEmpty) ...[
                      const SizedBox(height: 12),
                      Text(
                        article.guide,
                        maxLines: 3,
                        overflow: TextOverflow.ellipsis,
                        style: theme.bodyMedium,
                      ),
                    ],
                    const SizedBox(height: 12),
                    if (_opening == article.id)
                      const LinearProgressIndicator()
                    else if (article.progress > 0 && article.progress < 10000)
                      LinearProgressIndicator(
                        value: article.progress / 10000,
                        semanticsLabel: '阅读进度',
                      ),
                    if (_opening != article.id)
                      Padding(
                        padding: const EdgeInsets.only(top: 4),
                        child: Text(
                          article.progress == 10000
                              ? '已读 · 再读一次'
                              : article.reading
                              ? '继续阅读  ${article.progress ~/ 100}%'
                              : lead
                              ? '开始阅读'
                              : article.date,
                          style: theme.labelLarge?.copyWith(
                            color: AppColors.green,
                          ),
                        ),
                      ),
                  ],
                ),
              ),
            ),
          ),
          IconButton(
            tooltip: favorite ? '取消收藏文章' : '收藏文章',
            onPressed: _loading || _saving != null
                ? null
                : () => _favorite(article),
            icon: _saving == article.id
                ? const SizedBox.square(
                    dimension: 18,
                    child: CircularProgressIndicator(strokeWidth: 2),
                  )
                : Icon(
                    favorite ? Icons.bookmark : Icons.bookmark_outline,
                    color: AppColors.green,
                  ),
          ),
        ],
      ),
    );
  }
}
