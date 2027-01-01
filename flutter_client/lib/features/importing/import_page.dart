import 'dart:async';

import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import '../../app/theme.dart';
import '../../core/models/vocabulary.dart';
import '../../core/network/api_exception.dart';
import '../../core/storage/study_draft_store.dart';
import '../../core/utils/word_utils.dart';
import '../mobile/mobile_tools.dart';
import '../mobile/target_picker.dart';
import '../story/story_api.dart';
import '../story/story.dart';
import '../story/story_page.dart';

class ImportPage extends StatefulWidget {
  const ImportPage({
    super.key,
    required this.selection,
    required this.scope,
    required this.storyApi,
    required this.drafts,
    this.onStoryClosed,
    this.openImported,
    this.quick = false,
    this.sharedText,
  });

  final VoidCallback? onStoryClosed;
  final Widget Function(Story story)? openImported;
  final bool quick;
  final String? sharedText;
  final List<VocabularyEntry> selection;
  final String scope;
  final StoryApi storyApi;
  final StudyDraftStore drafts;

  @override
  State<ImportPage> createState() => _ImportPageState();
}

class _ImportPageState extends State<ImportPage> {
  final _title = TextEditingController();
  final _english = TextEditingController();
  final _chinese = TextEditingController();
  final Map<String, TextEditingController> _meanings = {};

