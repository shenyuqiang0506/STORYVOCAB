import 'package:material_ui/material_ui.dart';

import '../../app/theme.dart';
import '../../app/wordmark.dart';
import '../../core/models/vocabulary.dart';
import '../../core/network/base_url.dart';
import '../../core/storage/study_draft_store.dart';
import '../../core/utils/word_utils.dart';
import '../auth/auth_controller.dart';
import '../story/history_page.dart';
import '../generation/generation_api.dart';
import '../generation/generation_controller.dart';
import '../generation/generation_page.dart';
import '../story/story_api.dart';
import '../importing/import_page.dart';
import 'data/study_api.dart';
import 'data/study_models.dart';
import 'study_desk_controller.dart';

enum _DeskMenuAction { logout }

class StudyDeskPage extends StatefulWidget {
  const StudyDeskPage({
    super.key,
    required this.auth,
    required this.studyApi,
    required this.storyApi,
    required this.generationApi,
    required this.drafts,
  });

  final AuthController auth;
  final StudyApi studyApi;
  final StoryApi storyApi;
  final GenerationApi generationApi;
  final StudyDraftStore drafts;

  @override
  State<StudyDeskPage> createState() => _StudyDeskPageState();
}

class _StudyDeskPageState extends State<StudyDeskPage> {
  late final StudyDeskController _desk;
  late final GenerationController _generation;
  late final AppLifecycleListener _lifecycle;
  final _manual = TextEditingController();

  @override
  void initState() {
    super.initState();
    final session = widget.auth.session;
    final scope = '$serviceOrigin|${session?.email ?? ''}';
    final connected = session?.mode != null && session?.mode != 'email';
    _desk = StudyDeskController(
      api: widget.studyApi,
      drafts: widget.drafts,
      scope: scope,
      connected: connected,
    );
    _desk.init();
    _generation = GenerationController(
      api: widget.generationApi,
      stories: widget.storyApi,
      drafts: widget.drafts,
      scope: scope,
    );
    _lifecycle = AppLifecycleListener(
      onPause: _generation.pause,
      onResume: _generation.resume,
    );
    _generation.restore();
  }

  @override
  void dispose() {
    _lifecycle.dispose();
    _generation.dispose();
    _manual.dispose();
    _desk.dispose();
    super.dispose();
  }

  void _openHistory() {
    Navigator.push<void>(
      context,
      MaterialPageRoute(
        builder: (_) => HistoryPage(
          api: widget.storyApi,
          drafts: widget.drafts,
          scope: _desk.scope,
        ),
      ),
    );
  }

  List<String> get _words => [for (final entry in _desk.selected) entry.word];

  void _openGeneration() {
    final session = widget.auth.session!;
    final words = _generation.pending ? _generation.request!.words : _words;
    _generation.prepare(words);
    Navigator.push<void>(
      context,
      MaterialPageRoute(
        builder: (_) => GenerationPage(
          controller: _generation,
          session: session,
          words: words,
          onHistory: _openHistory,
          onImport: !_desk.canImport
              ? null
              : () {
                  Navigator.pop(context);
                  _openImport();
                },
        ),
      ),
    );
  }

