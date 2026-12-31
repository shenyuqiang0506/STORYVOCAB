import 'package:material_ui/material_ui.dart';

import '../../app/theme.dart';
import '../../core/storage/study_draft_store.dart';
import '../story/story_api.dart';
import '../story/story_page.dart';
import 'learning_api.dart';
import 'learning_models.dart';
import 'learning_scope.dart';
import 'reading_quiz_page.dart';

class ReadingHistoryPage extends StatefulWidget {
  const ReadingHistoryPage({
    super.key,
    required this.stories,
    required this.drafts,
    required this.scope,
    required this.mistakes,
  });
  final StoryApi stories;
  final StudyDraftStore drafts;
  final String scope;
  final bool mistakes;
  @override
  State<ReadingHistoryPage> createState() => _ReadingHistoryPageState();
}

class _ReadingHistoryPageState extends State<ReadingHistoryPage> {
  final _search = TextEditingController();
  final _items = <ReadingRecord>[];
  String _level = '', _difficulty = '', _query = '', _date = '';
  int _request = 0, _page = 0;
  bool _busy = false, _more = false, _opening = false;
  Object? _error;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_request == 0) _load();
  }

  @override
  void dispose() {
    _search.dispose();
    super.dispose();
  }

  Future<void> _load({bool more = false}) async {
    final version = ++_request;
    final page = more ? _page + 1 : 1;
    setState(() {
      if (!more) {
        _query = _search.text.trim();
        _items.clear();
        _more = false;
      }
      _error = null;
      _busy = true;
    });
    try {
      final result = await LearningScope.of(context).api.history(
        query: _query,
        date: _date,
        level: _level,
        difficulty: _difficulty,
        mistakes: widget.mistakes,
        page: page,
      );
      if (!mounted || _request != version) return;
      final known = _items.map((row) => row.article.id).toSet();
      _items.addAll(result.items.where((row) => known.add(row.article.id)));
      _more = result.more;
      _page = page;
    } catch (e) {
      if (version == _request) _error = e;
    } finally {
      if (mounted && version == _request) setState(() => _busy = false);
    }
  }

  Future<void> _open(
    ReadingRecord record, {
    int? sentence,
    bool retry = false,
  }) async {
    if (_opening) return;
    setState(() => _opening = true);
    try {
      final story = await widget.stories.fetchStory(record.article.id);
      if (!mounted || ModalRoute.isCurrentOf(context) != true) return;
      if (retry && story.reading.comprehension?.wrong.isNotEmpty != true) {
        notifyLearner(context, '这篇文章已没有待复练的题目。');
      } else {
        await Navigator.push<void>(
          context,
          MaterialPageRoute(
            builder: (_) => retry
                ? ReadingQuizPage(
                    story: story,
                    api: widget.stories,
                    drafts: widget.drafts,
                    scope: widget.scope,
                    lines: story.reading.lines,
                    retry: true,
                  )
                : StoryPage(
                    story: story,
                    api: widget.stories,
                    drafts: widget.drafts,
                    scope: widget.scope,
                    initialSentence: sentence ?? record.sentence,
                  ),
          ),
        );
      }
      if (mounted) await _load();
    } catch (e) {
      if (mounted) notifyLearner(context, learningError(e));
    } finally {
      if (mounted) setState(() => _opening = false);
    }
  }

  Future<void> _filters() async {
    var level = _level, difficulty = _difficulty, date = _date;
    final apply = await showModalBottomSheet<bool>(
      context: context,
      useSafeArea: true,
      showDragHandle: true,
      isScrollControlled: true,
      builder: (context) => StatefulBuilder(
        builder: (context, update) => SafeArea(
          child: SingleChildScrollView(
            padding: const EdgeInsets.fromLTRB(22, 0, 22, 20),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text('阅读筛选', style: Theme.of(context).textTheme.titleLarge),
                const SizedBox(height: 20),
                Wrap(
                  spacing: 8,
                  children: [
                    for (final value in ['四级', '六级', '考研', '雅思', '未分级'])
                      ChoiceChip(
                        label: Text(value),
                        selected: level == value,
                        onSelected: (on) =>
                            update(() => level = on ? value : ''),
                      ),
                  ],
                ),
                const SizedBox(height: 12),
                Wrap(
                  spacing: 8,
                  children: [
                    for (final value in ['基础', '进阶', '挑战'])
                      ChoiceChip(
                        label: Text(value),
                        selected: difficulty == value,
                        onSelected: (on) =>
                            update(() => difficulty = on ? value : ''),
                      ),
                  ],
                ),
                const Divider(height: 28),
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  leading: const Icon(Icons.calendar_today_outlined),
                  title: Text(date.isEmpty ? '最近阅读日期' : date),
                  trailing: date.isEmpty
                      ? null
                      : IconButton(
                          onPressed: () => update(() => date = ''),
                          icon: const Icon(Icons.clear),
                        ),
                  onTap: () async {
                    final today = DateTime.now().toUtc().add(
                      const Duration(hours: 8),
                    );
                    final result = await showDatePicker(
                      context: context,
                      firstDate: DateTime(2000),
                      lastDate: DateTime(today.year, today.month, today.day),
                      initialDate: DateTime.tryParse(date),
                    );
                    if (result != null && context.mounted) {
                      update(
                        () => date = result.toIso8601String().split('T').first,
                      );
                    }
                  },
                ),
                Row(
                  children: [
                    TextButton(
                      onPressed: () => update(() {
                        level = '';
                        difficulty = '';
                        date = '';
                      }),
                      child: const Text('重置'),
                    ),
                    const Spacer(),
                    FilledButton(
                      onPressed: () => Navigator.pop(context, true),
                      child: const Text('应用筛选'),
                    ),
                  ],
                ),
              ],
            ),
          ),
        ),
      ),
    );
    if (!mounted || apply != true) return;
    _level = level;
    _difficulty = difficulty;
    _date = date;
    await _load();
  }

  Widget _mistake(ReadingRecord row, ReadingMistake error) {
    final grade = error.grade;
    final question = error.question;
    return ExpansionTile(
      tilePadding: EdgeInsets.zero,
      title: Text(
        '第 ${error.number} 题 · ${error.resolved ? "已订正" : "待复练"}',
        style: TextStyle(
          color: error.resolved ? AppColors.green : AppColors.red,
        ),
      ),
      expandedCrossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text(question.stem, style: readingStyle),
        const SizedBox(height: 10),
        Text(
          '曾选 ${grade.selected}　${question.option(grade.selected)}',
          style: const TextStyle(color: AppColors.red),
        ),
        Text(
          '正确 ${grade.answer}　${question.option(grade.answer)}',
          style: const TextStyle(color: AppColors.green),
        ),
        const SizedBox(height: 8),
        Text(grade.explanation, style: const TextStyle(height: 1.6)),
        if (error.quote.isNotEmpty)
          Text(error.quote, style: readingStyle.copyWith(fontSize: 16)),
        TextButton.icon(
          onPressed: () => _open(row, sentence: grade.evidence),
          icon: const Icon(Icons.format_quote),
          label: Text('定位原句 · 第 ${grade.evidence} 句'),
        ),
      ],
    );
  }

  Widget _record(ReadingRecord row) {
    final article = row.article;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        InkWell(
          onTap: () => _open(row),
          child: Padding(
            padding: const EdgeInsets.symmetric(vertical: 12),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  '${article.date}　${article.byline}',
                  style: const TextStyle(color: AppColors.muted, fontSize: 13),
                ),
                const SizedBox(height: 5),
                Text(
                  article.title,
                  style: readingStyle.copyWith(
                    fontSize: 22,
                    height: 1.3,
                    fontWeight: FontWeight.w600,
                  ),
                ),
                if (row.excerpt.isNotEmpty)
                  Text(row.excerpt, style: readingStyle.copyWith(fontSize: 16)),
              ],
            ),
          ),
        ),
        for (final error in row.errors) _mistake(row, error),
        if (row.errors.any((e) => !e.resolved))
          Align(
            alignment: Alignment.centerRight,
            child: TextButton.icon(
              onPressed: () => _open(row, retry: true),
              icon: const Icon(Icons.replay),
              label: const Text('只练错题'),
            ),
          ),
        const Divider(height: 22),
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    final filters = [
      _level,
      _difficulty,
      _date,
    ].where((s) => s.isNotEmpty).join(' · ');
    return Scaffold(
      appBar: AppBar(title: Text(widget.mistakes ? '外刊错题本' : '阅读历史')),
      body: SafeArea(
        child: Column(
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(18, 8, 6, 10),
              child: Row(
                children: [
                  Expanded(
                    child: TextField(
                      controller: _search,
                      maxLength: 100,
                      textInputAction: TextInputAction.search,
                      onSubmitted: (_) => _load(),
                      decoration: InputDecoration(
                        hintText: '标题、刊物或英文原句',
                        counterText: '',
                        suffixIcon: IconButton(
                          tooltip: '搜索',
                          onPressed: () => _load(),
                          icon: const Icon(Icons.search),
                        ),
                      ),
                    ),
                  ),
                  IconButton(
                    tooltip: '筛选',
                    onPressed: _filters,
                    icon: const Icon(Icons.tune),
                  ),
                ],
              ),
            ),
            if (filters.isNotEmpty)
              ActionChip(label: Text(filters), onPressed: _filters),
            if (_busy || _opening) const LinearProgressIndicator(),
            if (_items.isEmpty && _error != null)
              Expanded(child: LoadProblem(_error!, _load))
            else if (_items.isEmpty && !_busy)
              Expanded(
                child: Center(
                  child: Text(
                    _query.isNotEmpty || filters.isNotEmpty
                        ? '没有匹配的阅读记录'
                        : widget.mistakes
                        ? '还没有外刊错题'
                        : '还没有阅读记录',
                  ),
                ),
              )
            else
              Expanded(
                child: RefreshIndicator(
                  onRefresh: _load,
                  child: ListView.builder(
                    physics: const AlwaysScrollableScrollPhysics(),
                    padding: const EdgeInsets.fromLTRB(22, 6, 22, 32),
                    itemCount: _items.length + (_more ? 1 : 0),
                    itemBuilder: (_, i) => i < _items.length
                        ? _record(_items[i])
                        : TextButton(
                            onPressed: _busy ? null : () => _load(more: true),
                            child: Text(_error == null ? '加载更多' : '加载失败，点此重试'),
                          ),
                  ),
                ),
              ),
          ],
        ),
      ),
    );
  }
}
