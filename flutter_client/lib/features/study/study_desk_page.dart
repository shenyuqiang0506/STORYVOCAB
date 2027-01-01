import 'dart:async';

import 'package:material_ui/material_ui.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../../app/theme.dart';
import '../../core/models/exam_target.dart';
import '../../core/models/study_goal.dart';
import '../../core/models/vocabulary.dart';
import '../../core/network/base_url.dart';
import '../../core/storage/study_draft_store.dart';
import '../../core/utils/word_utils.dart';
import '../account/account_page.dart';
import '../account/updates_page.dart';
import '../exams/exam_page.dart';
import '../learning/reading_page.dart';
import '../learning/learning_scope.dart';
import '../learning/vocabulary_page.dart';
import '../learning/example_reader.dart';
import '../auth/auth_controller.dart';
import '../story/history_page.dart';
import '../generation/generation_api.dart';
import '../generation/generation_controller.dart';
import '../generation/generation_page.dart';
import '../story/story_api.dart';
import '../importing/import_page.dart';
import '../mobile/mobile_tools.dart';
import '../mobile/offline_page.dart';
import 'batch_selection_sheet.dart';
import 'data/study_api.dart';
import 'data/study_models.dart';
import 'exam_picker_page.dart';
import 'goal_page.dart';
import 'study_desk_controller.dart';
import 'study_navigation.dart';
import 'today_panel.dart';

class StudyDeskPage extends StatefulWidget {
  const StudyDeskPage({
    super.key,
    required this.auth,
    required this.studyApi,
    this.preferences,
    required this.storyApi,
    required this.generationApi,
    required this.drafts,
  });

  final AuthController auth;
  final StudyApi studyApi;
  final SharedPreferences? preferences;
  final StoryApi storyApi;
  final GenerationApi generationApi;
  final StudyDraftStore drafts;

  @override
  State<StudyDeskPage> createState() => StudyDeskPageState();
}

class StudyDeskPageState extends State<StudyDeskPage> {
  late StudyDeskController _desk;
  late final _updates = UpdateLog(widget.preferences);
  late GenerationController _generation;
  late int _connectionVersion;
  late final AppLifecycleListener _lifecycle;
  final _manual = TextEditingController();
  int _tab = 0;
  final _selectedPanel = GlobalKey();
  late String? _goal = widget.auth.session?.goal?.exam;
  ExamTarget? _override;
  ExamTarget? get _target => _override ?? ExamTarget.forGoal(_goal);

  void receiveWords(List<VocabularyEntry> words, {String? exam}) {
    if (!mounted || widget.auth.signingOut || !widget.auth.isAuthenticated) {
      return;
    }
    if (!_desk.selectionReady || !_desk.addEntries(words)) {
      notifyLearner(context, _desk.wordError ?? '正在恢复选词，请稍后重试。');
      return;
    }
    FocusManager.instance.primaryFocus?.unfocus();
    setState(() {
      _tab = 0;
      _override = ExamTarget.forPaper(exam) ?? _override;
    });
    Navigator.of(context).popUntil((route) => route.isFirst);
    WidgetsBinding.instance.addPostFrameCallback((_) {
      final panel = _selectedPanel.currentContext;
      if (panel != null) Scrollable.ensureVisible(panel, alignment: 0.15);
    });
  }

  Future<void> _pickExam([ExamTarget? initial]) async {
    if (ModalRoute.isCurrentOf(context) != true) return;
    if (!_desk.selectionReady) {
      notifyLearner(context, '正在恢复选词，请稍后重试。');
      return;
    }
    final completed = await Navigator.push<bool>(
      context,
      MaterialPageRoute(
        builder: (_) => ExamPickerPage(
          desk: _desk,
          api: widget.studyApi,
          initial: initial ?? _target ?? ExamTarget.cet4,
          onTarget: (target) => setState(() => _override = target),
        ),
      ),
    );
    if (mounted && completed == true && _tab != 0) _selectTab(0);
  }

  bool _historyOpen = false;
  bool _nativeTabs = false;
  DateTime _today = beijingDay();
  Timer? _midnight;
  int _refreshId = 0;

  void _refreshPanel() {
    if (mounted) setState(() => _refreshId++);
  }