  Future<void> _openImport() async {
    if (!_desk.canImport) return;
    final selection = List<VocabularyEntry>.of(_desk.selected);
    await Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (_) => ImportPage(
          selection: selection,
          scope: _desk.scope,
          storyApi: widget.storyApi,
          drafts: widget.drafts,
        ),
      ),
    );
    if (!mounted) return;
    await _desk.reloadSelection();
  }

  void _addManual() {
    final ok = _desk.addManual(_manual.text);
    if (ok) {
      _manual.clear();
      FocusScope.of(context).unfocus();
    }
  }

  @override
  Widget build(BuildContext context) {
    final email = widget.auth.session?.email ?? '';
    return Scaffold(
      body: SafeArea(
        child: ListenableBuilder(
          listenable: _desk,
          builder: (context, _) {
            return Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Padding(
                  padding: const EdgeInsets.fromLTRB(24, 18, 8, 6),
                  child: Row(
                    children: [
                      const Wordmark(fontSize: 28),
                      const Spacer(),
                      if (email.isNotEmpty)
                        Flexible(
                          child: Text(
                            email,
                            overflow: TextOverflow.ellipsis,
                            style: const TextStyle(
                              fontSize: 12.5,
                              color: AppColors.muted,
                            ),
                          ),
                        ),
                      IconButton(
                        tooltip: '练习历史',
                        icon: const Icon(Icons.history),
                        onPressed: _openHistory,
                      ),
                      PopupMenuButton<_DeskMenuAction>(
                        tooltip: '账号',
                        color: AppColors.paper,
                        elevation: 2,
                        icon: const Icon(
                          Icons.more_horiz,
                          color: AppColors.ink,
                        ),
                        onSelected: (_) => widget.auth.logout(),
                        itemBuilder: (context) => const [
                          PopupMenuItem(
                            value: _DeskMenuAction.logout,
                            child: Text('退出登录'),
                          ),
                        ],
                      ),
                    ],
                  ),
                ),
                Expanded(child: _buildBody(context)),
                ListenableBuilder(
                  listenable: _generation,
                  builder: (_, _) => _buildBottomBar(),
                ),
              ],
            );
          },
        ),
      ),
    );
  }

  Widget _buildBody(BuildContext context) {
    if (_desk.loading && _desk.snapshot == null) {
      return const Center(
        child: SizedBox(
          width: 22,
          height: 22,
          child: CircularProgressIndicator(strokeWidth: 2),
        ),
      );
    }
    if (_desk.loadError != null && _desk.snapshot == null) {
      return _StudyErrorView(
        message: _desk.loadError!,
        onRetry: _desk.loadToday,
      );
    }
    return RefreshIndicator(
      color: AppColors.green,
      backgroundColor: AppColors.paper,
      onRefresh: () async {
        if (_desk.connected) {
          await _desk.syncToday();
        } else {
          await _desk.loadToday();
        }
      },
      child: SingleChildScrollView(
        physics: const AlwaysScrollableScrollPhysics(),
        padding: const EdgeInsets.fromLTRB(24, 10, 24, 24),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            _SelectedPanel(controller: _desk),
            const SizedBox(height: 28),
            if (_desk.connected) ...[
              _TodayHeader(controller: _desk),
              const SizedBox(height: 14),
              _buildPool(context),
            ] else
              const Text(
                '未连接墨墨，可直接手动添加目标词',
                style: TextStyle(
                  fontSize: 13.5,
                  color: AppColors.muted,
                  height: 1.5,
                ),
              ),
            const SizedBox(height: 26),
            _buildManualEntry(),
            if (_desk.wordError != null) ...[
              const SizedBox(height: 10),
              Semantics(
                liveRegion: true,
                child: Text(
                  _desk.wordError!,
                  key: const ValueKey('study-word-error'),
                  style: const TextStyle(
                    color: AppColors.red,
                    fontSize: 13.5,
                    height: 1.45,
                  ),
                ),
              ),
            ],
            if (_desk.syncError != null) ...[
              const SizedBox(height: 12),
              Semantics(
                liveRegion: true,
                child: Text(
                  _desk.syncError!,
                  key: const ValueKey('study-sync-error'),
                  style: const TextStyle(
                    color: AppColors.red,
                    fontSize: 13.5,
                    height: 1.45,
                  ),
                ),
              ),
            ],
            if (_desk.snapshot?.error != null &&
                _desk.snapshot!.error!.isNotEmpty) ...[
              const SizedBox(height: 12),
              Text(
                _desk.snapshot!.error!,
                style: const TextStyle(
                  color: AppColors.warning,
                  fontSize: 13.5,
                  height: 1.45,
                ),
              ),
            ],
          ],
        ),
      ),
    );
  }

  Widget _buildPool(BuildContext context) {
    final items = _desk.visibleItems;
    if (items.isEmpty) {
      final snapshot = _desk.snapshot;
      final String message;
      if (snapshot == null || snapshot.items.isEmpty) {
        message = snapshot?.status == 'idle' ? '今日暂无词汇，点「同步」获取' : '今日暂无词汇';
      } else {
        message = '没有符合条件的词';
      }
      return Padding(
        padding: const EdgeInsets.symmetric(vertical: 14),
        child: Text(
          message,
          style: const TextStyle(
            fontSize: 14,
            color: AppColors.muted,
            height: 1.5,
          ),
        ),
      );
    }
    return Wrap(
      spacing: 8,
      runSpacing: 8,
      children: [
        for (final item in items) _WordTile(controller: _desk, item: item),
      ],
    );
  }

  Widget _buildManualEntry() {
    return Row(
      crossAxisAlignment: CrossAxisAlignment.center,
      children: [
        Expanded(
          child: TextField(
            key: const ValueKey('manual-word-input'),
            controller: _manual,
            onSubmitted: (_) => _addManual(),
            textInputAction: TextInputAction.done,
            autocorrect: false,
            enableSuggestions: false,
            decoration: const InputDecoration(
              labelText: '手动添加目标词',
              hintText: '空格或逗号分隔，例如 art, recall',
            ),
          ),
        ),
        const SizedBox(width: 10),
        SizedBox(
          height: 48,
          child: OutlinedButton(
            key: const ValueKey('study-add-manual'),
            style: OutlinedButton.styleFrom(
              minimumSize: const Size(72, 48),
              padding: const EdgeInsets.symmetric(horizontal: 16),
            ),
            onPressed: _addManual,
            child: const Text('添加'),
          ),
        ),
      ],
    );
  }

  Widget _buildBottomBar() {
    final info = widget.auth.session?.generation;
    if (info == null) return const SizedBox.shrink();
    final pending = _generation.pending;
    if (!pending && (!_desk.loaded || _desk.loadError != null)) {
      return const SizedBox.shrink();
    }
    final reason = info.unavailableReason(_words);
    final showTask = pending || (_desk.canImport && reason == null);
    final label = switch (_generation.state) {
      GenerationState.ready => '打开短文',
      GenerationState.offline => '恢复连接',
      GenerationState.missing => '查看任务',
      GenerationState.running => '生成进度',
      GenerationState.failed => '重新生成',
      _ => info.mode == 'fixture' ? '样例短文' : 'AI 生成',
    };
    const importKey = ValueKey('study-import-button');
    return Padding(
      padding: const EdgeInsets.fromLTRB(24, 8, 24, 16),
      child: showTask
          ? Row(
              children: [
                if (_desk.canImport) ...[
                  Expanded(
                    child: TextButton(
                      key: importKey,
                      onPressed: _openImport,
                      child: const Text('导入短文'),
                    ),
                  ),
                  const SizedBox(width: 8),
                ],
                Expanded(
                  flex: 2,
                  child: ElevatedButton(
                    key: const ValueKey('study-generation-button'),
                    onPressed: _openGeneration,
                    child: Text(label),
                  ),
                ),
              ],
            )
          : Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                if (_desk.canImport && reason != null)
                  Padding(
                    padding: const EdgeInsets.only(bottom: 8),
                    child: Text(
                      reason,
                      textAlign: TextAlign.center,
                      style: Theme.of(context).textTheme.bodySmall,
                    ),
                  ),
                ElevatedButton(
                  key: importKey,
                  onPressed: _desk.canImport ? _openImport : null,
                  child: Text(_desk.selectedCount < 2 ? '选择至少 2 个目标词' : '粘贴导入'),
                ),
              ],
            ),
    );
  }
}

