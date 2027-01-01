import 'package:material_ui/material_ui.dart';

import '../../app/theme.dart';
import '../../core/models/exam_target.dart';
import '../learning/learning_scope.dart';
import 'exam_models.dart';
import 'exam_widgets.dart';
import 'mistakes_page.dart';
import 'paper_page.dart';
import 'paper_words_page.dart';
import 'private_editor.dart';

class ExamPage extends StatefulWidget {
  const ExamPage({
    super.key,
    this.target,
    required this.onReading,
    required this.onHistory,
  });
  final ValueChanged<ExamTarget?> onReading;
  final VoidCallback onHistory;
  final ExamTarget? target;
  @override
  State<ExamPage> createState() => _ExamPageState();
}

class _ExamPageState extends State<ExamPage> {
  String _scope = 'training';
  late String _track = widget.target?.name ?? '';
  final _filtersByScope = <String, PaperFilter>{};
  final _pages = <String, int>{};
  final _yearOptions = <String, List<int>>{};
  PaperFilter get _filter => _filtersByScope[_scope] ?? noFilters;
  int get _page => _pages[_scope] ?? 1;
  int _reload = 0;
  bool _opening = false;
  bool get _private => _scope == 'private';
  bool get _training => _scope == 'training';

  Future<void> _go(Widget page) async {
    if (_opening || ModalRoute.isCurrentOf(context) != true) return;
    _opening = true;
    try {
      ScaffoldMessenger.of(context).removeCurrentSnackBar();
      await Navigator.push(context, MaterialPageRoute(builder: (_) => page));
      if (mounted) setState(() => _reload++);
    } finally {
      _opening = false;
    }
  }

  void _apply(PaperFilter filter) => setState(() {
    _filtersByScope[_scope] = filter;
    _pages[_scope] = 1;
  });

  Future<void> _filters() async {
    final value = await filterPapers(
      context,
      _filter,
      years: _yearOptions[_scope] ?? const [],
      private: _private,
      search: true,
    );
    if (mounted && value != null) _apply(value);
  }

  void _refresh() => setState(() => _reload++);

