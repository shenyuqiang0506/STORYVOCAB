import 'package:material_ui/material_ui.dart';

import '../../app/theme.dart';
import '../../core/storage/study_draft_store.dart';
import '../../core/utils/word_utils.dart';
import '../learning/learning_scope.dart';
import '../learning/translation_page.dart';
import '../learning/feedback_page.dart';
import '../learning/memo_page.dart';
import '../learning/learning_models.dart';
import '../learning/reading_quiz_page.dart';
import '../learning/reading_review.dart';
import '../learning/reading_paragraph.dart';
import '../learning/word_sheet.dart';
import '../learning/example_reader.dart';
import '../mobile/listening_page.dart';
import '../mobile/mobile_tools.dart';
import '../practice/practice_history_page.dart';
import '../practice/practice_page.dart';
import 'story.dart';
import '../exams/paper_page.dart';
import 'story_api.dart';

class StoryPage extends StatefulWidget {
  const StoryPage({
    super.key,
    required this.story,
    required StoryApi this.api,
    required StudyDraftStore this.drafts,
    required this.scope,
    this.initialSentence = 0,
  });
  const StoryPage.offline({super.key, required this.story})
    : initialSentence = 0,
      api = null,
      drafts = null,
      scope = '';
  final int initialSentence;
  final Story story;
  final StoryApi? api;
  final StudyDraftStore? drafts;
  bool get offline => api == null;
  final String scope;

  @override
  State<StoryPage> createState() => _StoryPageState();
}

class _StoryPageState extends State<StoryPage> with WidgetsBindingObserver {
  final _anchor = GlobalKey();
  late int _focus = widget.initialSentence;
  final _elapsed = Stopwatch();
  bool _current = false;
  late final _index = ReadingIndex(widget.story)..addSaved(_saved);
  final _enabled = {'forget', 'vague', 'due', 'saved'};
  final _selected = <String>{};
  int _newWords = 0;

