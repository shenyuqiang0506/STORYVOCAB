import 'dart:async';

import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import '../../app/theme.dart';
import '../../core/models/vocabulary.dart';
import '../../core/network/api_exception.dart';
import '../../core/storage/study_draft_store.dart';
import '../../core/utils/word_utils.dart';
import '../story/story_api.dart';
import '../story/story_page.dart';

class ImportPage extends StatefulWidget {
  const ImportPage({
    super.key,
    required this.selection,
    required this.scope,
    required this.storyApi,
    required this.drafts,
  });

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
    _loadDraft();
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
    if (!_draftLoaded || _completed) return;
    _saveTimer?.cancel();
    _saveTimer = Timer(const Duration(milliseconds: 350), _persistDraftNow);
  }

  void _persistDraftNow() {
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
    await widget.drafts.clearImportDraft(widget.scope);
    await widget.drafts.writeSelection(widget.scope, [
      for (final entry in _vocabulary) VocabularyEntry(word: entry.word),
    ]);
    if (mounted) {
      setState(() => _error = null);
    }
  }

  Future<void> _submit() async {
    if (_busy || !_draftLoaded) return;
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
      await widget.drafts.clearImportDraft(widget.scope);
      await widget.drafts.writeSelection(widget.scope, vocabulary);
      if (!mounted) return;
      await Navigator.of(context).pushReplacement(
        MaterialPageRoute<void>(
          builder: (_) => StoryPage(
            story: record,
            scope: widget.scope,
            drafts: widget.drafts,
            api: widget.storyApi,
          ),
        ),
      );
    } on ApiException catch (error) {
      if (mounted) {
        setState(() => _error = error.message);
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
    return Scaffold(
      appBar: AppBar(
        title: const Text('导入短文'),
        actions: [
          TextButton(
            key: const ValueKey('import-clear-draft'),
            onPressed: _busy ? null : _clearDraft,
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
                                          _meanings[normalizeWord(entry.word)],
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
                      key: const ValueKey('import-submit'),
                      onPressed: _busy ? null : _submit,
                      child: Text(_busy ? '正在导入…' : '导入短文'),
                    ),
                  ),
                ],
              ),
      ),
    );
  }
}