  void _watchDay() {
    final now = DateTime.now().toUtc();
    final today = beijingDay(now);
    _midnight?.cancel();
    _midnight = Timer(
      today.add(const Duration(hours: 16)).difference(now),
      _watchDay,
    );
    if (_today != today) {
      setState(() {
        _today = today;
        _override = null;
      });
      _desk.startNewDay();
    }
  }

  Future<void> _refreshHome() async {
    try {
      await widget.auth.reloadGoal();
    } catch (_) {
      if (mounted && widget.auth.isAuthenticated) {
        notifyLearner(context, '学习目标刷新失败，已保留原目标。');
      }
    }
    if (!mounted || !widget.auth.isAuthenticated) return;
    _watchDay();
    _refreshPanel();
    if (widget.auth.session?.connected == true && _desk.connected) {
      await _desk.syncToday();
    } else {
      await _desk.loadToday();
    }
  }

  void _selectTab(int index) {
    if (widget.auth.signingOut || _tab == index) return;
    FocusScope.of(context).unfocus();
    setState(() => _tab = index);
  }

  void _initDesk() {
    final session = widget.auth.session;
    final scope = '$serviceOrigin|${session?.email ?? ''}';
    final connected = session?.connected ?? false;
    _desk = StudyDeskController(
      api: widget.studyApi,
      drafts: widget.drafts,
      scope: scope,
      connected: connected,
    );
    _desk.init();
  }

