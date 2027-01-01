import 'package:material_ui/material_ui.dart';

import '../../app/theme.dart';
import '../../core/models/exam_target.dart';
import '../../core/models/generation_request.dart';
import '../../core/models/session.dart';
import '../story/story_page.dart';
import 'generation_controller.dart';

class GenerationPage extends StatefulWidget {
  const GenerationPage({
    super.key,
    required this.controller,
    required this.session,
    required this.words,
    required this.onHistory,
    required this.onStoryClosed,
    required this.onImport,
  });
  final GenerationController controller;
  final Session session;
  final List<String> words;
  final VoidCallback onHistory;
  final VoidCallback onStoryClosed;
  final VoidCallback? onImport;

  @override
  State<GenerationPage> createState() => _GenerationPageState();
}

class _GenerationPageState extends State<GenerationPage> {
  GenerationController get task => widget.controller;
  GenerationInfo get info => widget.session.generation;
  bool get sample => info.mode == 'fixture';
  late String level;
  late String style;
  late bool deep;
  bool expanded = false;
  bool opening = false;

  @override
  void initState() {
    super.initState();
    final previous = task.request;
    level = sample ? '中级' : previous?.level ?? '中级';
    style = sample ? '生活故事' : task.initialStyle ?? storyStyles.first;
    deep = info.supportsDeepThinking && (previous?.deepThinking ?? false);
  }

  void _openStory() {
    final story = task.story;
    if (!mounted ||
        opening ||
        story == null ||
        ModalRoute.of(context)?.isCurrent != true) {
      return;
    }
    opening = true;
    final page = StoryPage(
      story: story,
      api: task.stories,
      drafts: task.drafts,
      scope: task.scope,
    );
    Navigator.of(context)
        .pushReplacement(MaterialPageRoute<void>(builder: (_) => page))
        .whenComplete(widget.onStoryClosed);
    task.finish();
  }

  void _submit() {
    task.submit(
      GenerationRequest(
        words: widget.words,
        level: level,
        style: style,
        deepThinking: deep,
        topics: widget.session.topics,
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context).textTheme;
    final reason = info.unavailableReason(widget.words);
    final duration = MediaQuery.disableAnimationsOf(context)
        ? Duration.zero
        : const Duration(milliseconds: 180);

    return ListenableBuilder(
      listenable: task,
      builder: (context, _) {
        if (task.story != null && ModalRoute.isCurrentOf(context) == true) {
          WidgetsBinding.instance.addPostFrameCallback((_) => _openStory());
        }
        return Scaffold(
          appBar: AppBar(title: Text(sample ? '样例短文' : 'AI 短文')),
          body: SafeArea(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Expanded(
                  child: SingleChildScrollView(
                    padding: const EdgeInsets.fromLTRB(24, 8, 24, 20),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        InkWell(
                          key: const ValueKey('generation-words'),
                          onTap: () => setState(() => expanded = !expanded),
                          child: Padding(
                            padding: const EdgeInsets.symmetric(vertical: 12),
                            child: Row(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Expanded(
                                  child: AnimatedSize(
                                    alignment: Alignment.topLeft,
                                    duration: duration,
                                    child: Text(
                                      widget.words.join('  ·  '),
                                      maxLines: expanded ? null : 1,
                                      overflow: expanded
                                          ? TextOverflow.visible
                                          : TextOverflow.ellipsis,
                                      style: readingStyle.copyWith(
                                        fontSize: 21,
                                        height: 1.4,
                                      ),
                                    ),
                                  ),
                                ),
                                const SizedBox(width: 10),
                                Text(
                                  '${widget.words.length} 词',
                                  style: theme.bodySmall?.copyWith(height: 2.1),
                                ),
                                Icon(
                                  expanded
                                      ? Icons.expand_less
                                      : Icons.expand_more,
                                  color: AppColors.muted,
                                ),
                              ],
                            ),
                          ),
                        ),
                        const Divider(),
                        if (task.pending)
                          _Progress(task)
                        else if (reason != null)
                          Padding(
                            padding: const EdgeInsets.only(top: 24),
                            child: Text(reason),
                          )
                        else if (!sample) ...[
                          const SizedBox(height: 28),
                          Text('难度', style: theme.titleMedium),
                          const SizedBox(height: 10),
                          ClipRRect(
                            borderRadius: BorderRadius.circular(8),
                            child: Row(
                              children: [
                                for (final item in levels)
                                  Expanded(
                                    child: _Choice(
                                      label: item,
                                      selected: item == level,
                                      segmented: true,
                                      onTap: () => setState(() => level = item),
                                    ),
                                  ),
                              ],
                            ),
                          ),
                          const SizedBox(height: 28),
                          Text('风格', style: theme.titleMedium),
                          const SizedBox(height: 10),
                          _styleChoices(),
                          if (ExamTarget.forStyle(style) case final target?)
                            Padding(
                              padding: const EdgeInsets.only(top: 12),
                              child: Text(
                                '目标篇幅  ${target.length} 词',
                                style: theme.bodySmall,
                              ),
                            ),
                          if (widget.session.topics.isNotEmpty)
                            Padding(
                              padding: const EdgeInsets.only(top: 16),
                              child: Text(
                                '兴趣主题  ${widget.session.topics.join('、')}',
                                style: theme.bodySmall,
                              ),
                            ),
                          if (info.supportsDeepThinking) ...[
                            const SizedBox(height: 22),
                            const Divider(),
                            SwitchListTile.adaptive(
                              title: Text('深度思考', style: theme.titleMedium),
                              contentPadding: EdgeInsets.zero,
                              value: deep,
                              onChanged: (value) =>
                                  setState(() => deep = value),
                            ),
                          ],
                        ],
                      ],
                    ),
                  ),
                ),
                Padding(
                  padding: const EdgeInsets.fromLTRB(24, 8, 24, 16),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      if (task.message case final message?)
                        Semantics(
                          liveRegion: true,
                          child: Padding(
                            padding: const EdgeInsets.only(bottom: 12),
                            child: Text(
                              message,
                              style: TextStyle(
                                color: task.state == GenerationState.cancelled
                                    ? AppColors.muted
                                    : AppColors.red,
                              ),
                            ),
                          ),
                        ),
                      ..._actions(reason),
                    ],
                  ),
                ),
              ],
            ),
          ),
        );
      },
    );
  }

  Widget _styleChoices() {
    return LayoutBuilder(
      builder: (context, constraints) {
        const gap = 8.0;
        final minWidth = MediaQuery.textScalerOf(context).scale(15) * 6 + 8;
        final columns = ((constraints.maxWidth + gap) / (minWidth + gap))
            .floor()
            .clamp(1, 3);
        final width = (constraints.maxWidth - gap * (columns - 1)) / columns;
        return Wrap(
          spacing: gap,
          runSpacing: gap,
          children: [
            for (final item in storyStyles)
              SizedBox(
                width: width,
                child: _Choice(
                  label: item,
                  selected: item == style,
                  onTap: () => setState(() => style = item),
                ),
              ),
          ],
        );
      },
    );
  }

  List<Widget> _actions(String? reason) {
    switch (task.state) {
      case GenerationState.running:
        return [
          if (task.canCancel)
            OutlinedButton(onPressed: task.cancel, child: const Text('取消生成')),
        ];
      case GenerationState.offline:
        return [
          ElevatedButton(onPressed: task.reconnect, child: const Text('重新连接')),
        ];
      case GenerationState.missing:
        return [
          ElevatedButton(
            onPressed: widget.onHistory,
            child: const Text('查看历史'),
          ),
          TextButton(
            onPressed: () {
              Navigator.pop(context);
              task.finish();
            },
            child: const Text('返回选词'),
          ),
        ];
      case GenerationState.ready:
        return [];
      default:
        return [
          if (reason == null)
            ElevatedButton(
              key: const ValueKey('generation-submit'),
              onPressed: _submit,
              child: Text(sample ? '生成样例短文' : '生成短文'),
            ),
          if (widget.onImport != null &&
              (reason != null || task.message != null))
            TextButton(onPressed: widget.onImport, child: const Text('粘贴导入')),
        ];
    }
  }
}

