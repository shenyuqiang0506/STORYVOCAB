import 'package:material_ui/material_ui.dart';

import '../../app/theme.dart';
import '../../core/models/vocabulary.dart';
import '../../core/utils/word_utils.dart';
import '../exams/paper_words_page.dart';
import '../study/data/study_api.dart';
import '../study/data/today.dart' show DifficultWord;
import 'exam_word_index.dart';
import 'example_reader.dart';
import 'flash_page.dart';
import 'learning_models.dart' hide DifficultWord;
import 'learning_scope.dart';
import 'memo_page.dart';
import 'vocabulary_filters.dart';
import 'word_history.dart';
import 'word_sheet.dart';

class VocabularyPage extends StatefulWidget {
  const VocabularyPage({super.key, required this.reader, required this.study});
  final ExampleReader reader;
  final StudyApi study;
  @override
  State<VocabularyPage> createState() => _VocabularyPageState();
}

class _VocabularyPageState extends State<VocabularyPage> {
  final _search = TextEditingController();
  final _scroll = ScrollController();
  final _selected = <String>{};
  Map<String, WordInfo>? _book;
  Map<String, DifficultWord>? _recent;
  String _query = '', _shelf = '全部';
  VocabularyFilters _filters = const VocabularyFilters();
  ExamWordIndex? _index;
  bool _loading = false, _fetchingRecent = false;
  String? _saving;
  Object? _error, _recentError;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_book == null && !_loading && _error == null) _load();
  }

  @override
  void dispose() {
    _search.dispose();
    _scroll.dispose();
    super.dispose();
  }

  void _filter(VoidCallback change) {
    setState(change);
    if (_scroll.hasClients) _scroll.jumpTo(0);
  }

  Future<void> _load() async {
    if (_loading || _saving != null) return;
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final items = await LearningScope.of(context).api.vocabulary();
      if (!mounted) return;
      _book = {for (final word in items) word.word: word};
      _selected.retainWhere(
        (key) => _book!.containsKey(key) || _recent?.containsKey(key) == true,
      );
    } catch (e) {
      _error = e;
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _loadRecent() async {
    if (_fetchingRecent) return;
    setState(() {
      _fetchingRecent = true;
      _recentError = null;
    });
    try {
      final words = await widget.study.difficult();
      if (!mounted) return;
      _recent = {for (final item in words) item.word: item};
      _selected.retainWhere(
        (key) => _book?.containsKey(key) == true || _recent!.containsKey(key),
      );
    } catch (e) {
      _recentError = e;
    } finally {
      if (mounted) setState(() => _fetchingRecent = false);
    }
  }

  Future<void> _refresh() async {
    await Future.wait([_load(), if (_shelf == '近期难词') _loadRecent()]);
  }

  Future<void> _editFilters() async {
    FocusScope.of(context).unfocus();
    final filters = await _filters.edit(context);
    if (!mounted || filters == null) return;
    if (filters.exam.isNotEmpty) {
      try {
        _index = await ExamWordIndex.load();
      } catch (_) {
        if (mounted) notifyLearner(context, '考试词表加载失败，请重试。');
        return;
      }
    }
    if (mounted) _filter(() => _filters = filters);
  }

  Future<void> _lookup([WordInfo? row]) async {
    FocusScope.of(context).unfocus();
    final word = row?.word ?? _query;
    if (!isSelectableWord(word)) {
      notifyLearner(context, '请输入一个不超过 60 个字符的英文单词。');
      return;
    }
    final item = _book?[word] ?? row;
    await showWordSheet(
      context,
      word,
      entry: item,
      meaning: item?.meaning ?? '',
      phonetic: item?.phonetic ?? '',
      examples: item?.examples ?? [],
      reader: widget.reader,
      onChanged: _load,
    );
  }

  Future<void> _flash([List<String>? words]) async {
    if (ModalRoute.isCurrentOf(context) != true) return;
    if (words != null && words.length > 10) {
      notifyLearner(context, '原句复练每轮最多 10 个词，请减少勾选。');
      return;
    }
    await Navigator.push<void>(
      context,
      MaterialPageRoute(
        builder: (_) => FlashPage(words: words, reader: widget.reader),
      ),
    );
    if (mounted) await _load();
  }

  Future<void> _bookmark(WordInfo row) async {
    if (_saving != null || _loading) return;
    if (row.saved) {
      final yes = await showDialog<bool>(
        context: context,
        builder: (context) => AlertDialog(
          title: Text('取消收藏 ${row.word}？'),
          content: const Text('移除此词的所有收藏原句，保留练习成绩。'),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(context, false),
              child: const Text('取消'),
            ),
            TextButton(
              onPressed: () => Navigator.pop(context, true),
              child: const Text('移除收藏'),
            ),
          ],
        ),
      );
      if (!mounted || yes != true || _loading || _saving != null) return;
    }
    setState(() => _saving = row.word);
    try {
      final api = LearningScope.of(context).api;
      if (row.saved) {
        await api.remove(row.word);
        _selected.remove(row.word);
      } else {
        final example = row.examples.firstWhere(
          (e) => e.sentence > 0 && e.id.isNotEmpty && e.en.isNotEmpty,
        );
        await api.bookmark(
          example.id,
          row.word,
          example.sentence,
          target: true,
        );
      }
    } catch (e) {
      if (mounted) notifyLearner(context, learningError(e));
      return;
    } finally {
      if (mounted) setState(() => _saving = null);
    }
    if (mounted) await _load();
  }

  List<WordInfo> _matches() {
    final book = _book ?? <String, WordInfo>{};
    final rows = _shelf == '近期难词'
        ? [
            for (final key in _recent?.keys ?? <String>[])
              book[key] ?? WordInfo({'word': key}),
          ]
        : book.values;
    return rows.where((row) {
      if (!row.matches(_query) || !_filters.matches(row, _index)) return false;
      return switch (_shelf) {
        '已收藏' => row.saved,
        '已练习' => row.mastery != null,
        '待复习' => row.due,
        '错词' => (row.mastery?.wrong ?? 0) > 0,
        '有原句' => row.canPractice,
        _ => true,
      };
    }).toList();
  }

  Widget _row(WordInfo item, bool write) {
    final word = item.word;
    final selected = _selected.contains(word);
    final recent = _shelf == '近期难词' ? (_recent?[word]) : null;
    final metadata = [
      if (item.headword != word) '原形 ${item.headword}',
      if (item.examples.isNotEmpty) '${item.examples.length} 条原句' else '暂无原句',
      if (recent != null) '${recent.date} ${recent.forgotten ? "忘记" : "模糊"}',
    ];
    return Row(
      key: ValueKey('vocab-$word'),
      children: [
        Checkbox(
          value: selected,
          semanticLabel: '选择 $word',
          onChanged:
              !selected &&
                  ((!write &&
                          !item.canPractice &&
                          LearningScope.of(context).returnWords == null) ||
                      _selected.length >= (write ? 1000 : 10))
              ? null
              : (value) => setState(() {
                  if (value == true) {
                    _selected.add(word);
                  } else {
                    _selected.remove(word);
                  }
                }),
        ),
        Expanded(
          child: InkWell(
            onTap: () => _lookup(item),
            child: Padding(
              padding: const EdgeInsets.symmetric(vertical: 14),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    word,
                    style: readingStyle.copyWith(
                      fontWeight: FontWeight.w600,
                      height: 1.35,
                    ),
                  ),
                  if (item.gloss.isNotEmpty)
                    Text(
                      item.gloss,
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                    ),
                  const SizedBox(height: 4),
                  if (item.mastery case final mastery?)
                    MasteryLine(mastery, compact: true),
                  Text(
                    metadata.join(' · '),
                    style: Theme.of(context).textTheme.bodySmall,
                  ),
                ],
              ),
            ),
          ),
        ),
        if (item.saved || item.canPractice)
          IconButton(
            tooltip: item.saved ? '取消收藏 $word' : '收藏 $word 和原句',
            onPressed: _loading || _saving != null
                ? null
                : () => _bookmark(item),
            icon: _saving == word
                ? const SizedBox.square(
                    dimension: 18,
                    child: CircularProgressIndicator(strokeWidth: 2),
                  )
                : Icon(
                    item.saved ? Icons.bookmark : Icons.bookmark_add_outlined,
                    color: AppColors.green,
                  ),
          ),
      ],
    );
  }

  Widget _searchBar() => Padding(
    padding: const EdgeInsets.fromLTRB(18, 6, 8, 6),
    child: Row(
      children: [
        Expanded(
          child: TextField(
            controller: _search,
            textInputAction: TextInputAction.search,
            autocorrect: false,
            onChanged: (v) => _filter(() => _query = normalizeWord(v)),
            onSubmitted: (_) {
              if (isSelectableWord(_query)) _lookup();
            },
            decoration: InputDecoration(
              hintText: '单词、释义或文章标题',
              prefixIcon: const Icon(Icons.search),
              suffixIcon: _query.isEmpty
                  ? null
                  : IconButton(
                      tooltip: '清空搜索',
                      onPressed: () => _filter(() {
                        _search.clear();
                        _query = '';
                      }),
                      icon: const Icon(Icons.close),
                    ),
            ),
          ),
        ),
        IconButton(
          tooltip: '筛选词库',
          onPressed: _editFilters,
          icon: const Icon(Icons.tune),
        ),
      ],
    ),
  );

  Widget _categories(bool connected) => SingleChildScrollView(
    scrollDirection: Axis.horizontal,
    padding: const EdgeInsets.symmetric(horizontal: 18),
    child: Row(
      children: [
        for (final label in [
          '全部',
          '已收藏',
          '待复习',
          '错词',
          if (connected) '近期难词',
          '已练习',
          '有原句',
        ])
          Padding(
            padding: const EdgeInsets.only(right: 8),
            child: ChoiceChip(
              label: Text(label),
              showCheckmark: false,
              selected: _shelf == label,
              onSelected: (_) {
                _filter(() => _shelf = label);
                if (label == '近期难词' && _recent == null) _loadRecent();
              },
            ),
          ),
      ],
    ),
  );

  @override
  Widget build(BuildContext context) {
    final scope = LearningScope.of(context);
    final items = _matches();
    final keyboard = MediaQuery.viewInsetsOf(context).bottom > 0;
    final practice = _selected
        .where((key) => _book?[key]?.canPractice == true)
        .toList();
    final available = items
        .where((e) => e.canPractice && !_selected.contains(e.word))
        .take((10 - _selected.length).clamp(0, 10))
        .toList();
    final recent = _shelf == '近期难词';
    final loading = _loading || recent && _fetchingRecent;
    final lookup = isSelectableWord(_query);
    return SafeArea(
      bottom: false,
      child: Column(
        children: [
          if (!keyboard)
            Padding(
              padding: const EdgeInsets.fromLTRB(22, 16, 14, 6),
              child: Row(
                children: [
                  Expanded(
                    child: Text(
                      '词库',
                      style: Theme.of(context).textTheme.headlineMedium,
                    ),
                  ),
                  IconButton(
                    tooltip: '真题复练清单',
                    icon: const Icon(Icons.playlist_play),
                    onPressed: () => Navigator.push(
                      context,
                      MaterialPageRoute(
                        builder: (_) => const PaperWordsPage(queue: true),
                      ),
                    ),
                  ),
                  TextButton.icon(
                    onPressed: () => _flash(),
                    icon: const Icon(Icons.bolt_outlined),
                    label: const Text('错词闪练'),
                  ),
                ],
              ),
            ),
          _searchBar(),
          if (!keyboard) _categories(scope.canQuery),
          if (lookup || !keyboard && _book != null)
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 18),
              child: Row(
                children: [
                  if (lookup)
                    Expanded(
                      child: Align(
                        alignment: Alignment.centerLeft,
                        child: TextButton.icon(
                          onPressed: () => _lookup(),
                          icon: const Icon(Icons.menu_book_outlined, size: 18),
                          label: Text(
                            '查词 $_query',
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                          ),
                        ),
                      ),
                    )
                  else
                    Expanded(
                      child: Text(
                        '${items.length} 词',
                        style: Theme.of(context).textTheme.bodySmall,
                      ),
                    ),
                  if (!keyboard && available.isNotEmpty)
                    TextButton(
                      onPressed: () => setState(
                        () => _selected.addAll(available.map((e) => e.word)),
                      ),
                      child: Text('选入前 ${available.length} 词'),
                    ),
                ],
              ),
            ),
          if (!keyboard && _filters.label.isNotEmpty)
            InputChip(
              label: Text(_filters.label),
              onPressed: _editFilters,
              onDeleted: () =>
                  _filter(() => _filters = const VocabularyFilters()),
            ),
          if (loading) const LinearProgressIndicator(minHeight: 2),
          if (_error != null && _book != null)
            TextButton(onPressed: _load, child: const Text('刷新失败，点此重试')),
          Expanded(
            child: _error != null && _book == null
                ? LoadProblem(_error!, _load)
                : recent && _recentError != null
                ? LoadProblem(_recentError!, _loadRecent)
                : RefreshIndicator(
                    onRefresh: _refresh,
                    child: ListView.separated(
                      controller: _scroll,
                      padding: const EdgeInsets.fromLTRB(10, 4, 14, 26),
                      physics: const AlwaysScrollableScrollPhysics(),
                      keyboardDismissBehavior:
                          ScrollViewKeyboardDismissBehavior.onDrag,
                      itemCount: items.isEmpty ? 1 : items.length,
                      separatorBuilder: (_, _) =>
                          const Divider(indent: 48, height: 1),
                      itemBuilder: (_, i) => items.isNotEmpty
                          ? _row(items[i], scope.canWrite)
                          : loading
                          ? const SizedBox.shrink()
                          : Padding(
                              padding: const EdgeInsets.only(top: 42),
                              child: Center(
                                child: Text(
                                  recent && _recent?.isEmpty == true
                                      ? '近七天暂无难词'
                                      : _book?.isEmpty == true && _query.isEmpty
                                      ? '阅读时点单词，可收藏原句'
                                      : '没有匹配的词',
                                ),
                              ),
                            ),
                    ),
                  ),
          ),
          if (!keyboard && _selected.isNotEmpty)
            Padding(
              padding: const EdgeInsets.fromLTRB(8, 8, 14, 10),
              child: Row(
                children: [
                  IconButton(
                    tooltip: '清空勾选',
                    onPressed: () => setState(_selected.clear),
                    icon: const Icon(Icons.close),
                  ),
                  if (scope.returnWords case final send?)
                    TextButton(
                      style: TextButton.styleFrom(
                        padding: const EdgeInsets.symmetric(horizontal: 6),
                      ),
                      onPressed: () => send([
                        for (final word in _selected)
                          VocabularyEntry(
                            word: word,
                            meaning: _book?[word]?.gloss ?? '',
                          ),
                      ]),
                      child: const Text('带回选词'),
                    ),
                  if (scope.canWrite)
                    TextButton(
                      onPressed: () => openMemo(context, _selected.toList()),
                      child: const Text('墨墨操作'),
                    ),
                  Expanded(
                    child: ElevatedButton(
                      onPressed: practice.isEmpty
                          ? null
                          : () => _flash(practice),
                      child: Text('原句复练 · ${practice.length}'),
                    ),
                  ),
                ],
              ),
            ),
        ],
      ),
    );
  }
}