class _SelectedPanel extends StatelessWidget {
  const _SelectedPanel({required this.controller});

  final StudyDeskController controller;

  @override
  Widget build(BuildContext context) {
    final selected = controller.selected;
    final count = selected.length;
    return Container(
      padding: const EdgeInsets.fromLTRB(18, 14, 18, 18),
      decoration: BoxDecoration(
        color: AppColors.paper,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: AppColors.line),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Text(
                '已选 $count / $maxTargetWords',
                style: const TextStyle(
                  fontSize: 15,
                  fontWeight: FontWeight.w600,
                  color: AppColors.ink,
                ),
              ),
              const Spacer(),
              if (count > 0)
                TextButton(
                  key: const ValueKey('selection-clear'),
                  style: TextButton.styleFrom(
                    minimumSize: const Size(44, 32),
                    padding: const EdgeInsets.symmetric(horizontal: 8),
                    tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                  ),
                  onPressed: controller.clearSelection,
                  child: const Text('清空'),
                ),
            ],
          ),
          const SizedBox(height: 8),
          ClipRRect(
            borderRadius: BorderRadius.circular(2),
            child: LinearProgressIndicator(
              value: count / maxTargetWords,
              minHeight: 4,
              backgroundColor: AppColors.tint,
              color: AppColors.green,
            ),
          ),
          const SizedBox(height: 14),
          if (selected.isEmpty)
            const Text(
              '选择 2–$maxTargetWords 个目标词',
              style: TextStyle(
                fontSize: 13.5,
                color: AppColors.muted,
                height: 1.45,
              ),
            )
          else
            Wrap(
              spacing: 8,
              runSpacing: 8,
              children: [
                for (final entry in selected)
                  _SelectedWordChip(
                    word: entry.word,
                    onRemove: () => controller.toggleWord(entry.word),
                  ),
              ],
            ),
        ],
      ),
    );
  }
}