  @override
  Widget build(BuildContext context) {
    final api = LearningScope.of(context).api.exams;
    return SafeArea(
      bottom: false,
      child: RefreshIndicator(
        onRefresh: () async => _refresh(),
        child: SingleChildScrollView(
          physics: const AlwaysScrollableScrollPhysics(),
          padding: const EdgeInsets.fromLTRB(20, 14, 20, 26),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                children: [
                  Expanded(
                    child: Text(
                      '考试训练',
                      style: Theme.of(context).textTheme.headlineMedium,
                    ),
                  ),
                  IconButton(
                    tooltip: '刷新试卷',
                    onPressed: _refresh,
                    icon: const Icon(Icons.refresh),
                  ),
                ],
              ),
              const SizedBox(height: 8),
              Wrap(
                spacing: 8,
                children: [
                  TextButton.icon(
                    onPressed: () => _go(const MistakesPage()),
                    icon: const Icon(Icons.rule),
                    label: const Text('错题本'),
                  ),
                  TextButton.icon(
                    onPressed: () =>
                        _go(PaperWordsPage(privateLibrary: _private)),
                    icon: const Icon(Icons.sort_by_alpha),
                    label: const Text('真题词频'),
                  ),
                  TextButton.icon(
                    onPressed: () => _go(const PaperWordsPage(queue: true)),
                    icon: const Icon(Icons.playlist_play),
                    label: const Text('复练清单'),
                  ),
                ],
              ),
              const Divider(height: 24),
              Wrap(
                spacing: 8,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: [
                  for (final entry in libraries.entries)
                    TextButton(
                      onPressed: () => setState(() => _scope = entry.key),
                      style: TextButton.styleFrom(
                        backgroundColor: _scope == entry.key
                            ? AppColors.green
                            : null,
                        foregroundColor: _scope == entry.key
                            ? AppColors.paper
                            : AppColors.muted,
                      ),
                      child: Text(entry.value),
                    ),
                  if (!_training)
                    IconButton(
                      tooltip: '筛选试卷',
                      onPressed: _filters,
                      icon: const Icon(Icons.tune),
                    ),
                ],
              ),
              if (_training) ...[
                const SizedBox(height: 12),
                ExamChoices(
                  const {'': '全部', ...exams, 'personal': '个人短文'},
                  _track,
                  (value) => setState(() => _track = value),
                ),
                const SizedBox(height: 8),
                if (_track.isEmpty) ...[
                  // 两个来源分别加载，失败时仍能打开另一组的题目。
                  for (final pg in [false, true])
                    ExamLoad<List<Paper>>(
                      key: ValueKey((pg, _reload)),
                      load: () => api.training(postgraduate: pg),
                      builder: (papers, _) =>
                          _papers(papers, empty: pg ? '暂无考研专项' : '暂无四六级或个人专项'),
                      onError: (error, retry) => Column(
                        children: [
                          Text(pg ? '考研专项加载失败' : '四六级专项加载失败'),
                          LoadProblem(error, retry),
                        ],
                      ),
                    ),
                ] else
                  ExamLoad<Listing>(
                    key: ValueKey((_track, _reload)),
                    load: () => api.library('training', exam: _track),
                    builder: (list, _) => _papers(
                      list.papers,
                      empty: _track == 'personal' ? '还没有个人短文练习' : '暂无对应专项',
                    ),
                  ),
              ] else ...[
                if (_filter != noFilters)
                  Align(
                    alignment: Alignment.centerLeft,
                    child: TextButton.icon(
                      onPressed: () => _apply(noFilters),
                      icon: const Icon(Icons.close, size: 16),
                      label: Text(filterLabel(_filter)),
                    ),
                  ),
                if (_private)
                  Padding(
                    padding: const EdgeInsets.only(top: 16, bottom: 4),
                    child: ElevatedButton.icon(
                      onPressed: () => _go(const PrivateEditor()),
                      icon: const Icon(Icons.add),
                      label: const Text('导入私密卷'),
                    ),
                  ),
                ExamLoad<Listing>(
                  key: ValueKey((_scope, _filter, _page, _reload)),
                  load: () => api.library(
                    _scope,
                    exam: _filter.exam,
                    year: _filter.year,
                    kind: _filter.kind,
                    query: _filter.query,
                    page: _page,
                  ),
                  builder: (listing, _) => _library(listing),
                ),
              ],
              const SizedBox(height: 20),
              Wrap(
                alignment: WrapAlignment.spaceBetween,
                spacing: 8,
                children: [
                  TextButton.icon(
                    onPressed: () => widget.onReading(
                      ExamTarget.forPaper(_training ? _track : _filter.exam),
                    ),
                    icon: const Icon(Icons.menu_book_outlined),
                    label: const Text('分级阅读选词'),
                  ),
                  TextButton.icon(
                    onPressed: widget.onHistory,
                    icon: const Icon(Icons.history),
                    label: const Text('最近短文'),
                  ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _library(Listing listing) {
    _yearOptions[_scope] = listing.years;
    // 删除末页最后一份私密卷后返回仍有内容的页。
    final last = listing.pages < 1 ? 1 : listing.pages;
    if (_page > last && listing.papers.isEmpty) {
      final scope = _scope;
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted && scope == _scope && _page > last) {
          setState(() => _pages[scope] = last);
        }
      });
      return const LinearProgressIndicator();
    }
    return Column(
      children: [
        _papers(
          listing.papers,
          empty: _filter != noFilters
              ? '没有符合筛选条件的试卷'
              : _private
              ? '还没有私密卷'
              : '暂无可练习的试卷',
        ),
        if (last > 1)
          Padding(
            padding: const EdgeInsets.only(top: 16),
            child: Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                TextButton(
                  onPressed: _page > 1
                      ? () => setState(() => _pages[_scope] = _page - 1)
                      : null,
                  child: const Text('上一页'),
                ),
                Text('$_page / $last'),
                TextButton(
                  onPressed: _page < last
                      ? () => setState(() => _pages[_scope] = _page + 1)
                      : null,
                  child: const Text('下一页'),
                ),
              ],
            ),
          ),
      ],
    );
  }

  Widget _papers(List<Paper> papers, {required String empty}) => Column(
    children: [
      if (papers.isEmpty)
        Padding(
          padding: const EdgeInsets.symmetric(vertical: 24),
          child: Text(empty, style: Theme.of(context).textTheme.bodyMedium),
        ),
      for (final p in papers) ...[_row(p), const Divider()],
    ],
  );

  Widget _row(Paper p) => InkWell(
    onTap: () => _go(
      p.ready
          ? PaperPage(paper: p, drill: p.progress == 'drilling')
          : PrivateEditor(paper: p),
    ),
    child: Padding(
      padding: const EdgeInsets.symmetric(vertical: 18),
      child: Row(
        children: [
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  p.title,
                  style: readingStyle.copyWith(
                    height: 1.35,
                    fontWeight: FontWeight.w600,
                  ),
                ),
                const SizedBox(height: 6),
                Text(p.caption, style: Theme.of(context).textTheme.bodySmall),
                if (p.state.isNotEmpty)
                  Padding(
                    padding: const EdgeInsets.only(top: 6),
                    child: Text(
                      p.state,
                      style: const TextStyle(
                        color: AppColors.green,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                  ),
              ],
            ),
          ),
          if (_private &&
              p.ready &&
              !['active', 'drilling'].contains(p.progress))
            IconButton(
              tooltip: '编辑私密卷',
              onPressed: () => _go(PrivateEditor(paper: p)),
              icon: const Icon(Icons.edit_outlined),
            )
          else
            const Icon(Icons.chevron_right, color: AppColors.muted),
        ],
      ),
    ),
  );
}