  bool get _onlineReading =>
      !widget.offline &&
      widget.story.summary.source != 'ai' &&
      LearningScope.maybeOf(context) != null;
  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _current = ModalRoute.isCurrentOf(context) == true;
    didChangeAppLifecycleState(
      WidgetsBinding.instance.lifecycleState ?? AppLifecycleState.resumed,
    );
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (_current && state == AppLifecycleState.resumed) {
      _elapsed.start();
    } else {
      _elapsed.stop();
    }
  }

  void _locate(int sentence) {
    setState(() => _focus = sentence);
    WidgetsBinding.instance.addPostFrameCallback((_) {
      final target = _anchor.currentContext;
      if (mounted && target != null) {
        Scrollable.ensureVisible(target, alignment: .3);
      }
    });
  }

  void _addSaved(Set<(String, int)> origins) {
    if (!mounted) return;
    setState(() {
      _saved.addAll(origins);
      _newWords += origins
          .map((o) => o.$1)
          .toSet()
          .difference(_index.savedHere)
          .length;
      _index.addSaved(origins);
    });
  }

  Future<void> _review() async {
    final elapsed = _elapsed.elapsed;
    final sentence = await Navigator.push<int>(
      context,
      MaterialPageRoute(
        builder: (_) => ReadingReview(
          story: widget.story,
          index: _index,
          elapsed: elapsed,
          onSaved: _addSaved,
          practice: _practice,
          selection: _selected,
          newWords: _newWords,
        ),
      ),
    );
    if (mounted && sentence != null) _locate(sentence);
  }

  Future<void> _quiz() async {
    await Navigator.push<void>(
      context,
      MaterialPageRoute(
        builder: (_) => ReadingQuizPage(
          story: widget.story,
          api: widget.api!,
          drafts: widget.drafts!,
          scope: widget.scope,
          lines: _lines,
        ),
      ),
    );
    if (mounted) setState(() {});
  }

  bool _translated = false;
  final _scroll = ScrollController(keepScrollOffset: false);
  late final _cloze = Cloze(widget.story.vocabulary);
  late final _reading = widget.story.reading;
  late final _lines = [..._reading.lines];
  late final _saved = {..._reading.saved};
  late bool _finished = _reading.progress == 10000;
  bool _dragged = false;
  bool _sending = false;
  int? _queued;
  int? _failed;
  int? _lastPosition;

  bool get _track =>
      LearningScope.maybeOf(context) != null &&
      (widget.story.summary.source != 'ai' ||
          LearningScope.of(context).library
                  ?.contains(widget.story.summary.id) ==
              true);

  Future<void> _cache() async {
    final library = LearningScope.of(context).library!;
    try {
      await library.save(widget.story, _lines, position: _lastPosition);
      if (mounted) {
        setState(() {});
        notifyLearner(context, '已保存到离线阅读');
      }
    } catch (_) {
      if (mounted) notifyLearner(context, '保存失败，请检查剩余空间。');
    }
  }

  void _listen() {
    final sentences = [
      for (final p in _lines)
        for (final l in p)
          if (l.en.trim().isNotEmpty) l.en,
    ];
    if (sentences.isEmpty) return;
    Navigator.push<void>(
      context,
      MaterialPageRoute(
        builder: (_) => ListeningPage(
          sentences: sentences,
          words: widget.story.vocabulary.map((e) => e.word).toList(),
        ),
      ),
    );
  }

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted && _anchor.currentContext != null) {
        Scrollable.ensureVisible(_anchor.currentContext!, alignment: .3);
        return;
      }
      if (!mounted ||
          !_scroll.hasClients ||
          _reading.position <= 0 ||
          _reading.position >= 10000) {
        return;
      }
      _scroll.jumpTo(
        _scroll.position.maxScrollExtent * _reading.position / 10000,
      );
    });
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _elapsed.stop();
    _scroll.dispose();
    super.dispose();
  }

  Future<void> _record(int position) async {
    _lastPosition = position;
    _queued = position;
    if (_sending) return;
    _sending = true;
    final learning = LearningScope.of(context);
    while (mounted && _queued != null) {
      final current = _queued!;
      _queued = null;
      try {
        final id = widget.story.summary.id;
        if (learning.library?.contains(id) == true) {
          await learning.library!.record(id, current);
        } else if (!widget.offline) {
          await learning.api.savePosition(id, current);
        }
        if (mounted && (_failed != null || current == 10000)) {
          setState(() {
            _failed = null;
            if (current == 10000) _finished = true;
          });
        }
      } catch (e) {
        if (mounted) setState(() => _failed = current);
      }
    }
    _sending = false;
  }

  Future<void> _showWord(String surface, int? group, int sentence) async {
    final target = group == null ? null : widget.story.vocabulary[group - 1];
    final word = target?.word ?? normalizeWord(surface);
    if (LearningScope.maybeOf(context) == null) return;
    if (widget.offline) {
      await showModalBottomSheet<void>(
        context: context,
        useSafeArea: true,
        builder: (_) => SafeArea(
          child: Padding(
            padding: const EdgeInsets.all(20),
            child: ListTile(
              title: Text(word, style: readingStyle),
              subtitle: Text(target?.meaning ?? ''),
              trailing: SpeakButton(surface),
            ),
          ),
        ),
      );
      return;
    }
    final key = (normalizeWord(word), sentence);
    final saved = await showWordSheet(
      context,
      word,
      meaning: target?.meaning ?? '',
      surface: surface,
      origin: (
        id: widget.story.summary.id,
        sentence: sentence,
        target: target != null,
      ),
      saved: _saved.contains(key),
      reader: ExampleReader(widget.api!, widget.drafts!, widget.scope),
      onLocate: _locate,
    );
    if (mounted && saved) {
      _addSaved({key});
      notifyLearner(context, '已收藏到词库');
    }
  }

  Future<void> _translate(int index) async {
    if (!LearningScope.of(context).canTranslate) return;
    final lines = await LearningScope.of(context).api
        .translate(widget.story.summary.id, index);
    if (!mounted) return;
    setState(() {
      _lines[index] = lines;
    });
  }

  List<Widget> _paragraphs() {
    final panels = <Widget>[];
    final underlines = <String, Color>{};
    if (_onlineReading) {
      for (final word in _index.words.values) {
        for (final key in readingMarks.keys) {
          if (_enabled.contains(key) && word.marks.contains(key)) {
            for (final form in word.forms) {
              underlines[form] = markColors[key]!;
            }
            break;
          }
        }
      }
    }
    final canTranslate =
        !widget.offline && LearningScope.maybeOf(context)?.canTranslate == true;
    var first = 1;
    for (final (i, lines) in _lines.indexed) {
      panels.add(
        ReadingParagraph(
          key: ValueKey('paragraph-$i'),
          lines: lines,
          focused: _focus,
          anchor: _anchor,
          underlines: underlines,
          first: first,
          expanded: _translated,
          translation: widget.story.paragraphs[i].translation,
          analyses: _reading.analyses,
          cloze: _cloze,
          onWord: _showWord,
          onTranslate: !canTranslate ? null : () => _translate(i),
        ),
      );
      first += lines.length;
    }
    return panels;
  }

  Widget _source() {
    final attribution = _reading.attribution;
    return ExpansionTile(
      title: const Text('原文与许可'),
      tilePadding: EdgeInsets.zero,
      expandedCrossAxisAlignment: CrossAxisAlignment.start,
      children: [
        for (final key in [
          'original_title',
          'publication',
          'authors',
          'date',
          'url',
          'copyright',
          'license',
          'changes',
        ])
          if (attribution[key] != null)
            Padding(
              padding: const EdgeInsets.only(bottom: 8),
              child: SelectableText(
                attribution[key] is List
                    ? (attribution[key] as List).join(' · ')
                    : attribution[key].toString(),
              ),
            ),
      ],
    );
  }

  bool _openingBank = false;
  Future<void> _bank() async {
    if (_openingBank) return;
    setState(() => _openingBank = true);
    try {
      final paper = await LearningScope.of(context).api.exams
          .fromStory(widget.story.summary.id);
      if (mounted) {
        await Navigator.push(
          context,
          MaterialPageRoute(
            builder: (_) =>
                PaperPage(paper: paper, drill: paper.progress == 'drilling'),
          ),
        );
      }
    } catch (e) {
      if (mounted) notifyLearner(context, learningError(e));
    } finally {
      if (mounted) setState(() => _openingBank = false);
    }
  }

  Future<void> _practice([Story? custom]) async {
    await Navigator.push<void>(
      context,
      MaterialPageRoute(
        builder: (_) => PracticePage(
          story: custom ?? widget.story,
          api: widget.api!,
          drafts: widget.drafts!,
          scope: widget.scope,
        ),
      ),
    );
    if (mounted) setState(() {});
  }

  Future<void> _history() async {
    await Navigator.push<void>(
      context,
      MaterialPageRoute(
        builder: (_) => PracticeHistoryPage(
          story: widget.story,
          api: widget.api!,
          scope: widget.scope,
          drafts: widget.drafts!,
        ),
      ),
    );
    if (mounted) setState(() {});
  }

  Widget _translation(String text) => Padding(
    padding: const EdgeInsets.only(top: 10),
    child: Text(
      text,
      style: const TextStyle(fontSize: 16, height: 1.7, color: AppColors.muted),
    ),
  );

  @override
  Widget build(BuildContext context) {
    final story = widget.story;
    final quiz = _onlineReading && _reading.questions.isNotEmpty;
    final score = _reading.comprehension;

    final library = LearningScope.maybeOf(context)?.library;
    final cached = library?.contains(story.summary.id) == true;
    final resume =
        widget.drafts?.readPractice(widget.scope, story.summary.id) != null;
    return Scaffold(
      appBar: AppBar(
        title: const Text('精读'),
        actions: [
          IconButton(
            tooltip: '发音与听写',
            onPressed: _listen,
            icon: const Icon(Icons.headphones),
          ),
          if (!widget.offline && library?.available == true)
            IconButton(
              tooltip: cached ? '更新离线副本' : '保存到离线阅读',
              onPressed: _cache,
              icon: Icon(
                cached ? Icons.download_done : Icons.download_outlined,
              ),
            ),
          if (story.hasTranslation ||
              (!widget.offline &&
                  LearningScope.maybeOf(context)?.canTranslate == true) ||
              _lines.any((p) => p.any((line) => line.zh.isNotEmpty)))
            TextButton.icon(
              onPressed: () => setState(() => _translated = !_translated),
              icon: const Icon(Icons.translate, size: 19),
              label: Text(_translated ? '隐藏译文' : '显示译文'),
            ),
        ],
      ),
      body: SafeArea(
        child: Column(
          children: [
            Expanded(
              child: NotificationListener<ScrollEndNotification>(
                onNotification: (event) {
                  if (event.depth != 0 ||
                      event.dragDetails == null && !_dragged) {
                    return false;
                  }
                  _dragged = false;
                  final metrics = event.metrics;
                  if (_track && metrics.maxScrollExtent > 0) {
                    _record(
                      (metrics.pixels / metrics.maxScrollExtent * 10000)
                          .round()
                          .clamp(0, 10000),
                    );
                  }
                  return false;
                },
                child: NotificationListener<ScrollStartNotification>(
                  onNotification: (event) {
                    if (event.depth == 0 && event.dragDetails != null) {
                      _dragged = true;
                    }
                    return false;
                  },
                  child: SingleChildScrollView(
                    controller: _scroll,
                    padding: const EdgeInsets.fromLTRB(24, 14, 24, 28),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        Text(
                          story.summary.title,
                          style: readingStyle.copyWith(
                            fontSize: 29,
                            height: 1.22,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                        const SizedBox(height: 10),
                        Text(
                          [
                            if (_reading.attribution['publication']
                                case final String source)
                              source,
                            story.summary.caption,
                            ...story.tags,
                          ].join(' · '),
                          style: const TextStyle(
                            color: AppColors.muted,
                            fontSize: 13,
                          ),
                        ),
                        if (_onlineReading)
                          Padding(
                            padding: const EdgeInsets.only(top: 12),
                            child: Wrap(
                              spacing: 8,
                              alignment: WrapAlignment.spaceBetween,
                              children: [
                                TextButton.icon(
                                  onPressed: () =>
                                      showReadingMarks(context, _enabled, () {
                                        if (mounted) setState(() {});
                                      }),
                                  icon: const Icon(
                                    Icons.border_color_outlined,
                                    size: 18,
                                  ),
                                  label: const Text('词汇标记'),
                                ),
                                TextButton.icon(
                                  onPressed: _review,
                                  icon: const Icon(Icons.checklist, size: 20),
                                  label: const Text('阅读总结'),
                                ),
                              ],
                            ),
                          ),
                        Divider(
                          height: _onlineReading ? 24 : 40,
                          color: AppColors.line,
                        ),
                        ..._paragraphs(),
                        if (_reading.attribution.isNotEmpty) _source(),
                        if (_track && !_finished)
                          TextButton.icon(
                            onPressed: () => _record(10000),
                            icon: const Icon(Icons.done_all),
                            label: const Text('标为已读'),
                          ),
                        if (_translated)
                          for (final text in story.extraZh) _translation(text),
                        if (!widget.offline)
                          Wrap(
                            alignment: WrapAlignment.spaceBetween,
                            children: [
                              TextButton.icon(
                                onPressed: () => Navigator.push<void>(
                                  context,
                                  MaterialPageRoute(
                                    builder: (_) => TranslationPage(
                                      story: story,
                                      drafts: widget.drafts!,
                                      scope: widget.scope,
                                      lines: _lines,
                                    ),
                                  ),
                                ),
                                icon: const Icon(Icons.translate, size: 18),
                                label: const Text('逐句自译'),
                              ),
                              TextButton.icon(
                                onPressed: _history,
                                icon: const Icon(Icons.history, size: 18),
                                label: const Text('练习记录'),
                              ),
                              if (LearningScope.maybeOf(context) != null)
                                TextButton.icon(
                                  onPressed: () => Navigator.push<void>(
                                    context,
                                    MaterialPageRoute(
                                      builder: (_) =>
                                          FeedbackPage(story.summary),
                                    ),
                                  ),
                                  icon: const Icon(
                                    Icons.outlined_flag,
                                    size: 18,
                                  ),
                                  label: const Text('报错与反馈'),
                                ),
                            ],
                          ),
                        if (quiz && story.vocabulary.isNotEmpty)
                          TextButton.icon(
                            onPressed: _practice,
                            icon: const Icon(Icons.edit_note),
                            label: Text(resume ? '继续挖空练习' : '开始挖空练习'),
                          ),
                        if (story.vocabulary.isNotEmpty) ...[
                          const Divider(color: AppColors.line, height: 34),
                          Text(
                            '目标词  ${story.vocabulary.length}',
                            style: const TextStyle(
                              fontSize: 17,
                              fontWeight: FontWeight.w600,
                            ),
                          ),
                          for (final (i, entry) in story.vocabulary.indexed)
                            _WordLine(entry: entry, id: i + 1),
                        ],
                        if (!widget.offline &&
                            story.vocabulary.length >= 10 &&
                            LearningScope.maybeOf(context) != null)
                          TextButton.icon(
                            onPressed: _openingBank ? null : _bank,
                            icon: const Icon(Icons.grid_view),
                            label: const Text('选词填空 · 15 选 10'),
                          ),
                        if (!widget.offline &&
                            story.vocabulary.isNotEmpty &&
                            LearningScope.maybeOf(context)?.canWrite == true &&
                            story.summary.source != 'ai')
                          TextButton.icon(
                            onPressed: () => chooseMemoWords(
                              context,
                              story.vocabulary.map((w) => w.word).toList(),
                            ),
                            icon: const Icon(Icons.playlist_add),
                            label: const Text('墨墨操作'),
                          ),
                      ],
                    ),
                  ),
                ),
              ),
            ),
            if (_failed != null)
              TextButton(
                onPressed: () => _record(_failed!),
                child: const Text('进度未保存，点此重试'),
              ),
            if (quiz)
              Padding(
                padding: const EdgeInsets.fromLTRB(20, 10, 20, 14),
                child: ElevatedButton(
                  onPressed: _quiz,
                  child: Text(score == null ? '阅读理解' : '查看解析 · ${score.label}'),
                ),
              )
            else if (!widget.offline && story.vocabulary.isNotEmpty)
              Padding(
                padding: const EdgeInsets.fromLTRB(20, 10, 20, 14),
                child: ElevatedButton(
                  onPressed: _practice,
                  child: Text(resume ? '继续挖空练习' : '开始挖空练习'),
                ),
              ),
          ],
        ),
      ),
    );
  }
}

class _WordLine extends StatelessWidget {
  const _WordLine({required this.entry, required this.id});
  final StoryWord entry;
  final int id;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(top: 16),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.baseline,
        textBaseline: TextBaseline.alphabetic,
        children: [
          SizedBox(
            width: 36,
            child: Text('$id', style: const TextStyle(color: AppColors.muted)),
          ),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  entry.word,
                  style: readingStyle.copyWith(
                    height: 1.3,
                    fontWeight: FontWeight.w600,
                  ),
                ),
                if (entry.forms.isNotEmpty)
                  Text(
                    '文中词形  ${entry.forms.join(' · ')}',
                    style: const TextStyle(color: AppColors.muted, height: 1.6),
                  ),
                if (entry.meaning.isNotEmpty)
                  Text(
                    entry.meaning,
                    style: const TextStyle(fontSize: 15, height: 1.6),
                  ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}