class _SelectedWordChip extends StatelessWidget {
  const _SelectedWordChip({required this.word, required this.onRemove});

  final String word;
  final VoidCallback onRemove;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      button: true,
      label: '移除 $word',
      child: InkWell(
        key: ValueKey('selected-word-$word'),
        borderRadius: BorderRadius.circular(6),
        onTap: onRemove,
        child: Container(
          padding: const EdgeInsets.fromLTRB(10, 6, 6, 6),
          decoration: BoxDecoration(
            color: AppColors.tint,
            borderRadius: BorderRadius.circular(6),
            border: Border.all(color: AppColors.line),
          ),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(
                word,
                style: const TextStyle(
                  fontSize: 14,
                  fontWeight: FontWeight.w500,
                  color: AppColors.ink,
                  height: 1.3,
                ),
              ),
              const SizedBox(width: 4),
              const Icon(Icons.close, size: 15, color: AppColors.muted),
            ],
          ),
        ),
      ),
    );
  }
}

class _TodayHeader extends StatelessWidget {
  const _TodayHeader({required this.controller});

  final StudyDeskController controller;

  @override
  Widget build(BuildContext context) {
    final snapshot = controller.snapshot;
    final date = _formatStudyDate(snapshot?.studyDate ?? '');
    final showFilters = snapshot?.items.isNotEmpty ?? false;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          children: [
            Text('今日词', style: Theme.of(context).textTheme.titleMedium),
            if (date.isNotEmpty) ...[
              const SizedBox(width: 10),
              Text(
                date,
                style: const TextStyle(fontSize: 12.5, color: AppColors.muted),
              ),
            ],
            const Spacer(),
            TextButton(
              key: const ValueKey('study-sync-button'),
              style: TextButton.styleFrom(
                minimumSize: const Size(44, 36),
                padding: const EdgeInsets.symmetric(horizontal: 8),
                tapTargetSize: MaterialTapTargetSize.shrinkWrap,
              ),
              onPressed: controller.syncing ? null : controller.syncToday,
              child: Text(controller.syncing ? '同步中…' : '同步'),
            ),
          ],
        ),
        if (showFilters) ...[
          const SizedBox(height: 10),
          _FilterBar(controller: controller),
        ],
      ],
    );
  }
}

String _formatStudyDate(String raw) {
  final parts = raw.split('-');
  if (parts.length == 3) {
    final month = int.tryParse(parts[1]);
    final day = int.tryParse(parts[2]);
    if (month != null && day != null) return '$month月$day日';
  }
  return raw;
}

class _FilterBar extends StatelessWidget {
  const _FilterBar({required this.controller});

  final StudyDeskController controller;

  static const _options = <(String, String)>[
    ('focus', '需要复习'),
    ('FORGET', '忘记'),
    ('VAGUE', '模糊'),
    ('all', '全部'),
  ];

