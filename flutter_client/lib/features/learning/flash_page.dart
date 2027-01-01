import 'package:material_ui/material_ui.dart';

import '../../app/theme.dart';
import '../../core/models/vocabulary.dart';
import '../../core/models/practice_draft.dart';
import 'learning_models.dart';
import 'learning_scope.dart';
import 'word_sheet.dart';
import 'example_reader.dart';

class FlashPage extends StatefulWidget {
  const FlashPage({
    super.key,
    this.words,
    this.sources,
    this.reader,
    this.exam,
  });
  final ExampleReader? reader;
  final String? exam;
  final List<PaperSource>? sources;
  final List<String>? words;

  @override
  State<FlashPage> createState() => _FlashPageState();
}

class _FlashPageState extends State<FlashPage> {
  Future<List<FlashItem>>? _load;
  int _index = 0;
  PracticeDraft _draft = PracticeDraft();
  FlashScore? _result;
  String? _error;
  bool _busy = false;
  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _load ??= _fetch();
  }

  Future<List<FlashItem>> _fetch() {
    final api = LearningScope.of(context).api;
    return widget.sources == null
        ? api.flash(widget.words)
        : api.paperFlash(widget.words!, widget.sources!);
  }

  void _reset([List<FlashItem>? mistakes]) {
    setState(() {
      _load = mistakes == null ? _fetch() : Future.value(mistakes);
      _index = 0;
      _draft = PracticeDraft();
      _result = null;
      _error = null;
    });
  }

  Future<void> _submit(List<FlashItem> cards) async {
    if (_busy || _result != null || _draft.answers.length != cards.length) {
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
      _draft = _draft.forSubmission();
    });
    try {
      _result = await LearningScope.of(context).api.grade(cards, [
        for (var i = 1; i <= cards.length; i++) _draft.answers['$i']!,
      ], _draft.attemptId!);
    } catch (e) {
      _error = learningError(e);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(
      title: Text(
        widget.sources != null
            ? '真题复练'
            : widget.words == null
            ? '错词闪练'
            : '原句复练',
      ),
    ),
    body: SafeArea(
      child: FutureBuilder<List<FlashItem>>(
        future: _load,
        builder: (context, snapshot) {
          if (snapshot.hasError) return LoadProblem(snapshot.error!, _reset);
          if (snapshot.connectionState != ConnectionState.done ||
              snapshot.data == null) {
            return const Center(child: CircularProgressIndicator());
          }
          final cards = snapshot.data!;
          if (cards.isEmpty) return const Center(child: Text('暂无可闪练的错词'));
          final result = _result;
          if (result != null) return _summary(cards, result);
          final item = cards[_index];
          final answer = _draft.answers['${_index + 1}'];
          final last = _index == cards.length - 1;
          return ListView(
            key: ValueKey(_index),
            padding: const EdgeInsets.fromLTRB(24, 14, 24, 24),
            children: [
              Text(
                '${_index + 1} / ${cards.length}',
                style: Theme.of(context).textTheme.bodySmall,
              ),
              const SizedBox(height: 10),
              LinearProgressIndicator(value: (_index + 1) / cards.length),
              const SizedBox(height: 30),
              Text(
                item.prompt,
                style: readingStyle.copyWith(fontSize: 23, height: 1.55),
              ),
              if (item.translation.isNotEmpty)
                Padding(
                  padding: const EdgeInsets.only(top: 14),
                  child: Text(
                    item.translation,
                    style: const TextStyle(color: AppColors.muted),
                  ),
                ),
              const SizedBox(height: 26),
              for (final option in item.options) ...[
                ListTile(
                  contentPadding: const EdgeInsets.symmetric(horizontal: 10),
                  tileColor: answer == option
                      ? AppColors.tint
                      : Colors.transparent,
                  selected: answer == option,
                  enabled: !_busy,
                  leading: Icon(
                    answer == option
                        ? Icons.radio_button_checked
                        : Icons.radio_button_off,
                  ),
                  title: Text(option, style: readingStyle),
                  onTap: () => setState(() {
                    _draft = _draft.edit(_index + 1, option);
                    _error = null;
                  }),
                ),
                const Divider(),
              ],
              if (_error != null)
                Padding(
                  padding: const EdgeInsets.only(top: 14),
                  child: Text(
                    _error!,
                    style: const TextStyle(color: AppColors.red),
                  ),
                ),
              const SizedBox(height: 24),
              Row(
                children: [
                  if (_index > 0)
                    TextButton(
                      onPressed: _busy ? null : () => setState(() => _index--),
                      child: const Text('上一题'),
                    ),
                  Expanded(
                    child: ElevatedButton(
                      onPressed: _busy || answer == null
                          ? null
                          : () => last
                                ? _submit(cards)
                                : setState(() => _index++),
                      child: Text(
                        _busy
                            ? '提交中…'
                            : last
                            ? (_error == null ? '提交闪练' : '重试提交')
                            : '下一题',
                      ),
                    ),
                  ),
                ],
              ),
            ],
          );
        },
      ),
    ),
  );

  Widget _summary(List<FlashItem> cards, FlashScore result) => ListView(
    padding: const EdgeInsets.fromLTRB(24, 16, 24, 28),
    children: [
      Text(
        '答对 ${result.correct} / ${cards.length}',
        style: Theme.of(context).textTheme.headlineMedium,
      ),
      const SizedBox(height: 16),
      for (final (i, item) in cards.indexed) ...[
        const Divider(height: 30),
        Row(
          children: [
            Icon(
              result.results[i]
                  ? Icons.check_circle_outline
                  : Icons.cancel_outlined,
              color: result.results[i] ? AppColors.green : AppColors.red,
              semanticLabel: result.results[i] ? '正确' : '错误',
            ),
            const SizedBox(width: 10),
            Expanded(
              child: Text(
                item.surface,
                style: readingStyle.copyWith(fontWeight: FontWeight.bold),
              ),
            ),
            if (widget.reader != null)
              IconButton(
                tooltip: '查词 ${item.word}',
                icon: const Icon(Icons.menu_book_outlined),
                onPressed: () => showWordSheet(
                  context,
                  item.word,
                  surface: item.surface,
                  meaning: item.meaning,
                  reader: widget.reader,
                ),
              ),
          ],
        ),
        if (!result.results[i])
          Text(
            '你的答案  ${_draft.answers['${i + 1}']}',
            style: const TextStyle(color: AppColors.red),
          ),
        if (item.meaning.isNotEmpty) Text(item.meaning),
        const SizedBox(height: 8),
        Text(
          item.prompt.replaceAll('______', item.surface),
          style: readingStyle.copyWith(fontSize: 17),
        ),
        if (item.translation.isNotEmpty)
          Text(item.translation, style: Theme.of(context).textTheme.bodySmall),
      ],
      const SizedBox(height: 26),
      ElevatedButton(
        onPressed: () => Navigator.pop(context),
        child: Text(widget.sources != null ? '返回清单' : '返回词库'),
      ),
      if (result.correct < cards.length)
        if (LearningScope.of(context).returnWords case final send?)
          OutlinedButton.icon(
            onPressed: () => send([
              for (final (i, card) in cards.indexed)
                if (!result.results[i])
                  VocabularyEntry(word: card.word, meaning: card.meaning),
            ], exam: widget.exam),
            icon: const Icon(Icons.playlist_add),
            label: const Text('错词带回选词'),
          ),
      if (widget.sources == null && result.correct < cards.length)
        TextButton.icon(
          onPressed: () => _reset([
            for (final (i, card) in cards.indexed)
              if (!result.results[i]) card,
          ]),
          icon: const Icon(Icons.replay),
          label: const Text('只练错词'),
        ),
      TextButton(onPressed: _reset, child: const Text('再练一轮')),
    ],
  );
}
