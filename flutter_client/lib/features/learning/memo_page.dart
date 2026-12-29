import 'package:material_ui/material_ui.dart';

import '../../app/theme.dart';
import '../../core/utils/word_utils.dart';
import 'learning_models.dart';
import 'learning_scope.dart';

Future<void> openMemo(BuildContext context, List<String> words) async {
  if (!LearningScope.of(context).canWrite ||
      ModalRoute.isCurrentOf(context) != true) {
    return;
  }
  final unique = words.map(normalizeWord).toSet().toList()..sort();
  if (unique.isEmpty || unique.length > 1000) {
    notifyLearner(context, '每次可选择 1–1000 个词。');
    return;
  }
  await Navigator.push<void>(
    context,
    MaterialPageRoute(builder: (_) => _MemoPage(words: unique)),
  );
}

/// 读后词汇的勾选留在上一层。操作被阻止或取消时无需重选。
Future<void> chooseMemoWords(BuildContext context, List<String> words) async {
  final selected = <String>{};
  await showModalBottomSheet<void>(
    context: context,
    useSafeArea: true,
    isScrollControlled: true,
    showDragHandle: true,
    shape: const RoundedRectangleBorder(
      borderRadius: BorderRadius.vertical(top: Radius.circular(12)),
    ),
    builder: (sheet) => StatefulBuilder(
      builder: (context, update) => SafeArea(
        top: false,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Text('读后词汇', style: Theme.of(context).textTheme.titleLarge),
            Flexible(
              child: ListView(
                shrinkWrap: true,
                children: [
                  for (final word in words)
                    CheckboxListTile(
                      title: Text(word),
                      value: selected.contains(word),
                      onChanged: (value) => update(() {
                        if (value == true) {
                          selected.add(word);
                        } else {
                          selected.remove(word);
                        }
                      }),
                    ),
                ],
              ),
            ),
            Padding(
              padding: const EdgeInsets.all(16),
              child: ElevatedButton(
                onPressed: selected.isEmpty
                    ? null
                    : () => openMemo(sheet, selected.toList()),
                child: Text('墨墨操作 · ${selected.length}'),
              ),
            ),
          ],
        ),
      ),
    ),
  );
}

class _MemoPage extends StatefulWidget {
  const _MemoPage({required this.words});
  final List<String> words;
  @override
  State<_MemoPage> createState() => _MemoPageState();
}

class _MemoPageState extends State<_MemoPage> {
  MemoAction _action = MemoAction.add;
  WriteReceipt? _receipt;
  final _title = TextEditingController();
  final _books = <Notepad>[];
  String? _book;
  int? _offset = 0;
  String? _error;
  bool _busy = false;
  bool _uncertain = false;

  @override
  void dispose() {
    _title.dispose();
    super.dispose();
  }

