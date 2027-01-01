import 'package:material_ui/material_ui.dart';

import '../../app/theme.dart';
import '../../core/models/vocabulary.dart';
import '../../core/storage/study_draft_store.dart';
import '../../core/utils/word_utils.dart';
import '../learning/learning_scope.dart';
import '../story/story.dart';
import '../story/story_api.dart';
import 'answer_review.dart';
import 'practice.dart';
import 'practice_page.dart';

class PracticeHistoryPage extends StatefulWidget {
  const PracticeHistoryPage({
    super.key,
    required this.story,
    required this.api,
    required this.drafts,
    required this.scope,
  });
  final Story story;
  final StoryApi api;
  final StudyDraftStore drafts;
  final String scope;

  @override
  State<PracticeHistoryPage> createState() => _PracticeHistoryPageState();
}

class _PracticeHistoryPageState extends State<PracticeHistoryPage> {
  List<PracticeRound>? _rounds;
  Object? _error;
  bool _loading = false, _busy = false;
  String get _id => widget.story.summary.id;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    if (_loading || _busy) return;
    setState(() {
      _error = null;
      _loading = true;
    });
    try {
      _rounds = await widget.api.rounds(widget.story);
    } catch (error) {
      _error = error;
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _open(Story story, {PracticeResult? retry}) async {
    if (_busy) return;
    var opened = false;
    try {
      if (retry != null) {
        if (widget.drafts.readPractice(widget.scope, story.draftId) != null) {
          final replace = await showDialog<bool>(
            context: context,
            builder: (context) => AlertDialog(
              title: const Text('替换未提交的作答？'),
              content: const Text('这组题已有草稿。重做会保留所选轮次的正确答案，清空其余作答。'),
              actions: [
                TextButton(
                  onPressed: () => Navigator.pop(context, false),
                  child: const Text('取消'),
                ),
                TextButton(
                  onPressed: () => Navigator.pop(context, true),
                  child: const Text('替换并重练'),
                ),
              ],
            ),
          );
          if (replace != true || !mounted) return;
        }
        setState(() => _busy = true);
        await widget.drafts.savePractice(
          widget.scope,
          story.draftId,
          retry.retryMistakes(),
        );
      }
      if (!mounted || ModalRoute.isCurrentOf(context) != true) return;
      if (!_busy) setState(() => _busy = true);
      opened = true;
      await Navigator.push<void>(
        context,
        MaterialPageRoute(
          builder: (_) => PracticePage(
            returnLabel: '返回练习记录',
            story: story,
            api: widget.api,
            drafts: widget.drafts,
            scope: widget.scope,
          ),
        ),
      );
    } catch (_) {
      if (mounted) notifyLearner(context, '无法打开练习，请检查本机存储。');
    } finally {
      if (mounted) {
        setState(() => _busy = false);
        if (opened && ModalRoute.isCurrentOf(context) == true) _load();
      }
    }
  }

  Future<void> _bringBack(PracticeRound round, ReturnWords send) async {
    if (_busy) return;
    setState(() => _busy = true);
    try {
      final words = await widget.api.mistakes(_id, round.id);
      if (!mounted || ModalRoute.isCurrentOf(context) != true) return;
      final targets = <String, String>{};
      for (final item in round.score.items.where((item) => !item.correct)) {
        final word = round.story.practiceTarget(item.group);
        targets[normalizeWord(word.word)] = word.meaning;
      }
      if (words.length != round.score.items.length - round.score.correct ||
          words.isEmpty ||
          words.any((word) => !targets.containsKey(normalizeWord(word)))) {
        notifyLearner(context, '错词记录有变化，请刷新后重试。');
        return;
      }
      send([
        for (final word in words)
          VocabularyEntry(
            word: word,
            meaning: targets[normalizeWord(word)] ?? '',
          ),
      ]);
    } catch (error) {
      if (mounted) notifyLearner(context, learningError(error));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Iterable<Widget> _resume() sync* {
    if (widget.drafts.readPractice(widget.scope, _id) != null &&
        widget.story.vocabulary.isNotEmpty) {
      yield _resumeTile(widget.story, '继续挖空练习');
    }
    for (final positions in widget.drafts.savedBlanks(widget.scope, _id)) {
      try {
        final story = widget.story.withBlanks(positions);
        yield _resumeTile(story, '继续自选挖空');
      } catch (_) {
        yield const Text('自选挖空位置与原文不符，请重新选词。');
      }
    }
  }

  Widget _resumeTile(Story story, String title) {
    final draft = widget.drafts.readPractice(widget.scope, story.draftId)!;
    final total = story.vocabulary.length - draft.kept.length;
    final filled = draft.answers.entries
        .where(
          (entry) =>
              !draft.kept.contains(int.tryParse(entry.key)) &&
              entry.value.trim().isNotEmpty,
        )
        .length;
    return ListTile(
      contentPadding: EdgeInsets.zero,
      leading: const Icon(Icons.edit_note),
      title: Text(title),
      subtitle: Text(
        [
          if (draft.kept.isNotEmpty) '错题重练',
          '已填 $filled / $total',
          if (story.positions case final positions?)
            '原文第 ${positions.join("、")} 词',
        ].join('  '),
        maxLines: 2,
        overflow: TextOverflow.ellipsis,
      ),
      trailing: const Icon(Icons.chevron_right),
      onTap: _busy ? null : () => _open(story),
    );
  }

  Widget _row(PracticeRound round, PracticeRound? previous) {
    final score = round.score;
    final date = round.checkedAt.toString().substring(0, 16);
    final delta = previous == null
        ? null
        : score.correct - previous.score.correct;
    final color = score.hasMistakes ? AppColors.warning : AppColors.green;
    final wrong = [
      for (final item in score.items)
        if (!item.correct) round.story.vocabulary[item.group - 1].word,
    ];
    return ExpansionTile(
      key: PageStorageKey('round-${round.id}'),
      tilePadding: EdgeInsets.zero,
      shape: const Border(),
      collapsedShape: const Border(),
      title: Wrap(
        spacing: 10,
        alignment: WrapAlignment.spaceBetween,
        crossAxisAlignment: WrapCrossAlignment.center,
        children: [
          Text(
            '${score.correct} / ${score.items.length}  ·  ${score.percent}%',
            style: Theme.of(context).textTheme.titleMedium,
          ),
          if (delta != null)
            Text(
              delta == 0
                  ? '与上轮持平'
                  : '比上轮${delta > 0 ? "多" : "少"}答对 ${delta.abs()} 题',
              style: TextStyle(
                fontSize: 13,
                color: delta < 0 ? AppColors.warning : AppColors.muted,
              ),
            ),
        ],
      ),
      subtitle: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Padding(
            padding: const EdgeInsets.symmetric(vertical: 9),
            child: LinearProgressIndicator(
              value: score.correct / score.items.length,
              color: color,
              backgroundColor: AppColors.line,
              minHeight: 5,
            ),
          ),
          Text(
            '$date  ·  ${round.story.positions == null ? "目标词" : "自选挖空"}',
            style: Theme.of(context).textTheme.bodySmall,
          ),
          if (wrong.isNotEmpty)
            Text(
              wrong.join(' · '),
              maxLines: 2,
              overflow: TextOverflow.ellipsis,
              style: const TextStyle(color: AppColors.red),
            ),
        ],
      ),
      children: [
        if (score.hasMistakes)
          Wrap(
            spacing: 10,
            children: [
              TextButton.icon(
                icon: const Icon(Icons.replay),
                label: const Text('仅重做错题'),
                onPressed: _busy
                    ? null
                    : () => _open(round.story, retry: score),
              ),
              if (LearningScope.maybeOf(context)?.returnWords case final send?)
                TextButton.icon(
                  icon: const Icon(Icons.playlist_add),
                  label: const Text('错词带回选词'),
                  onPressed: _busy ? null : () => _bringBack(round, send),
                ),
            ],
          ),
        for (final item in score.items) AnswerReview(round.story, item),
        const SizedBox(height: 16),
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    final rounds = _rounds ?? const <PracticeRound>[];
    // 仅对比同一文章、同一组挖空位置的相邻两次成绩。
    final last = <String, PracticeRound>{};
    final previous = <String, PracticeRound?>{};
    for (final round in rounds.reversed) {
      previous[round.id] = last[round.story.draftId];
      last[round.story.draftId] = round;
    }
    return Scaffold(
      appBar: AppBar(
        title: const Text('练习记录'),
        actions: [
          IconButton(
            tooltip: '刷新成绩',
            onPressed: _loading || _busy ? null : _load,
            icon: const Icon(Icons.refresh),
          ),
        ],
      ),
      body: SafeArea(
        child: ListView(
          padding: const EdgeInsets.fromLTRB(22, 12, 22, 32),
          children: [
            Text(
              widget.story.summary.title,
              style: readingStyle.copyWith(
                fontSize: 23,
                fontWeight: FontWeight.bold,
              ),
            ),
            const SizedBox(height: 12),
            ..._resume(),
            if (_loading || (_busy && ModalRoute.isCurrentOf(context) == true))
              const LinearProgressIndicator(minHeight: 2),
            if (_error != null) LoadProblem(_error!, _load),
            if (_error == null && !_loading && rounds.isEmpty)
              const Padding(
                padding: EdgeInsets.only(top: 42),
                child: Center(child: Text('还没有提交过挖空练习')),
              ),
            if (rounds.length == 30) const Text('最近 30 次'),
            for (final round in rounds) ...[
              _row(round, previous[round.id]),
              const Divider(height: 1),
            ],
          ],
        ),
      ),
    );
  }
}
