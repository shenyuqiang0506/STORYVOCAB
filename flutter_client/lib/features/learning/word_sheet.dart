import 'package:material_ui/material_ui.dart';

import '../../app/theme.dart';
import '../../core/utils/word_utils.dart';
import '../story/story.dart';
import 'learning_models.dart';
import 'example_reader.dart';
import 'exam_word_index.dart';
import 'word_history.dart';
import '../mobile/mobile_tools.dart';
import 'learning_scope.dart';

typedef Origin = ({String id, int sentence, bool target});

Future<bool> showWordSheet(
  BuildContext context,
  String word, {
  String meaning = '',
  String phonetic = '',
  String surface = '',
  List<Example> examples = const [],
  Origin? origin,
  ExampleReader? reader,
  WordInfo? entry,
  ValueChanged<int>? onLocate,
  Future<void> Function()? onChanged,
  bool saved = false,
}) async {
  final changed = await showModalBottomSheet<bool>(
    context: context,
    isScrollControlled: true,
    useSafeArea: true,
    showDragHandle: true,
    backgroundColor: AppColors.paper,
    shape: const RoundedRectangleBorder(
      borderRadius: BorderRadius.vertical(top: Radius.circular(12)),
    ),
    builder: (_) => _WordSheet(
      word: word,
      reader: reader,
      entry: entry,
      onLocate: onLocate,
      onChanged: onChanged,
      meaning: meaning,
      surface: surface,
      phonetic: phonetic,
      examples: examples,
      origin: origin,
      saved: saved,
    ),
  );
  return changed == true;
}

class _WordSheet extends StatefulWidget {
  const _WordSheet({
    required this.word,
    required this.reader,
    required this.entry,
    required this.onLocate,
    required this.onChanged,
    required this.meaning,
    required this.phonetic,
    required this.surface,
    required this.examples,
    required this.origin,
    required this.saved,
  });
  final String word, meaning, phonetic, surface;
  final ExampleReader? reader;
  final WordInfo? entry;
  final ValueChanged<int>? onLocate;
  final Future<void> Function()? onChanged;
  final List<Example> examples;
  final Origin? origin;
  final bool saved;

  @override
  State<_WordSheet> createState() => _WordSheetState();
}

class _WordSheetState extends State<_WordSheet> {
  Future<Definition>? _lookup;
  late List<Example> _examples = mergeExamples(widget.examples, []);
  Future<Definition> _fetch() async {
    final result = await LearningScope.of(context).api.dictionary(widget.word);
    _examples = mergeExamples(widget.examples, result.examples);
    return result;
  }

  bool _saving = false;
  String? _error;
  final _saved = <Example>{};
  Example? _working;
  Example? _failed;
  late final _index = ExamWordIndex.load();

  Future<void> _act(Example e, {String? save}) async {
    if (_working != null || _saving) return;
    setState(() {
      _working = e;
      _failed = null;
      _error = null;
    });
    try {
      if (save != null) {
        await widget.reader!.save(context, e, save);
        _saved.add(e);
      } else if (widget.origin?.id == e.id && widget.onLocate != null) {
        final ref = await widget.reader!.resolve(e);
        if (mounted && ModalRoute.isCurrentOf(context) == true) {
          Navigator.pop(context);
          widget.onLocate!(ref.sentence);
        }
        return;
      } else {
        await widget.reader!.open(context, e);
      }
      if (mounted) await widget.onChanged?.call();
    } catch (error) {
      _failed = e;
      _error = learningError(error);
    } finally {
      if (mounted) setState(() => _working = null);
    }
  }