class _Choice extends StatelessWidget {
  const _Choice({
    required this.label,
    required this.selected,
    required this.onTap,
    this.segmented = false,
  });
  final String label;
  final bool selected;
  final bool segmented;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      button: true,
      selected: selected,
      inMutuallyExclusiveGroup: true,
      child: Material(
        color: selected
            ? AppColors.green
            : segmented
            ? AppColors.tint
            : AppColors.paper,
        animationDuration: MediaQuery.disableAnimationsOf(context)
            ? Duration.zero
            : const Duration(milliseconds: 150),
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(segmented ? 0 : 8),
          side: selected || segmented
              ? BorderSide.none
              : const BorderSide(color: AppColors.fieldLine),
        ),
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          onTap: onTap,
          child: Container(
            constraints: const BoxConstraints(minHeight: 46),
            padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 10),
            alignment: Alignment.center,
            child: Text(
              label,
              textAlign: TextAlign.center,
              style: TextStyle(
                color: selected ? AppColors.paper : AppColors.ink,
                fontSize: 15,
                letterSpacing: 0,
                fontWeight: selected ? FontWeight.w600 : FontWeight.w400,
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _Progress extends StatelessWidget {
  const _Progress(this.task);
  final GenerationController task;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context).textTheme;
    final job = task.request!;
    final progress = task.progress;
    final missing = task.state == GenerationState.missing;
    final offline = task.state == GenerationState.offline;
    return Padding(
      padding: const EdgeInsets.only(top: 42),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            [job.level, job.style, if (job.deepThinking) '深度思考'].join('  ·  '),
            style: theme.bodyMedium,
          ),
          const SizedBox(height: 12),
          Semantics(
            liveRegion: true,
            child: Text(
              missing
                  ? '未找到任务'
                  : offline
                  ? '连接中断'
                  : task.label,
              style: theme.headlineMedium,
            ),
          ),
          if (progress != null && !missing) ...[
            const SizedBox(height: 8),
            Text(
              '${offline ? '${progress.label} · ' : ''}已用 ${progress.elapsed} 秒',
              style: theme.bodyMedium,
            ),
          ],
        ],
      ),
    );
  }
}