  Future<void> _run(Future<void> Function() action) async {
    if (_busy || !LearningScope.of(context).canWrite) return;
    FocusScope.of(context).unfocus();
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await action();
    } catch (e) {
      _error = learningError(e);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _loadBooks() => _run(() async {
    final books = await LearningScope.of(context).api.books(_offset!);
    _books.addAll(books.items);
    _offset = books.next;
  });

  Future<void> _preview() => _run(() async {
    if (_action == MemoAction.notepad &&
        _book == null &&
        _title.text.trim().isEmpty) {
      _error = '请输入云词本名称或选择已有词本。';
      return;
    }
    _receipt = await LearningScope.of(context).api
        .preview(_action, widget.words, bookId: _book, title: _title.text);
    _uncertain = false;
  });

  Future<void> _confirm() => _run(() async {
    final receipt = _receipt!;
    if (_uncertain || !receipt.canConfirm) return;
    // 确认发出后，若接收回执失败，只允许按原编号核对。
    _uncertain = true;
    _receipt = await LearningScope.of(context).api.confirm(receipt);
    _uncertain = false;
  });

  Future<void> _check() => _run(() async {
    final previous = _receipt!;
    final result = await LearningScope.of(context).api.check(previous);
    if (result.state == 'preview') {
      _receipt = null;
      _error = '尚未取得写入回执，请重新预览。';
    } else {
      _receipt = result;
    }
    _uncertain = false;
  });

  void _edit() => setState(() {
    _receipt = null;
    _error = null;
    _uncertain = false;
  });

  @override
  Widget build(BuildContext context) {
    final receipt = _receipt;
    final theme = Theme.of(context).textTheme;
    if (!LearningScope.of(context).canWrite) {
      return Scaffold(
        appBar: AppBar(),
        body: const Center(child: Text('墨墨连接已变更，请重新连接。')),
      );
    }
    return PopScope(
      canPop: !_busy,
      child: Scaffold(
        appBar: AppBar(title: const Text('墨墨操作')),
        body: SafeArea(
          child: Column(
            children: [
              if (_busy) const LinearProgressIndicator(minHeight: 2),
              Expanded(
                child: AbsorbPointer(
                  absorbing: _busy,
                  child: ListView(
                    key: ValueKey(receipt?.state),
                    padding: const EdgeInsets.fromLTRB(22, 12, 22, 22),
                    children: receipt == null
                        ? _options(theme)
                        : _summary(receipt, theme),
                  ),
                ),
              ),
              if (_error != null)
                ConstrainedBox(
                  constraints: const BoxConstraints(maxHeight: 70),
                  child: SingleChildScrollView(
                    padding: const EdgeInsets.symmetric(horizontal: 22),
                    child: Text(
                      _error!,
                      style: const TextStyle(color: AppColors.red),
                    ),
                  ),
                ),
              Padding(
                padding: const EdgeInsets.fromLTRB(22, 10, 22, 16),
                child: _controls(receipt),
              ),
            ],
          ),
        ),
      ),
    );
  }

  List<Widget> _options(TextTheme theme) => [
    Text('已选 ${widget.words.length} 个词', style: theme.titleLarge),
    const SizedBox(height: 8),
    Text(
      widget.words.join(' · '),
      maxLines: 4,
      overflow: TextOverflow.ellipsis,
      style: theme.bodyMedium,
    ),
    const SizedBox(height: 24),
    for (final action in MemoAction.values) ...[
      const Divider(),
      ListTile(
        contentPadding: EdgeInsets.zero,
        selected: _action == action,
        leading: Icon(switch (action) {
          MemoAction.add => Icons.playlist_add,
          MemoAction.advance => Icons.event_available,
          MemoAction.notepad => Icons.book_outlined,
        }),
        title: Text(action.label),
        trailing: Icon(
          _action == action
              ? Icons.radio_button_checked
              : Icons.radio_button_off,
        ),
        onTap: () => setState(() {
          _action = action;
          _error = null;
        }),
      ),
    ],
    if (_action == MemoAction.notepad) ...[
      const SizedBox(height: 18),
      TextField(
        controller: _title,
        maxLength: 60,
        onChanged: (_) => setState(() => _book = null),
        decoration: const InputDecoration(labelText: '新建云词本名称'),
      ),
      for (final book in _books)
        ListTile(
          contentPadding: EdgeInsets.zero,
          title: Text(book.title),
          selected: _book == book.id,
          onTap: () => setState(() {
            _book = book.id;
            _title.clear();
          }),
          trailing: Icon(
            _book == book.id ? Icons.check_circle : Icons.circle_outlined,
          ),
        ),
      if (_offset != null)
        TextButton(
          onPressed: _loadBooks,
          child: Text(_offset == 0 ? '选择已有云词本' : '加载更多词本'),
        ),
      if (_books.isEmpty && _offset == null) const Text('没有可追加的云词本'),
    ],
  ];

  List<Widget> _summary(WriteReceipt receipt, TextTheme theme) {
    final unsettled = _uncertain || receipt.unsettled;
    final title = unsettled
        ? '上次写入待核对'
        : switch (receipt.state) {
            'done' => '成功 ${receipt.success} / ${receipt.pending.length}',
            'checked' => '已核对当前状态',
            'blocked' => '今日学习尚未初始化',
            'failed' => '写入失败',
            _ =>
              receipt.pending.isEmpty
                  ? '没有需要写入的词'
                  : '预览 · ${receipt.action.label}',
          };
    return [
      Text(title, style: theme.headlineMedium),
      const SizedBox(height: 12),
      Text(
        receipt.action != MemoAction.notepad
            ? receipt.title
            : '${receipt.creating ? '新建' : '追加到'}「${receipt.title}」',
        style: theme.titleMedium,
      ),
      if (receipt.blocked) const Text('请先打开墨墨开始今日学习，再返回这里预览。所选词已保留。'),
      if (unsettled) const Text('暂时无法确认结果。核对只读取墨墨记录。'),
      if (receipt.message.isNotEmpty) Text(receipt.message),
      if (receipt.canConfirm && !unsettled)
        Text(switch (receipt.action) {
          MemoAction.advance => '确认后将符合条件的词提前到今天复习。',
          MemoAction.notepad => '仅写入未发布的云词本，不会加入学习规划。',
          MemoAction.add => '确认后加入学习规划，不会提前复习。',
        }, style: theme.bodyMedium),
      if (receipt.observed case final List<String> observed) ...[
        const SizedBox(height: 20),
        Text('当前可见 ${observed.length} 个词', style: theme.titleMedium),
        if (observed.isNotEmpty)
          Text(observed.join(' · '), style: readingStyle),
        if (receipt.success == null) const Text('当前可见数无法确定本次实际写入数量。'),
      ],
      for (final (label, words) in [
        (receipt.canConfirm && !unsettled ? '待提交' : '本批词汇', receipt.pending),
        ('已跳过', receipt.skipped),
        ('未匹配', receipt.missing),
      ])
        if (words.isNotEmpty) ...[
          const SizedBox(height: 22),
          Text('$label · ${words.length}', style: theme.bodySmall),
          Text(words.join(' · '), style: readingStyle.copyWith(fontSize: 18)),
        ],
    ];
  }

  Widget _controls(WriteReceipt? receipt) {
    if (receipt == null) {
      return ElevatedButton(
        onPressed: _busy ? null : _preview,
        child: const Text('预览操作'),
      );
    }
    final confirm = receipt.canConfirm && !_uncertain;
    final check = _uncertain || receipt.unsettled || receipt.state == 'done';
    return Row(
      children: [
        if (!check)
          TextButton(
            onPressed: _busy ? null : _edit,
            child: const Text('调整操作'),
          ),
        Expanded(
          child: ElevatedButton(
            onPressed: _busy
                ? null
                : check
                ? _check
                : confirm
                ? _confirm
                : receipt.state == 'checked'
                ? _edit
                : _preview,
            child: Text(
              check
                  ? '核对结果'
                  : confirm
                  ? '确认写入'
                  : receipt.state == 'checked'
                  ? '返回选择'
                  : '重新预览',
            ),
          ),
        ),
      ],
    );
  }
}