  Widget _example(Example e) {
    final linked = e.id.isNotEmpty && widget.reader != null;
    final canSave = linked && widget.origin == null && widget.onChanged != null;
    final word =
        widget.entry?.word ?? (e.headword.isEmpty ? widget.word : e.headword);
    final pinned = e.pinned || _saved.contains(e);
    final disabled = _working != null || _saving;
    final caption = e.caption.isEmpty ? '查看原文' : e.caption;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        const Divider(height: 24),
        Row(
          children: [
            Expanded(
              child: linked
                  ? InkWell(
                      onTap: disabled ? null : () => _act(e),
                      child: Padding(
                        padding: const EdgeInsets.symmetric(vertical: 12),
                        child: Row(
                          children: [
                            Flexible(
                              child: Text(
                                caption,
                                style: const TextStyle(
                                  color: AppColors.green,
                                  fontWeight: FontWeight.w600,
                                ),
                              ),
                            ),
                            const Icon(Icons.chevron_right, size: 18),
                          ],
                        ),
                      ),
                    )
                  : Text(e.title, style: Theme.of(context).textTheme.bodySmall),
            ),
            if (canSave)
              IconButton(
                tooltip: pinned ? '已收藏此原句' : '收藏 $word 和原句',
                onPressed: disabled || pinned
                    ? null
                    : () => _act(e, save: word),
                icon: Icon(
                  pinned ? Icons.bookmark : Icons.bookmark_add_outlined,
                  color: AppColors.green,
                ),
              ),
          ],
        ),
        if (_working == e) const LinearProgressIndicator(),
        if (_failed == e && _error != null)
          Text(_error!, style: const TextStyle(color: AppColors.red)),
        Text.rich(_highlight(e), style: readingStyle.copyWith(fontSize: 18)),
        if (e.meaning.isNotEmpty)
          Text(
            e.meaning,
            style: const TextStyle(
              color: AppColors.green,
              fontWeight: FontWeight.w600,
            ),
          ),
        if (e.zh.isNotEmpty)
          Text(e.zh, style: Theme.of(context).textTheme.bodyMedium),
      ],
    );
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _lookup ??= _fetch();
  }

  Future<void> _save() async {
    if (_saving || widget.saved) return;
    final origin = widget.origin!;
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      await LearningScope.of(context).api.bookmark(
        origin.id,
        widget.word,
        origin.sentence,
        target: origin.target,
      );
      if (mounted && ModalRoute.isCurrentOf(context) == true) {
        Navigator.pop(context, true);
      }
    } catch (e) {
      if (mounted) {
        setState(() {
          _saving = false;
          _error = learningError(e);
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context).textTheme;
    return SafeArea(
      top: false,
      child: ConstrainedBox(
        constraints: BoxConstraints(
          maxHeight: MediaQuery.sizeOf(context).height * .78,
        ),
        child: SingleChildScrollView(
          padding: const EdgeInsets.fromLTRB(24, 0, 24, 24),
          child: FutureBuilder<Definition>(
            future: _lookup,
            builder: (context, snapshot) {
              final data = snapshot.data;
              final examples = _examples;
              final stories = examples
                  .map((e) => e.id)
                  .where((id) => id.isNotEmpty)
                  .toSet();
              final entry = widget.entry;
              final mastery = data?.mastery ?? entry?.mastery;
              final headword = data?.headword.isNotEmpty == true
                  ? data!.headword
                  : entry?.headword ?? widget.word;
              final phonetic = data?.phonetic.isNotEmpty == true
                  ? data!.phonetic
                  : widget.phonetic;
              final meanings = {widget.meaning, data?.meaning ?? ''}
                ..remove('');
              return Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                mainAxisSize: MainAxisSize.min,
                children: [
                  Row(
                    children: [
                      Expanded(
                        child: Text(
                          widget.word,
                          style: readingStyle.copyWith(
                            fontSize: 32,
                            fontWeight: FontWeight.w600,
                            height: 1.25,
                          ),
                        ),
                      ),
                      SpeakButton(widget.word),
                    ],
                  ),
                  if (normalizeWord(headword) != normalizeWord(widget.word))
                    Text('词典原形  $headword', style: theme.bodyMedium),
                  FutureBuilder<ExamWordIndex>(
                    future: _index,
                    builder: (context, result) {
                      final tags =
                          result.data?.tags(widget.word, headword) ?? {};
                      if (tags.isEmpty) return const SizedBox.shrink();
                      return Text(
                        examLists.entries
                            .where((item) => tags.contains(item.key))
                            .map((e) => e.value)
                            .join(' · '),
                        style: theme.bodySmall,
                      );
                    },
                  ),
                  if (widget.surface.isNotEmpty &&
                      widget.surface != widget.word)
                    Text('文中词形  ${widget.surface}', style: theme.bodySmall),
                  if (phonetic.isNotEmpty)
                    Text(phonetic, style: theme.bodySmall),
                  for (final meaning in meanings)
                    Padding(
                      padding: const EdgeInsets.only(top: 10),
                      child: Text(meaning),
                    ),
                  if (mastery != null)
                    Padding(
                      padding: const EdgeInsets.only(top: 14),
                      child: MasteryLine(mastery),
                    ),
                  if (widget.origin != null) ...[
                    const SizedBox(height: 20),
                    ElevatedButton.icon(
                      onPressed: widget.saved || _saving || _working != null
                          ? null
                          : _save,
                      icon: Icon(
                        widget.saved
                            ? Icons.bookmark
                            : Icons.bookmark_add_outlined,
                      ),
                      label: Text(
                        widget.saved
                            ? '已收藏此原句'
                            : _saving
                            ? '收藏中…'
                            : '收藏单词和原句',
                      ),
                    ),
                    if (_error != null && _failed == null)
                      Text(
                        _error!,
                        style: const TextStyle(color: AppColors.red),
                      ),
                  ],
                  if (snapshot.hasError)
                    TextButton(
                      onPressed: () => setState(() {
                        _lookup = _fetch();
                      }),
                      child: const Text('查词失败，重试'),
                    )
                  else if (data == null)
                    const Padding(
                      padding: EdgeInsets.only(top: 16),
                      child: LinearProgressIndicator(),
                    )
                  else if (meanings.isEmpty)
                    Text(
                      examples.isEmpty ? '暂无释义和例句' : '暂无词典释义',
                      style: theme.bodySmall,
                    ),
                  if (data?.maimemo == true &&
                      LearningScope.of(context).canQuery)
                    WordHistory(
                      widget.surface.isEmpty ? widget.word : widget.surface,
                      headword,
                    ),
                  if (examples.isNotEmpty) ...[
                    const SizedBox(height: 20),
                    Wrap(
                      crossAxisAlignment: WrapCrossAlignment.center,
                      spacing: 12,
                      children: [
                        Text('一词多境', style: theme.titleMedium),
                        Text(
                          [
                            if (stories.isNotEmpty) '${stories.length} 篇',
                            '${examples.length} 条原句',
                          ].join(' · '),
                          style: theme.bodySmall,
                        ),
                      ],
                    ),
                    for (final example in examples) _example(example),
                  ],
                ],
              );
            },
          ),
        ),
      ),
    );
  }

  TextSpan _highlight(Example example) {
    final text = example.en;
    if (example.hits.isEmpty) return TextSpan(text: text);
    var cursor = 0;
    final spans = <TextSpan>[];
    for (final token in Cloze.tokens.allMatches(text)) {
      if (!example.hits.contains(normalizeWord(token[0]!))) continue;
      spans.add(TextSpan(text: text.substring(cursor, token.start)));
      spans.add(
        TextSpan(
          text: token[0],
          style: const TextStyle(backgroundColor: AppColors.highlight),
        ),
      );
      cursor = token.end;
    }
    spans.add(TextSpan(text: text.substring(cursor)));
    return TextSpan(children: spans);
  }
}