  @override
  Widget build(BuildContext context) {
    return Container(
      height: 38,
      padding: const EdgeInsets.all(3),
      decoration: BoxDecoration(
        color: AppColors.tint,
        borderRadius: BorderRadius.circular(8),
      ),
      child: Row(
        children: [
          for (final (value, label) in _options)
            Expanded(
              child: Semantics(
                button: true,
                selected: controller.filter == value,
                child: InkWell(
                  key: ValueKey('study-filter-$value'),
                  borderRadius: BorderRadius.circular(6),
                  onTap: () => controller.setFilter(value),
                  child: AnimatedContainer(
                    duration: const Duration(milliseconds: 150),
                    alignment: Alignment.center,
                    decoration: BoxDecoration(
                      color: controller.filter == value
                          ? AppColors.paper
                          : Colors.transparent,
                      borderRadius: BorderRadius.circular(6),
                      border: controller.filter == value
                          ? Border.all(color: AppColors.line)
                          : null,
                    ),
                    child: Text(
                      label,
                      style: TextStyle(
                        fontSize: 12.5,
                        fontWeight: controller.filter == value
                            ? FontWeight.w600
                            : FontWeight.w400,
                        color: controller.filter == value
                            ? AppColors.ink
                            : AppColors.muted,
                      ),
                    ),
                  ),
                ),
              ),
            ),
        ],
      ),
    );
  }
}

class _WordTile extends StatelessWidget {
  const _WordTile({required this.controller, required this.item});

  final StudyDeskController controller;
  final StudyItem item;

  @override
  Widget build(BuildContext context) {
    final selected = controller.selectedKeys.contains(item.normalizedWord);
    final recent = controller.recentKeys.contains(item.normalizedWord);
    final feedback = item.feedbackLabel;
    final feedbackColor = switch (item.firstResponse) {
      'FORGET' => AppColors.red,
      'VAGUE' => AppColors.warning,
      _ => AppColors.muted,
    };
    final label =
        '${item.spelling}${feedback.isNotEmpty ? '，$feedback' : ''}${recent ? '，近期已选用' : ''}';
    return Semantics(
      button: true,
      selected: selected,
      label: label,
      child: InkWell(
        key: ValueKey('study-word-${item.spelling}'),
        borderRadius: BorderRadius.circular(8),
        onTap: () => controller.toggleWord(item.spelling),
        child: Container(
          constraints: const BoxConstraints(maxWidth: 240),
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
          decoration: BoxDecoration(
            color: selected ? AppColors.tint : AppColors.paper,
            borderRadius: BorderRadius.circular(8),
            border: Border.all(
              color: selected ? AppColors.green : AppColors.line,
              width: selected ? 1.5 : 1,
            ),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(
                item.spelling,
                style: TextStyle(
                  fontSize: 15.5,
                  fontWeight: FontWeight.w600,
                  height: 1.25,
                  color: recent && !selected ? AppColors.muted : AppColors.ink,
                ),
              ),
              if (feedback.isNotEmpty)
                Padding(
                  padding: const EdgeInsets.only(top: 2),
                  child: Text(
                    feedback,
                    style: TextStyle(
                      fontSize: 11.5,
                      height: 1.2,
                      color: feedbackColor,
                    ),
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }
}

class _StudyErrorView extends StatelessWidget {
  const _StudyErrorView({required this.message, required this.onRetry});

  final String message;
  final Future<void> Function() onRetry;

  @override
  Widget build(BuildContext context) {
    return Center(
      child: SingleChildScrollView(
        padding: const EdgeInsets.symmetric(horizontal: 24, vertical: 32),
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 360),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              const Text(
                '无法加载今日词汇',
                textAlign: TextAlign.center,
                style: TextStyle(
                  fontSize: 20,
                  fontWeight: FontWeight.w600,
                  color: AppColors.ink,
                ),
              ),
              const SizedBox(height: 10),
              Text(
                message,
                textAlign: TextAlign.center,
                style: const TextStyle(
                  fontSize: 14,
                  color: AppColors.muted,
                  height: 1.55,
                ),
              ),
              const SizedBox(height: 24),
              ElevatedButton(
                key: const ValueKey('study-retry'),
                onPressed: onRetry,
                child: const Text('重试'),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
