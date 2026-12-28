// ignore_for_file: prefer_initializing_formals
import 'dart:async';

import 'package:flutter/foundation.dart';

import '../../core/models/vocabulary.dart';
import '../../core/network/api_exception.dart';
import '../../core/storage/study_draft_store.dart';
import '../../core/utils/word_utils.dart';
import 'data/study_api.dart';
import 'data/study_models.dart';

/// 学习台状态：今日词快照、筛选、选词与本地草稿。
class StudyDeskController extends ChangeNotifier {
  StudyDeskController({
    required StudyApi api,
    required StudyDraftStore drafts,
    required this.scope,
    required this.connected,
  }) : _api = api,
       _drafts = drafts;

  final StudyApi _api;
  final StudyDraftStore _drafts;
  final String scope;

  /// 是否已连接墨墨（邮箱账号默认未连接，只能手动选词）。
  final bool connected;

  StudySnapshot? _snapshot;
  List<VocabularyEntry> _selected = const [];
  bool _loading = false;
  bool _syncing = false;
  bool _loaded = false;
  bool _disposed = false;
  String? _loadError;
  String? _syncError;
  String? _wordError;
  String _filter = 'focus';

  StudySnapshot? get snapshot => _snapshot;

  List<VocabularyEntry> get selected => _selected;

  Set<String> get selectedKeys =>
      _selected.map((entry) => normalizeWord(entry.word)).toSet();

  bool get loading => _loading;

  bool get syncing => _syncing;

  bool get loaded => _loaded;

  String? get loadError => _loadError;

  String? get syncError => _syncError;

  String? get wordError => _wordError;

  String get filter => _filter;

  int get selectedCount => _selected.length;

  bool get canImport =>
      _selected.length >= 2 && _selected.length <= maxTargetWords;

  Set<String> get recentKeys => (_snapshot?.recentWords ?? const <String>[])
      .map(normalizeWord)
      .toSet();

  List<StudyItem> get visibleItems {
    final items = List<StudyItem>.of(_snapshot?.items ?? const <StudyItem>[]);
    items.sort((a, b) {
      final rank = _reviewRank(a.firstResponse) - _reviewRank(b.firstResponse);
      if (rank != 0) return rank;
      return a.order - b.order;
    });
    return items.where(_matchesFilter).toList(growable: false);
  }

  int _reviewRank(String? response) {
    if (response == 'FORGET') return 0;
    if (response == 'VAGUE') return 1;
    return 2;
  }

  bool _matchesFilter(StudyItem item) {
    switch (_filter) {
      case 'FORGET':
        return item.firstResponse == 'FORGET';
      case 'VAGUE':
        return item.firstResponse == 'VAGUE';
      case 'all':
        return true;
      case 'focus':
      default:
        return item.firstResponse == 'FORGET' ||
            item.firstResponse == 'VAGUE';
    }
  }

  Future<void> init() async {
    final saved = await _drafts.readSelection(scope);
    _selected = _sanitizeSelection(saved);
    await loadToday();
  }

  List<VocabularyEntry> _sanitizeSelection(List<VocabularyEntry> entries) {
    final seen = <String>{};
    final result = <VocabularyEntry>[];
    for (final entry in entries) {
      if (result.length >= maxTargetWords) break;
      final word = entry.word.trim();
      if (!isSelectableWord(word)) continue;
      if (seen.add(normalizeWord(word))) {
        result.add(VocabularyEntry(word: word, meaning: entry.meaning.trim()));
      }
    }
    return result;
  }

  Future<void> loadToday() async {
    _loading = true;
    _loadError = null;
    _notify();
    try {
      _snapshot = await _api.fetchToday();
      _loaded = true;
      _syncError = null;
    } on ApiException catch (error) {
      _loadError = error.message;
    } catch (_) {
      _loadError = '加载今日词汇失败，请重试。';
    } finally {
      _loading = false;
      _notify();
    }
  }

  Future<void> syncToday() async {
    if (_syncing || !connected) return;
    _syncing = true;
    _syncError = null;
    _notify();
    try {
      _snapshot = await _api.syncToday();
      _loaded = true;
      _loadError = null;
    } on ApiException catch (error) {
      // 同步失败保留旧快照并提示。
      _syncError = error.message;
    } catch (_) {
      _syncError = '同步失败，请稍后重试。';
    } finally {
      _syncing = false;
      _notify();
    }
  }

  Future<void> reloadSelection() async {
    final saved = await _drafts.readSelection(scope);
    _selected = _sanitizeSelection(saved);
    _notify();
  }

  bool addManual(String raw) {
    final words = splitManualWords(raw);
    if (words.isEmpty) {
      _wordError = '请输入英文单词。';
      _notify();
      return false;
    }
    return addWords(words);
  }

  /// 校验并加入目标词；任一非法或超出上限时不改动原有选词。
  bool addWords(Iterable<String> values) {
    final existing = selectedKeys;
    final planned = <String>{};
    final additions = <VocabularyEntry>[];
    for (final raw in values) {
      final word = raw.trim();
      if (word.isEmpty) continue;
      if (!isSelectableWord(word)) {
        _wordError = '「$word」须为单个英文词。';
        _notify();
        return false;
      }
      final key = normalizeWord(word);
      if (!existing.contains(key) && planned.add(key)) {
        additions.add(VocabularyEntry(word: word));
      }
    }
    if (additions.isEmpty) {
      _wordError = null;
      _notify();
      return true;
    }
    final available = maxTargetWords - _selected.length;
    if (additions.length > available) {
      _wordError = '最多选择 $maxTargetWords 个目标词。';
      _notify();
      return false;
    }
    _selected = [..._selected, ...additions];
    _wordError = null;
    _persistSelection();
    _notify();
    return true;
  }

  void toggleWord(String word) {
    _wordError = null;
    final key = normalizeWord(word);
    if (selectedKeys.contains(key)) {
      _selected = _selected
          .where((entry) => normalizeWord(entry.word) != key)
          .toList(growable: false);
      _persistSelection();
      _notify();
    } else {
      addWords([word]);
    }
  }

  void clearSelection() {
    if (_selected.isEmpty) return;
    _selected = const [];
    _wordError = null;
    _persistSelection();
    _notify();
  }

  void setFilter(String value) {
    if (_filter == value) return;
    _filter = value;
    _notify();
  }

  void _persistSelection() {
    unawaited(_drafts.writeSelection(scope, List<VocabularyEntry>.of(_selected)));
  }

  void _notify() {
    if (!_disposed) notifyListeners();
  }

  @override
  void dispose() {
    _disposed = true;
    super.dispose();
  }
}
