import 'package:flutter/gestures.dart';
import 'package:material_ui/material_ui.dart';

import '../../app/theme.dart';
import '../../core/storage/study_draft_store.dart';
import 'story_api.dart';
import '../practice/practice_page.dart';
import 'story.dart';

class StoryPage extends StatefulWidget {
  const StoryPage({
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
  State<StoryPage> createState() => _StoryPageState();
}

class _StoryPageState extends State<StoryPage> {
  bool _translated = false;
  final _taps = <int, TapGestureRecognizer>{};

  @override
  void dispose() {
    for (final tap in _taps.values) {
      tap.dispose();
    }
    super.dispose();
  }

  void _showWord(int id) {
    showModalBottomSheet<void>(
      context: context,
      backgroundColor: AppColors.paper,
      showDragHandle: true,
      builder: (_) => SafeArea(
        child: SingleChildScrollView(
          padding: const EdgeInsets.fromLTRB(24, 0, 24, 28),
          child: _WordLine(id: id, entry: widget.story.vocabulary[id - 1]),
        ),
      ),
    );
  }

  Future<void> _practice() async {
    await Navigator.push<void>(
      context,
      MaterialPageRoute(
        builder: (_) => PracticePage(
          story: widget.story,
          api: widget.api,
          drafts: widget.drafts,
          scope: widget.scope,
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
    final resume =
        widget.drafts.readPractice(widget.scope, story.summary.id) != null;
    return Scaffold(
      appBar: AppBar(
        title: const Text('精读'),
        actions: [
          if (story.hasTranslation)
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
              child: ListView(
                padding: const EdgeInsets.fromLTRB(24, 14, 24, 28),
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
                    [story.summary.caption, ...story.tags].join(' · '),
                    style: const TextStyle(
                      color: AppColors.muted,
                      fontSize: 13,
                    ),
                  ),
                  const Divider(height: 40, color: AppColors.line),
                  for (final p in story.paragraphs) ...[
                    Text.rich(
                      TextSpan(
                        children: [
                          for (final segment in p.segments)
                            if (segment.group case final int id)
                              TextSpan(
                                text: segment.text,
                                style: const TextStyle(
                                  color: AppColors.greenHover,
                                  backgroundColor: AppColors.highlight,
                                  fontWeight: FontWeight.w600,
                                ),
                                recognizer: _taps.putIfAbsent(
                                  id,
                                  () =>
                                      TapGestureRecognizer()
                                        ..onTap = () => _showWord(id),
                                ),
                              )
                            else
                              TextSpan(text: segment.text),
                        ],
                      ),
                      style: readingStyle,
                    ),
                    if (_translated && p.translation.isNotEmpty)
                      _translation(p.translation),
                    const SizedBox(height: 22),
                  ],
                  if (_translated)
                    for (final text in story.extraZh) _translation(text),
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
                ],
              ),
            ),
            if (story.vocabulary.isNotEmpty)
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
