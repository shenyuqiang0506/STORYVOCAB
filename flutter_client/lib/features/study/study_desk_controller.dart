// ignore_for_file: prefer_initializing_formals
import 'dart:async';

import 'package:flutter/foundation.dart';

import '../../core/models/vocabulary.dart';
import '../../core/network/api_exception.dart';
import '../../core/storage/study_draft_store.dart';
import '../../core/utils/word_utils.dart';
import 'data/study_api.dart';
import 'data/study_models.dart';

enum ReviewBatch {
  forgotten('全选忘记词'),
  first15('前 15 个待复习词'),
  first30('前 30 个待复习词');

  const ReviewBatch(this.label);
  final String label;
}

/// 学习台状态：今日词快照、筛选、选词与本地草稿。
class StudyDeskController extends ChangeNotifier {
  StudyDeskController({
    required StudyApi api,
    required StudyDraftStore drafts,
    required this.scope,
    required bool connected,
  }) : _connected = connected,
       _api = api,
       _drafts = drafts;

  final StudyApi _api;
  final StudyDraftStore _drafts;
  final String scope;

  /// 是否已连接墨墨（邮箱账号默认未连接，只能手动选词）。
  bool _connected;
  bool get connected => _connected;

  void updateConnection(bool value, {bool changed = false}) {
    if (_connected == value && !changed) return;
    _connected = value;
    _resetSnapshot();
    _loaded = changed && value;
    _filter = 'focus';
    _skipRecent = false;
    // /study/today 可能仍是更换前的快照，新连接需主动同步。
    unawaited(changed && value ? syncToday() : loadToday());
  }

  /// 北京时间换日时丢弃旧请求和快照，保留本机已选词。
  Future<void> startNewDay() {
    _resetSnapshot();
    return loadToday();
  }

  void _resetSnapshot() {
    _connectionRevision++;
    _loading = false;
    _syncing = false;
    _loaded = false;
    _loadError = null;
    _snapshot = null;
    _syncError = null;
  }

  int _connectionRevision = 0;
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
  bool _skipRecent = false;
  bool get skipRecent => _skipRecent;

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

  Set<String> get recentKeys =>
      (_snapshot?.recentWords ?? const <String>[]).map(normalizeWord).toSet();

  List<StudyItem> get visibleItems {
    final items = List<StudyItem>.of(_snapshot?.items ?? const <StudyItem>[]);
    items.sort((a, b) {
      final rank = _reviewRank(a.firstResponse) - _reviewRank(b.firstResponse);
      if (rank != 0) return rank;
      return a.order - b.order;
    });
    return items.where(_matchesFilter).toList(growable: false);
  }

  void setSkipRecent(bool value) {
    _skipRecent = value;
    _notify();
  }

  /// 与网页保持一致。先在当前筛选中去重、截取前 N 个，再排除已选词。
  List<String> batchAdditions(ReviewBatch batch) {
    final limit = switch (batch) {
      ReviewBatch.first15 => 15,
      ReviewBatch.first30 => 30,
      ReviewBatch.forgotten => null,
    };
    final excluded = skipRecent ? recentKeys : const <String>{};
    final candidates = <String, String>{};
    for (final item in visibleItems) {
      final word = item.spelling.trim();
      if (item.firstResponse != 'FORGET' &&
          (batch == ReviewBatch.forgotten || item.firstResponse != 'VAGUE')) {
        continue;
      }
      final key = item.normalizedWord;
      if (!isSelectableWord(word) || excluded.contains(key)) continue;
      candidates.putIfAbsent(key, () => word);
      if (candidates.length == limit) break;
    }
    final selected = selectedKeys;
    return [
      for (final entry in candidates.entries)
        if (!selected.contains(entry.key)) entry.value,
    ];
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
        return item.firstResponse == 'FORGET' || item.firstResponse == 'VAGUE';
    }
  }

  bool _selectionReady = false;
  bool get selectionReady => _selectionReady;
  Future<void> init() async {
    await reloadSelection();
    if (_disposed) return;
    _selectionReady = true;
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
    if (_disposed || _loading || _syncing) return;
    final revision = _connectionRevision;
    _loading = true;
    _loadError = null;
    _notify();
    try {
      final snapshot = await _api.fetchToday();
      if (revision != _connectionRevision) return;
      _snapshot = snapshot;
      _loaded = true;
      _syncError = null;
    } on ApiException catch (error) {
      if (revision != _connectionRevision) return;
      _loadError = error.message;
    } catch (_) {
      if (revision != _connectionRevision) return;
      _loadError = '加载今日词汇失败，请重试。';
    } finally {
      if (revision == _connectionRevision) {
        _loading = false;
        _notify();
      }
    }
  }

  Future<void> syncToday() async {
    if (_disposed || _loading || _syncing || !connected) return;
    final revision = _connectionRevision;
    _syncing = true;
    _syncError = null;
    _notify();
    try {
      final snapshot = await _api.syncToday();
      if (revision != _connectionRevision) return;
      _snapshot = snapshot;
      _loaded = true;
      _loadError = null;
    } on ApiException catch (error) {
      if (revision != _connectionRevision) return;
      // 同步失败保留旧快照并提示。
      _syncError = error.message;
    } catch (_) {
      if (revision != _connectionRevision) return;
      _syncError = '同步失败，请稍后重试。';
    } finally {
      if (revision == _connectionRevision) {
        _syncing = false;
        _notify();
      }
    }
  }

  Future<void> reloadSelection() async {
    final before = _selected;
    final saved = await _drafts.readSelection(scope);
    if (_disposed || !identical(before, _selected)) return;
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
  bool addWords(Iterable<String> values) =>
      addEntries(values.map((word) => VocabularyEntry(word: word)));

  bool addEntries(Iterable<VocabularyEntry> values) {
    final existing = selectedKeys;
    final planned = <String>{};
    final additions = <VocabularyEntry>[];
    for (final entry in values) {
      final word = entry.word.trim();
      if (word.isEmpty) continue;
      if (!isSelectableWord(word)) {
        _wordError = '「$word」须为单个英文词。';
        _notify();
        return false;
      }
      final key = normalizeWord(word);
      if (!existing.contains(key) && planned.add(key)) {
        additions.add(
          VocabularyEntry(word: word, meaning: entry.meaning.trim()),
        );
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
    unawaited(
      _drafts.writeSelection(scope, List<VocabularyEntry>.of(_selected)),
    );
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