  late final List<VocabularyEntry> _vocabulary;
  Timer? _saveTimer;
  bool _draftLoaded = false;
  bool _completed = false;
  bool _busy = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _vocabulary = List<VocabularyEntry>.of(widget.selection);
    for (final entry in _vocabulary) {
      final key = normalizeWord(entry.word);
      final controller = TextEditingController(text: entry.meaning.trim());
      controller.addListener(_scheduleSave);
      _meanings[key] = controller;
    }
    _title.addListener(_scheduleSave);
    _english.addListener(_scheduleSave);
    _chinese.addListener(_scheduleSave);
    if (widget.quick) {
      _draftLoaded = true;
      final text = widget.sharedText?.trim() ?? '';
      if (RegExp(r'^https?://\S+$', caseSensitive: false).hasMatch(text)) {
        _error = '只收到链接，请从原文复制正文后粘贴。';
      } else {
        _english.text = text;
      }
    } else {
      _loadDraft();
    }
  }

  @override
  void dispose() {
    _saveTimer?.cancel();
    if (_draftLoaded && !_completed) {
      _persistDraftNow();
    }
    _title.dispose();
    _english.dispose();
    _chinese.dispose();
    for (final controller in _meanings.values) {
      controller.dispose();
    }
    super.dispose();
  }

  Future<void> _loadDraft() async {
    final saved = await widget.drafts.readImportDraft(widget.scope);
    if (!mounted) return;
    if (saved != null) {
      _title.text = saved.title;
      _english.text = saved.english;
      _chinese.text = saved.chinese;
      for (final entry in saved.vocabulary) {
        final controller = _meanings[normalizeWord(entry.word)];
        if (controller != null && controller.text.trim().isEmpty) {
          controller.text = entry.meaning;
        }
      }
    }
    if (!mounted) return;
    setState(() => _draftLoaded = true);
  }

  List<VocabularyEntry> _currentVocabulary() => [
    for (final entry in _vocabulary)
      VocabularyEntry(
        word: entry.word,
        meaning: _meanings[normalizeWord(entry.word)]?.text.trim() ?? '',
      ),
  ];

  void _scheduleSave() {
    if (widget.quick || !_draftLoaded || _completed) return;
    _saveTimer?.cancel();
    _saveTimer = Timer(const Duration(milliseconds: 350), _persistDraftNow);
  }

  void _persistDraftNow() {
    if (widget.quick) return;
    final vocabulary = _currentVocabulary();
    unawaited(
      widget.drafts.writeImportDraft(
        widget.scope,
        ImportDraft(
          title: _title.text,
          english: _english.text,
          chinese: _chinese.text,
          vocabulary: vocabulary,
        ),
      ),
    );
    unawaited(widget.drafts.writeSelection(widget.scope, vocabulary));
  }

  Future<void> _clearDraft() async {
    if (_busy) return;
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: const Text('清空草稿？'),
        actions: [
          TextButton(
            key: const ValueKey('clear-draft-cancel'),
            onPressed: () => Navigator.of(dialogContext).pop(false),
            child: const Text('取消'),
          ),
          TextButton(
            key: const ValueKey('clear-draft-confirm'),
            onPressed: () => Navigator.of(dialogContext).pop(true),
            child: const Text('清空'),
          ),
        ],
      ),
    );
    if (confirmed != true || !mounted) return;
    _saveTimer?.cancel();
    _title.clear();
    _english.clear();
    _chinese.clear();
    for (final controller in _meanings.values) {
      controller.clear();
    }
    if (widget.quick) {
      setState(() {
        _vocabulary.clear();
        _error = null;
      });
      return;
    }
    await widget.drafts.clearImportDraft(widget.scope);
    await widget.drafts.writeSelection(widget.scope, [
      for (final entry in _vocabulary) VocabularyEntry(word: entry.word),
    ]);
    if (mounted) {
      setState(() => _error = null);
    }
  }

  bool _scanning = false;
  Future<void> _scan(bool camera) async {
    if (_busy || _scanning) return;
    FocusScope.of(context).unfocus();
    setState(() {
      _scanning = true;
      _error = null;
    });
    try {
      final text = (await MobileTools.scan(camera: camera))?.trim();
      if (!mounted || text == null) return;
      if (text.isEmpty) {
        setState(() => _error = '没有识别到文字，请重拍或手动粘贴。');
        return;
      }
      final prefix = _english.text.trimRight();
      _english.text = prefix.isEmpty ? text : '$prefix\n\n$text';
      _english.selection = TextSelection.collapsed(
        offset: _english.text.length,
      );
    } catch (e) {
      if (mounted) {
        setState(
          () => _error = e is PlatformException && e.code == 'denied'
              ? '未获得相机权限，可从相册选取或手动粘贴。'
              : '无法识别图片，请重新选择或手动粘贴。',
        );
      }
    } finally {
      if (mounted) setState(() => _scanning = false);
    }
  }

  Future<void> _pickWords() async {
    FocusScope.of(context).unfocus();
    final words = articleWords(_english.text);
    if (words.length < 2) {
      setState(() => _error = '请先校对英文原文，至少需要两个不同的单词。');
      return;
    }
    final selected = await Navigator.push<Set<String>>(
      context,
      MaterialPageRoute(
        builder: (_) => TargetPicker(
          words: words,
          initial: _vocabulary.map((e) => e.word).toSet(),
        ),
      ),
    );
    if (!mounted || selected == null) return;
    setState(() {
      _error = null;
      _vocabulary
        ..clear()
        ..addAll(selected.map((w) => VocabularyEntry(word: w)));
      for (final word in selected) {
        _meanings.putIfAbsent(word, () => TextEditingController());
      }
    });
  }

  Future<void> _leave() async {
    if (_busy || _scanning) return;
    if (_english.text.isNotEmpty ||
        _chinese.text.isNotEmpty ||
        _title.text.isNotEmpty) {
      final leave = await showDialog<bool>(
        context: context,
        builder: (ctx) => AlertDialog(
          title: const Text('放弃这次导入？'),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx),
              child: const Text('继续校对'),
            ),
            TextButton(
              onPressed: () => Navigator.pop(ctx, true),
              child: const Text('放弃'),
            ),
          ],
        ),
      );
      if (!mounted || leave != true) return;
    }
    Navigator.pop(context);
  }

  Future<void> _submit() async {
    if (_busy || _scanning || _completed || !_draftLoaded) return;
    FocusScope.of(context).unfocus();
    final title = _title.text.trim();
    if (title.length > 150) {
      setState(() => _error = '标题最多 150 个字符。');
      return;
    }
    final en = splitParagraphs(_english.text);
    if (en.isEmpty) {
      setState(() => _error = '请粘贴英文原文。');
      return;
    }
    if (en.length > 30) {
      setState(() => _error = '英文原文最多 30 段。');
      return;
    }
    if (en.any((paragraph) => paragraph.length > 5000)) {
      setState(() => _error = '英文段落单段最多 5000 个字符。');
      return;
    }
    final zh = splitParagraphs(_chinese.text);
    if (zh.length > 30) {
      setState(() => _error = '中文译文最多 30 段。');
      return;
    }
    if (zh.any((paragraph) => paragraph.length > 5000)) {
      setState(() => _error = '中文译文单段最多 5000 个字符。');
      return;
    }
    final vocabulary = _currentVocabulary();
    if (vocabulary.length < 2 || vocabulary.length > maxTargetWords) {
      setState(() => _error = '目标词须为 2–$maxTargetWords 个。');
      return;
    }
    if (widget.quick) {
      final words = articleWords(_english.text);
      if (vocabulary.any((e) => !words.contains(e.word))) {
        setState(() => _error = '原文已改变，请重新选择目标词。');
        return;
      }
    }
    if (vocabulary.any((entry) => entry.meaning.length > 300)) {
      setState(() => _error = '单个释义最多 300 个字符。');
      return;
    }

    _saveTimer?.cancel();
    _persistDraftNow();
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final record = await widget.storyApi.importStory(
        title: title,
        enParagraphs: en,
        zhParagraphs: zh,
        vocabulary: vocabulary,
      );
      _completed = true;
      if (!widget.quick) {
        await widget.drafts.clearImportDraft(widget.scope);
        await widget.drafts.writeSelection(widget.scope, vocabulary);
      }
      if (!mounted) return;
      final onStoryClosed = widget.onStoryClosed;
      final destination =
          widget.openImported?.call(record) ??
          StoryPage(
            story: record,
            scope: widget.scope,
            drafts: widget.drafts,
            api: widget.storyApi,
          );
      await Navigator.of(
        context,
      ).pushReplacement(MaterialPageRoute<void>(builder: (_) => destination));
      onStoryClosed?.call();
    } on ApiException catch (error) {
      if (mounted) {
        setState(
          () => _error = error.isNetwork
              ? '未收到导入结果，请先查看练习历史，避免重复导入。'
              : error.message,
        );
      }
    } catch (_) {
      if (mounted) {
        setState(() => _error = '导入失败，请稍后重试。');
      }
    } finally {
      if (mounted && !_completed) {
        setState(() => _busy = false);
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final needsWords = widget.quick && _vocabulary.isEmpty;
    return PopScope(
      canPop: !widget.quick && !_busy && !_scanning,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop && widget.quick) _leave();
      },
      child: Scaffold(
        appBar: AppBar(
          title: Text(widget.quick ? '校对短文' : '导入短文'),
          actions: [
            TextButton(
              key: const ValueKey('import-clear-draft'),
              onPressed: _busy || _scanning ? null : _clearDraft,
              child: const Text('清空'),
            ),
          ],
        ),
        body: SafeArea(
          child: !_draftLoaded
              ? const Center(
                  child: SizedBox(
                    width: 22,
                    height: 22,
                    child: CircularProgressIndicator(strokeWidth: 2),
                  ),
                )
              : Column(
                  children: [
                    Expanded(
                      child: SingleChildScrollView(
                        padding: const EdgeInsets.fromLTRB(24, 8, 24, 24),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: [
                            Wrap(
                              spacing: 10,
                              children: [
                                TextButton.icon(
                                  icon: const Icon(Icons.photo_camera_outlined),
                                  label: const Text('拍照识别'),
                                  onPressed: _busy || _scanning
                                      ? null
                                      : () => _scan(true),
                                ),
                                TextButton.icon(
                                  icon: const Icon(Icons.image_outlined),
                                  label: const Text('从相册选取'),
                                  onPressed: _busy || _scanning
                                      ? null
                                      : () => _scan(false),
                                ),
                              ],
                            ),
                            if (_scanning) const LinearProgressIndicator(),
                            const SizedBox(height: 12),
                            TextField(
                              key: const ValueKey('import-title'),
                              controller: _title,
                              enabled: !_busy,
                              textInputAction: TextInputAction.next,
                              inputFormatters: [
                                LengthLimitingTextInputFormatter(150),
                              ],
                              decoration: const InputDecoration(
                                labelText: '标题（可选）',
                              ),
                            ),
                            const SizedBox(height: 16),
                            TextField(
                              key: const ValueKey('import-en'),
                              controller: _english,
                              enabled: !_busy,
                              keyboardType: TextInputType.multiline,
                              minLines: 6,
                              maxLines: 14,
                              textAlignVertical: TextAlignVertical.top,
                              decoration: const InputDecoration(
                                labelText: '英文原文',
                                helperText: '段落之间空一行',
                                alignLabelWithHint: true,
                              ),
                            ),
                            const SizedBox(height: 16),
                            TextField(
                              key: const ValueKey('import-zh'),
                              controller: _chinese,
                              enabled: !_busy,
                              keyboardType: TextInputType.multiline,
                              minLines: 3,
                              maxLines: 8,
                              textAlignVertical: TextAlignVertical.top,
                              decoration: const InputDecoration(
                                labelText: '中文译文（可选）',
                                helperText: '与英文段落一一对应',
                                alignLabelWithHint: true,
                              ),
                            ),
                            const SizedBox(height: 28),
                            if (widget.quick && !needsWords)
                              OutlinedButton.icon(
                                key: const ValueKey('choose-targets'),
                                onPressed: _busy || _scanning
                                    ? null
                                    : _pickWords,
                                icon: const Icon(Icons.checklist),
                                label: Text('已选 ${_vocabulary.length} 个目标词'),
                              ),
                            if (_vocabulary.isNotEmpty)
                              Text(
                                '目标词释义',
                                style: Theme.of(context).textTheme.titleMedium,
                              ),
                            const SizedBox(height: 12),
                            for (final entry in _vocabulary) ...[
                              Padding(
                                padding: const EdgeInsets.only(bottom: 10),
                                child: Row(
                                  crossAxisAlignment: CrossAxisAlignment.center,
                                  children: [
                                    SizedBox(
                                      width: 118,
                                      child: Text(
                                        entry.word,
                                        style: const TextStyle(
                                          fontSize: 16,
                                          fontWeight: FontWeight.w600,
                                          color: AppColors.ink,
                                          height: 1.3,
                                        ),
                                      ),
                                    ),
                                    const SizedBox(width: 12),
                                    Expanded(
                                      child: TextField(
                                        key: ValueKey(
                                          'import-meaning-${entry.word}',
                                        ),
                                        controller:
                                            _meanings[normalizeWord(
                                              entry.word,
                                            )],
                                        enabled: !_busy,
                                        textInputAction: TextInputAction.next,
                                        inputFormatters: [
                                          LengthLimitingTextInputFormatter(300),
                                        ],
                                        decoration: const InputDecoration(
                                          hintText: '释义',
                                          isDense: true,
                                        ),
                                      ),
                                    ),
                                  ],
                                ),
                              ),
                            ],
                          ],
                        ),
                      ),
                    ),
                    if (_error != null)
                      Padding(
                        padding: const EdgeInsets.fromLTRB(24, 6, 24, 2),
                        child: ConstrainedBox(
                          constraints: const BoxConstraints(maxHeight: 72),
                          child: SingleChildScrollView(
                            child: Semantics(
                              liveRegion: true,
                              child: Text(
                                _error!,
                                key: const ValueKey('import-error'),
                                style: const TextStyle(
                                  color: AppColors.red,
                                  fontSize: 13.5,
                                  height: 1.45,
                                ),
                              ),
                            ),
                          ),
                        ),
                      ),
                    Padding(
                      padding: const EdgeInsets.fromLTRB(24, 8, 24, 16),
                      child: ElevatedButton(
                        key: ValueKey(
                          needsWords ? 'choose-targets' : 'import-submit',
                        ),
                        onPressed: _busy || _scanning
                            ? null
                            : needsWords
                            ? _pickWords
                            : _submit,
                        child: Text(
                          needsWords
                              ? '选择目标词（2–30 个）'
                              : _busy
                              ? '正在导入…'
                              : widget.openImported != null
                              ? '导入并自译'
                              : '导入短文',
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