  @override
  void initState() {
    super.initState();
    _initDesk();
    _watchDay();
    _connectionVersion = widget.auth.connectionVersion;
    _generation = _newGeneration();
    _lifecycle = AppLifecycleListener(
      onPause: () => _generation.pause(),
      onResume: () {
        _watchDay();
        widget.auth.refreshSession().then((_) => _refreshPanel());
        _generation.resume();
        _incoming();
      },
    );
    _generation.restore();
    MobileTools.channel.setMethodCallHandler((call) async {
      if (call.method == 'incoming') await _incoming();
    });
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) _incoming();
    });
  }

  GenerationController _newGeneration() => GenerationController(
    api: widget.generationApi,
    stories: widget.storyApi,
    drafts: widget.drafts,
    scope: _desk.scope,
  );

  void _onCleared({required bool cloud}) {
    if (!mounted) return;
    _generation.dispose();
    _generation = _newGeneration();
    if (!cloud) _manual.clear();
    _override = null;
    _desk.dispose();
    _initDesk();
    setState(() {});
  }

  @override
  void didUpdateWidget(StudyDeskPage oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (_goal != widget.auth.session?.goal?.exam) {
      _goal = widget.auth.session?.goal?.exam;
      _override = null;
    }
    final changed = _connectionVersion != widget.auth.connectionVersion;
    _connectionVersion = widget.auth.connectionVersion;
    _desk.updateConnection(
      widget.auth.session?.connected ?? false,
      changed: changed,
    );
  }

  @override
  void dispose() {
    MobileTools.channel.setMethodCallHandler(null);
    _midnight?.cancel();
    _lifecycle.dispose();
    _generation.dispose();
    _manual.dispose();
    _desk.dispose();
    super.dispose();
  }

  // Each native read consumes one item. A second system action can open
  // above a draft without discarding it or waiting for the first route to pop.
  Future<void> _incoming() async {
    if (!mounted || !widget.auth.isAuthenticated || widget.auth.signingOut) {
      return;
    }
    final data = await MobileTools.takeIncoming();
    if (!mounted ||
        data == null ||
        !widget.auth.isAuthenticated ||
        widget.auth.signingOut) {
      return;
    }
    if (data['kind'] == 'offline') {
      final library = widget.auth.library;
      if (library == null) return;
      await Navigator.push<void>(
        context,
        MaterialPageRoute(builder: (_) => OfflinePage(library)),
      );
    } else if (data['kind'] == 'share' || data['kind'] == 'import') {
      await _quickImport(data['text']);
    } else {
      return;
    }
    if (mounted) _incoming();
  }

  Future<void> _quickImport([String? text]) => Navigator.push<void>(
    context,
    MaterialPageRoute(
      builder: (_) => ImportPage(
        onStoryClosed: _refreshPanel,
        quick: true,
        sharedText: text,
        selection: const [],
        scope: _desk.scope,
        storyApi: widget.storyApi,
        drafts: widget.drafts,
      ),
    ),
  );

  Future<void> _openHistory() async {
    if (_historyOpen) return;
    _historyOpen = true;
    await Navigator.push<void>(
      context,
      MaterialPageRoute(
        builder: (_) => HistoryPage(
          onDeleted: _generation.forgetStory,
          api: widget.storyApi,
          drafts: widget.drafts,
          scope: _desk.scope,
        ),
      ),
    );
    _historyOpen = false;
    _refreshPanel();
  }

  List<String> get _words => [for (final entry in _desk.selected) entry.word];

  void _openGeneration() {
    if (ModalRoute.isCurrentOf(context) != true) return;
    final session = widget.auth.session!;
    final words = _generation.pending ? _generation.request!.words : _words;
    _generation.prepare(words, suggestedStyle: _target?.style);
    Navigator.push<void>(
      context,
      MaterialPageRoute(
        builder: (_) => GenerationPage(
          controller: _generation,
          session: session,
          words: words,
          onHistory: _openHistory,
          onStoryClosed: _refreshPanel,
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
    if (!_desk.canImport || ModalRoute.isCurrentOf(context) != true) return;
    final selection = List<VocabularyEntry>.of(_desk.selected);
    await Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (_) => ImportPage(
          onStoryClosed: _refreshPanel,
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
    final signingOut = widget.auth.signingOut;
    return PopScope(
      canPop: _tab == 0 && !signingOut,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop && _tab != 0 && !signingOut) {
          _selectTab(0);
        }
      },
      child: Scaffold(
        extendBody:
            _nativeTabs &&
            _tab == 4 &&
            MediaQuery.viewInsetsOf(context).bottom == 0,
        body: AbsorbPointer(
          absorbing: signingOut,
          child: switch (_tab) {
            1 => ReadingPage(
              target: ExamTarget.forGoal(_goal),
              stories: widget.storyApi,
              drafts: widget.drafts,
              scope: _desk.scope,
            ),
            2 => VocabularyPage(
              reader: ExampleReader(
                widget.storyApi,
                widget.drafts,
                _desk.scope,
              ),
              study: widget.studyApi,
            ),
            3 => ExamPage(
              target: ExamTarget.forGoal(_goal),
              onReading: _pickExam,
              onHistory: _openHistory,
            ),
            4 => AccountPage(
              study: widget.studyApi,
              updates: _updates,
              auth: widget.auth,
              drafts: widget.drafts,
              scope: _desk.scope,
              onHistory: _openHistory,
              onCleared: _onCleared,
              underTabs: _nativeTabs,
            ),
            _ => _home(),
          },
        ),
        bottomNavigationBar: MediaQuery.viewInsetsOf(context).bottom > 0
            ? null
            : StudyNavigation(
                index: _tab,
                select: _selectTab,
                enabled: !signingOut,
                onNativeChanged: (enabled) {
                  if (mounted && enabled != _nativeTabs) {
                    setState(() => _nativeTabs = enabled);
                  }
                },
              ),
      ),
    );
  }

  Widget _home() {
    final keyboard = MediaQuery.viewInsetsOf(context).bottom;
    final compact =
        keyboard > 0 && MediaQuery.sizeOf(context).height - keyboard < 300;
    return SafeArea(
      bottom: false,
      child: ListenableBuilder(
        listenable: _desk,
        builder: (context, _) => Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            if (!compact)
              Padding(
                padding: const EdgeInsets.fromLTRB(24, 12, 12, 4),
                child: Row(
                  children: [
                    Expanded(
                      child: Text(
                        '今日学习',
                        style: Theme.of(context).textTheme.headlineMedium,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                      ),
                    ),
                    IconButton(
                      tooltip: '拍照或粘贴导入',
                      onPressed: () => _quickImport(),
                      icon: const Icon(Icons.add_a_photo_outlined),
                    ),
                    IconButton(
                      tooltip: '练习历史',
                      icon: const Icon(Icons.history),
                      onPressed: _openHistory,
                    ),
                  ],
                ),
              ),
            Expanded(
              key: const ValueKey('desk-content'),
              child: _buildBody(context),
            ),
            if (!compact)
              ListenableBuilder(
                listenable: _generation,
                builder: (_, _) => _buildBottomBar(),
              ),
          ],
        ),
      ),
    );
  }

  Widget _buildBody(BuildContext context) {
    return RefreshIndicator(
      color: AppColors.green,
      backgroundColor: AppColors.paper,
      onRefresh: _refreshHome,
      child: SingleChildScrollView(
        key: const PageStorageKey('desk-scroll'),
        keyboardDismissBehavior: ScrollViewKeyboardDismissBehavior.onDrag,
        physics: const AlwaysScrollableScrollPhysics(),
        padding: const EdgeInsets.fromLTRB(24, 10, 24, 24),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Wrap(
              alignment: WrapAlignment.spaceBetween,
              crossAxisAlignment: WrapCrossAlignment.center,
              spacing: 8,
              children: [
                Text(
                  '${_today.month}月${_today.day}日  周${'一二三四五六日'[_today.weekday - 1]}',
                  style: const TextStyle(color: AppColors.muted),
                ),
                TextButton.icon(
                  key: const ValueKey('study-goal'),
                  icon: const Icon(Icons.flag_outlined, size: 18),
                  label: Text(
                    widget.auth.session?.goal?.caption(_today) ?? '设置学习目标',
                  ),
                  onPressed: () => Navigator.push<void>(
                    context,
                    MaterialPageRoute(builder: (_) => GoalPage(widget.auth)),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 8),
            TodayPanel(
              key: ValueKey((_desk, _connectionVersion, _today, _refreshId)),
              today: _today,
              api: widget.studyApi,
              desk: _desk,
              stories: widget.storyApi,
              drafts: widget.drafts,
              reload: _refreshPanel,
              history: _openHistory,
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  _SelectedPanel(
                    key: _selectedPanel,
                    controller: _desk,
                    onExam: _pickExam,
                    target: _target,
                  ),
                  const SizedBox(height: 28),
                  if (_desk.connected) ...[
                    _TodayHeader(
                      controller: _desk,
                      onSync: () async {
                        await _desk.syncToday();
                        _refreshPanel();
                      },
                    ),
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
                  if (_desk.loading)
                    const LinearProgressIndicator(semanticsLabel: '加载今日词'),
                  if (_desk.loadError != null)
                    TextButton(
                      key: const ValueKey('study-retry'),
                      onPressed: _desk.loadToday,
                      child: const Text('重试'),
                    ),
                  if (_desk.loadError != null)
                    Semantics(
                      liveRegion: true,
                      child: Text(
                        _desk.loadError!,
                        style: const TextStyle(color: AppColors.red),
                      ),
                    ),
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
    final selected = _desk.selectedKeys;
    final recent = _desk.recentKeys;
    return Wrap(
      spacing: 8,
      runSpacing: 8,
      children: [
        for (final item in items)
          _WordTile(
            controller: _desk,
            item: item,
            selected: selected.contains(item.normalizedWord),
            recent: recent.contains(item.normalizedWord),
          ),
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
    if (!pending &&
        !_desk.loaded &&
        _desk.snapshot == null &&
        !_desk.canImport) {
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
  const _SelectedPanel({
    super.key,
    required this.controller,
    required this.onExam,
    required this.target,
  });
  final VoidCallback onExam;
  final ExamTarget? target;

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
          Wrap(
            alignment: WrapAlignment.spaceBetween,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              Text(
                '已选 $count / $maxTargetWords',
                style: const TextStyle(
                  fontSize: 15,
                  fontWeight: FontWeight.w600,
                  color: AppColors.ink,
                ),
              ),
              TextButton(
                key: const ValueKey('exam-picker'),
                style: TextButton.styleFrom(
                  padding: const EdgeInsets.symmetric(horizontal: 6),
                ),
                onPressed: controller.selectionReady ? onExam : null,
                child: Text(target == null ? '备考词表' : '${target!.label}词表'),
              ),
              if (count > 0)
                TextButton(
                  key: const ValueKey('selection-clear'),
                  style: TextButton.styleFrom(
                    minimumSize: const Size(48, 48),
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
              semanticsLabel: '已选目标词',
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
      excludeSemantics: true,
      onTap: onRemove,
      child: InkWell(
        key: ValueKey('selected-word-$word'),
        borderRadius: BorderRadius.circular(6),
        onTap: onRemove,
        child: Container(
          constraints: const BoxConstraints(minWidth: 48, minHeight: 48),
          padding: const EdgeInsets.fromLTRB(10, 6, 6, 6),
          decoration: BoxDecoration(
            color: AppColors.tint,
            borderRadius: BorderRadius.circular(6),
            border: Border.all(color: AppColors.line),
          ),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              Flexible(
                child: Text(
                  word,
                  style: const TextStyle(
                    fontSize: 14,
                    fontWeight: FontWeight.w500,
                    color: AppColors.ink,
                    height: 1.3,
                  ),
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
  const _TodayHeader({required this.controller, required this.onSync});
  final VoidCallback onSync;

  final StudyDeskController controller;

  @override
  Widget build(BuildContext context) {
    final snapshot = controller.snapshot;
    final date = _formatStudyDate(snapshot?.studyDate ?? '');
    final showFilters = snapshot?.items.isNotEmpty ?? false;
    final time = snapshot?.syncedAt?.toLocal();
    final full = controller.selectedCount >= maxTargetWords;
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
            if (showFilters)
              TextButton(
                key: const ValueKey('study-batch-button'),
                style: TextButton.styleFrom(
                  minimumSize: const Size(48, 48),
                  padding: const EdgeInsets.symmetric(horizontal: 6),
                ),
                onPressed: full || controller.syncing
                    ? null
                    : () => showBatchSelection(context, controller),
                child: Text(full ? '已选满' : '批量选词'),
              ),
            TextButton(
              key: const ValueKey('study-sync-button'),
              style: TextButton.styleFrom(
                minimumSize: const Size(48, 48),
                padding: const EdgeInsets.symmetric(horizontal: 8),
                tapTargetSize: MaterialTapTargetSize.shrinkWrap,
              ),
              onPressed: controller.syncing || controller.loading
                  ? null
                  : onSync,
              child: Text(controller.syncing ? '同步中…' : '同步'),
            ),
          ],
        ),
        if (time != null || snapshot?.possiblyIncomplete == true)
          Text(
            [
              if (time != null)
                '上次同步 ${time.hour.toString().padLeft(2, '0')}:${time.minute.toString().padLeft(2, '0')}',
              if (snapshot?.possiblyIncomplete == true) '今日词可能不完整',
            ].join(' · '),
            style: Theme.of(context).textTheme.bodySmall,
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
      height: 54,
      padding: const EdgeInsets.all(3),
      decoration: BoxDecoration(
        color: AppColors.tint,
        borderRadius: BorderRadius.circular(8),
      ),
      child: Row(
        children: [
          for (final (value, label) in _options)
            Expanded(
              flex: value == 'focus' ? 3 : 2,
              child: Semantics(
                button: true,
                selected: controller.filter == value,
                child: InkWell(
                  key: ValueKey('study-filter-$value'),
                  borderRadius: BorderRadius.circular(6),
                  onTap: () => controller.setFilter(value),
                  child: AnimatedContainer(
                    duration: MediaQuery.disableAnimationsOf(context)
                        ? Duration.zero
                        : const Duration(milliseconds: 150),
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
  const _WordTile({
    required this.controller,
    required this.item,
    required this.selected,
    required this.recent,
  });

  final StudyDeskController controller;
  final StudyItem item;
  final bool selected;
  final bool recent;

  @override
  Widget build(BuildContext context) {
    final feedback = [
      if (item.feedbackLabel.isNotEmpty) item.feedbackLabel,
      if (item.isNew) '新学',
      if (!item.isFinished) '未完成',
      if (recent) '近期已选用',
    ].join(' · ');
    final feedbackColor = switch (item.firstResponse) {
      'FORGET' => AppColors.red,
      'VAGUE' => AppColors.warning,
      _ => AppColors.muted,
    };
    final label = [
      item.spelling,
      item.isNew ? '新学' : '复习',
      item.isFinished ? '已完成' : '未完成',
      if (item.feedbackLabel.isNotEmpty) item.feedbackLabel,
      if (recent) '近期已选用',
    ].join('，');
    return Semantics(
      button: true,
      selected: selected,
      label: label,
      excludeSemantics: true,
      onTap: () => controller.toggleWord(item.spelling),
      child: InkWell(
        key: ValueKey('study-word-${item.spelling}'),
        borderRadius: BorderRadius.circular(8),
        onTap: () => controller.toggleWord(item.spelling),
        child: Container(
          constraints: const BoxConstraints(
            minWidth: 48,
            minHeight: 48,
            maxWidth: 240,
          ),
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
