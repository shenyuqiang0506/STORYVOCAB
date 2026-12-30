import 'package:material_ui/material_ui.dart';

import '../../app/theme.dart';
import '../learning/learning_scope.dart';
import 'exam_models.dart';
import 'exam_widgets.dart';
import 'mistakes_page.dart';
import 'paper_page.dart';
import 'paper_words_page.dart';
import 'private_editor.dart';

class ExamPage extends StatefulWidget {
  const ExamPage({super.key});
  @override
  State<ExamPage> createState() => _ExamPageState();
}

class _ExamPageState extends State<ExamPage> {
  String _scope = 'training';
  PaperFilter _filter = noFilters;
  int _page = 1, _reload = 0;
  List<int> _years = [];
  bool get _private => _scope == 'private';
  bool get _training => _scope == 'training';

  Future<void> _go(Widget page) async {
    ScaffoldMessenger.of(context).removeCurrentSnackBar();
    await Navigator.push(context, MaterialPageRoute(builder: (_) => page));
    if (mounted) setState(() => _reload++);
  }

  Future<void> _filters() async {
    final value = await filterPapers(
      context,
      _filter,
      years: _training ? null : _years,
      private: _private,
      search: !_training,
      personal: _training,
    );
    if (mounted && value != null) {
      setState(() {
        _filter = value;
        _page = 1;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final api = LearningScope.of(context).api.exams;
    return SafeArea(
      bottom: false,
      child: ExamLoad<Listing>(
        key: ValueKey((_scope, _filter, _page, _reload)),
        load: () => api.library(
          _scope,
          exam: _filter.exam,
          year: _filter.year,
          kind: _filter.kind,
          query: _filter.query,
          page: _page,
        ),
        builder: (listing, reload) => _list(listing, reload),
        onError: (e, reload) => _list(null, reload, error: e),
      ),
    );
  }

  Widget _list(Listing? listing, VoidCallback reload, {Object? error}) {
    if (listing != null) _years = listing.years;
    return RefreshIndicator(
      onRefresh: () async => reload(),
      child: ListView(
        physics: const AlwaysScrollableScrollPhysics(),
        padding: const EdgeInsets.fromLTRB(20, 14, 20, 26),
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
                onPressed: reload,
                icon: const Icon(Icons.refresh),
              ),
            ],
          ),
          const SizedBox(height: 12),
          Wrap(
            spacing: 12,
            children: [
              TextButton.icon(
                onPressed: () => _go(const MistakesPage()),
                icon: const Icon(Icons.rule),
                label: const Text('错题本'),
              ),
              TextButton.icon(
                onPressed: () => _go(const PaperWordsPage()),
                icon: const Icon(Icons.sort_by_alpha),
                label: const Text('真题词频'),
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
                  onPressed: () => setState(() {
                    _scope = entry.key;
                    _page = 1;
                    _filter = noFilters;
                    _years = [];
                  }),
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
              IconButton(
                tooltip: '筛选试卷',
                onPressed: _filters,
                icon: const Icon(Icons.tune),
              ),
            ],
          ),
          if (_filter != noFilters)
            Align(
              alignment: Alignment.centerLeft,
              child: TextButton.icon(
                onPressed: () => setState(() {
                  _filter = noFilters;
                  _page = 1;
                }),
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
          if (listing == null)
            LoadProblem(error!, reload)
          else ...[
            if (listing.papers.isEmpty)
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 44),
                child: Center(
                  child: Text(
                    _filter != noFilters
                        ? '没有符合筛选条件的试卷'
                        : _private
                        ? '还没有私密卷'
                        : '暂无可练习的试卷',
                  ),
                ),
              ),
            for (final p in listing.papers) ...[_row(p), const Divider()],
            if (listing.pages > 1 || _page > 1)
              Padding(
                padding: const EdgeInsets.only(top: 16),
                child: Wrap(
                  alignment: WrapAlignment.spaceBetween,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  children: [
                    TextButton(
                      onPressed: _page > 1
                          ? () => setState(() => _page--)
                          : null,
                      child: const Text('上一页'),
                    ),
                    Text('$_page / ${listing.pages}'),
                    TextButton(
                      onPressed: _page < listing.pages
                          ? () => setState(() => _page++)
                          : null,
                      child: const Text('下一页'),
                    ),
                  ],
                ),
              ),
          ],
        ],
      ),
    );
  }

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
