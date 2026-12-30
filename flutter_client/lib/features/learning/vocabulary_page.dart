import 'package:material_ui/material_ui.dart';

import '../../app/theme.dart';
import '../../core/utils/word_utils.dart';
import 'flash_page.dart';
import '../exams/paper_words_page.dart';
import 'learning_models.dart';
import 'learning_scope.dart';
import 'memo_page.dart';
import 'word_sheet.dart';

class VocabularyPage extends StatefulWidget {
  const VocabularyPage({super.key});
  @override
  State<VocabularyPage> createState() => _VocabularyPageState();
}

class _VocabularyPageState extends State<VocabularyPage> {
  List<WordInfo>? _items;
  final _selected = <String>{};
  String _query = '', _filter = '全部';
  bool _loading = false;
  Object? _error;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_items == null && !_loading && _error == null) _load();
  }

  Future<void> _load() async {
    if (_loading) return;
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final items = await LearningScope.of(context).api.vocabulary();
      _items = items;
      _selected.retainAll(items.map((e) => e.word));
    } catch (e) {
      _error = e;
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _flash({bool selected = false}) async {
    if (ModalRoute.isCurrentOf(context) != true) return;
    final words = selected ? _selected.toList() : null;
    if (words != null && words.length > 10) {
      notifyLearner(context, '原句复练每轮最多 10 个词。');
      return;
    }
    if (selected &&
        _items!.any((e) => _selected.contains(e.word) && e.examples.isEmpty)) {
      notifyLearner(context, '请取消勾选暂无原句的词。');
      return;
    }
    await Navigator.push<void>(
      context,
      MaterialPageRoute(builder: (_) => FlashPage(words: words)),
    );
    if (mounted) await _load();
  }

  Future<void> _remove(WordInfo word) async {
    final yes = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text('取消收藏 ${word.word}？'),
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
    if (!mounted || yes != true || _loading) return;
    setState(() => _loading = true);
    try {
      await LearningScope.of(context).api.remove(word.word);
      _selected.remove(word.word);
    } catch (e) {
      if (mounted) notifyLearner(context, learningError(e));
    } finally {
      _loading = false;
    }
    if (mounted) await _load();
  }

  Widget _row(WordInfo word, bool write) {
    return Row(
      children: [
        Checkbox(
          value: _selected.contains(word.word),
          semanticLabel: '选择 ${word.word}',
          onChanged: !write && word.examples.isEmpty
              ? null
              : (value) => setState(() {
                  if (value == true) {
                    _selected.add(word.word);
                  } else {
                    _selected.remove(word.word);
                  }
                }),
        ),
        Expanded(
          child: InkWell(
            onTap: () => showWordSheet(
              context,
              word.word,
              meaning: word.meaning,
              phonetic: word.phonetic,
              examples: word.examples,
            ),
            child: Padding(
              padding: const EdgeInsets.symmetric(vertical: 14),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    word.word,
                    style: readingStyle.copyWith(
                      fontWeight: FontWeight.w600,
                      height: 1.35,
                    ),
                  ),
                  if (word.meaning.isNotEmpty)
                    Text(
                      word.meaning,
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                    ),
                  Text(
                    [
                      if (word.mastery.isNotEmpty) word.mastery,
                      word.examples.isEmpty
                          ? '暂无原句'
                          : '${word.examples.length} 条原句',
                    ].join(' · '),
                    style: Theme.of(context).textTheme.bodySmall,
                  ),
                ],
              ),
            ),
          ),
        ),
        if (word.saved)
          IconButton(
            tooltip: '取消收藏 ${word.word}',
            onPressed: _loading ? null : () => _remove(word),
            icon: const Icon(Icons.bookmark, color: AppColors.green),
          ),
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    final write = LearningScope.of(context).canWrite;
    final items = (_items ?? <WordInfo>[]).where((e) {
      if (_query.isNotEmpty &&
          !normalizeWord(e.word).contains(_query) &&
          !e.meaning.contains(_query)) {
        return false;
      }
      return switch (_filter) {
        '已收藏' => e.saved,
        '待复习' => e.due,
        '有原句' => e.examples.isNotEmpty,
        _ => true,
      };
    }).toList();
    final keyboard = MediaQuery.viewInsetsOf(context).bottom > 0;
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
          if (_items != null) ...[
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 6),
              child: TextField(
                decoration: const InputDecoration(
                  prefixIcon: Icon(Icons.search),
                  hintText: '搜索单词或释义',
                ),
                onChanged: (v) => setState(() => _query = normalizeWord(v)),
              ),
            ),
            if (!keyboard)
              Align(
                alignment: Alignment.centerLeft,
                child: SingleChildScrollView(
                  scrollDirection: Axis.horizontal,
                  padding: const EdgeInsets.symmetric(horizontal: 20),
                  child: Row(
                    children: [
                      for (final label in ['全部', '已收藏', '待复习', '有原句'])
                        Padding(
                          padding: const EdgeInsets.only(right: 8),
                          child: ChoiceChip(
                            label: Text(label),
                            showCheckmark: false,
                            selected: _filter == label,
                            onSelected: (_) => setState(() => _filter = label),
                          ),
                        ),
                    ],
                  ),
                ),
              ),
          ],
          if (_loading) const LinearProgressIndicator(minHeight: 2),
          if (_error != null && _items != null)
            TextButton(onPressed: _load, child: const Text('刷新失败，点此重试')),
          Expanded(
            child: _items == null
                ? _error == null
                      ? const SizedBox.shrink()
                      : LoadProblem(_error!, _load)
                : RefreshIndicator(
                    onRefresh: _load,
                    child: ListView.separated(
                      padding: const EdgeInsets.fromLTRB(10, 6, 14, 26),
                      physics: const AlwaysScrollableScrollPhysics(),
                      keyboardDismissBehavior:
                          ScrollViewKeyboardDismissBehavior.onDrag,
                      itemCount: items.isEmpty ? 1 : items.length,
                      separatorBuilder: (_, _) => const Divider(indent: 48),
                      itemBuilder: (_, i) => items.isEmpty
                          ? Padding(
                              padding: const EdgeInsets.only(top: 64),
                              child: Center(
                                child: Text(
                                  _items!.isEmpty ? '阅读时点单词，可收藏原句' : '没有匹配的词',
                                ),
                              ),
                            )
                          : _row(items[i], write),
                    ),
                  ),
          ),
          if (!keyboard && _selected.isNotEmpty)
            Padding(
              padding: const EdgeInsets.fromLTRB(10, 8, 16, 12),
              child: Row(
                children: [
                  IconButton(
                    tooltip: '清空勾选',
                    onPressed: () => setState(_selected.clear),
                    icon: const Icon(Icons.close),
                  ),
                  if (write)
                    TextButton(
                      onPressed: () => openMemo(context, _selected.toList()),
                      child: const Text('墨墨操作'),
                    ),
                  Expanded(
                    child: ElevatedButton(
                      onPressed: () => _flash(selected: true),
                      child: Text('原句复练 · ${_selected.length}'),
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
