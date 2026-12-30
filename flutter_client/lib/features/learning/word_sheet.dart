import 'package:material_ui/material_ui.dart';

import '../../app/theme.dart';
import '../../core/utils/word_utils.dart';
import '../story/story.dart';
import 'learning_models.dart';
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
    required this.meaning,
    required this.phonetic,
    required this.surface,
    required this.examples,
    required this.origin,
    required this.saved,
  });
  final String word, meaning, phonetic, surface;
  final List<Example> examples;
  final Origin? origin;
  final bool saved;

  @override
  State<_WordSheet> createState() => _WordSheetState();
}

class _WordSheetState extends State<_WordSheet> {
  Future<Definition>? _lookup;
  bool _saving = false;
  String? _error;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _lookup ??= LearningScope.of(context).api.dictionary(widget.word);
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
              final examples = <String, Example>{};
              for (final e in [...widget.examples, ...?data?.examples]) {
                if (e.en.isNotEmpty) examples.putIfAbsent(e.en, () => e);
              }
              final phonetic = data?.phonetic ?? widget.phonetic;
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
                  if (widget.origin != null) ...[
                    const SizedBox(height: 20),
                    ElevatedButton.icon(
                      onPressed: widget.saved || _saving ? null : _save,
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
                    if (_error != null)
                      Text(
                        _error!,
                        style: const TextStyle(color: AppColors.red),
                      ),
                  ],
                  if (snapshot.hasError)
                    TextButton(
                      onPressed: () => setState(
                        () =>
                            _lookup = LearningScope.of(context).api
                                .dictionary(widget.word),
                      ),
                      child: const Text('查词失败，重试'),
                    )
                  else if (data == null)
                    const Padding(
                      padding: EdgeInsets.only(top: 16),
                      child: LinearProgressIndicator(),
                    )
                  else if (meanings.isEmpty && examples.isEmpty)
                    const Text('暂无释义和例句'),
                  if (examples.isNotEmpty) ...[
                    const SizedBox(height: 26),
                    Text('一词多境', style: theme.titleMedium),
                    for (final e in examples.values) ...[
                      const Divider(height: 28),
                      if (e.title.isNotEmpty)
                        Text(e.title, style: theme.bodySmall),
                      Text.rich(
                        _highlight(e),
                        style: readingStyle.copyWith(fontSize: 18),
                      ),
                      if (e.meaning.isNotEmpty)
                        Text(
                          e.meaning,
                          style: const TextStyle(
                            color: AppColors.green,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                      if (e.zh.isNotEmpty) Text(e.zh, style: theme.bodyMedium),
                    ],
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
    final surface = normalizeWord(example.surface);
    if (surface.isEmpty) return TextSpan(text: text);
    var cursor = 0;
    final spans = <TextSpan>[];
    for (final token in Cloze.tokens.allMatches(text)) {
      if (normalizeWord(token[0]!) != surface) continue;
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
