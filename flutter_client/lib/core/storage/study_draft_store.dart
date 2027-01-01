import 'dart:convert';

import 'package:shared_preferences/shared_preferences.dart';

import '../models/generation_request.dart';
import '../models/practice_draft.dart';
import '../models/vocabulary.dart';

/// 导入表单草稿（标题、正文、目标词释义）。
class ImportDraft {
  const ImportDraft({
    this.title = '',
    this.english = '',
    this.chinese = '',
    this.vocabulary = const [],
  });

  final String title;
  final String english;
  final String chinese;
  final List<VocabularyEntry> vocabulary;

  bool get isEmpty =>
      title.trim().isEmpty && english.trim().isEmpty && chinese.trim().isEmpty;

  Map<String, dynamic> toJson() => {
    'title': title,
    'english': english,
    'chinese': chinese,
    'vocabulary': vocabulary.map((entry) => entry.toJson()).toList(),
  };

  factory ImportDraft.fromJson(Map<String, dynamic> json) {
    final rawVocabulary = json['vocabulary'];
    return ImportDraft(
      title: json['title']?.toString() ?? '',
      english: json['english']?.toString() ?? '',
      chinese: json['chinese']?.toString() ?? '',
      vocabulary: rawVocabulary is List
          ? rawVocabulary
                .whereType<Map>()
                .map(
                  (entry) => VocabularyEntry.fromJson(
                    Map<String, dynamic>.from(entry),
                  ),
                )
                .where((entry) => entry.word.trim().isNotEmpty)
                .toList(growable: false)
          : const [],
    );
  }
}

/// 选词与导入草稿的本地存储，按服务器地址 + 账号隔离。
abstract class StudyDraftStore {
  /// 仅在用户主动勾选时清除当前账号的选词、导入、生成任务与作答。
  Future<void> clearAccountDrafts(String scope);

  /// 云端历史清空时，仅移除关联的任务和作答，保留未提交的选词与导入。
  Future<void> clearHistoryDrafts(String scope);

  GenerationRequest? readGeneration(String scope);
  Future<void> saveGeneration(String scope, GenerationRequest? request);

  PracticeDraft? readPractice(String scope, String storyId);
  Iterable<String> practiceKeys(String scope);
  Future<void> clearStoryDrafts(String scope, String id);
  Future<void> savePractice(String scope, String storyId, PracticeDraft? draft);

  Future<List<VocabularyEntry>> readSelection(String scope);

  Future<void> writeSelection(String scope, List<VocabularyEntry> words);

  Future<ImportDraft?> readImportDraft(String scope);

  Future<void> writeImportDraft(String scope, ImportDraft draft);

  Future<void> clearImportDraft(String scope);
}

extension StoryDrafts on StudyDraftStore {
  Iterable<List<int>> savedBlanks(String scope, String id) sync* {
    final prefix = 'reading:$id:';
    for (final key in practiceKeys(scope)) {
      if (!key.startsWith(prefix)) continue;
      final positions = key
          .substring(prefix.length)
          .split(',')
          .map(int.tryParse)
          .toList();
      if (positions.isNotEmpty &&
          positions.every((n) => n != null && n > 0) &&
          readPractice(scope, key) != null) {
        yield positions.cast<int>();
      }
    }
  }
}

bool _belongsTo(String key, String id) =>
    key == id ||
    key.startsWith('translation:$id:') ||
    key.startsWith('reading:$id:') ||
    key.startsWith('quiz:$id:');

class SharedPreferencesStudyDraftStore implements StudyDraftStore {
  SharedPreferencesStudyDraftStore(this._prefs);

  final SharedPreferences _prefs;

  static const _prefix = 'storyvocab.v1';

  static String _hash(String value) {
    var hash = 0x811c9dc5;
    for (final byte in utf8.encode(value)) {
      hash ^= byte;
      hash = (hash * 0x01000193) & 0xffffffff;
    }
    return hash.toRadixString(16).padLeft(8, '0');
  }

  String _generationKey(String scope) => '$_prefix.generation.${_hash(scope)}';

  @override
  GenerationRequest? readGeneration(String scope) {
    final raw = _prefs.getString(_generationKey(scope));
    if (raw == null) return null;
    try {
      return GenerationRequest.fromJson(jsonDecode(raw) as Map);
    } catch (_) {
      return null;
    }
  }

  @override
  Future<void> saveGeneration(String scope, GenerationRequest? request) async {
    final key = _generationKey(scope);
    final saved = request == null
        ? await _prefs.remove(key)
        : await _prefs.setString(key, jsonEncode(request.toJson()));
    if (!saved) throw StateError('未能保存生成进度');
  }

  String _practiceKey(String scope, String id) =>
      '$_prefix.practice.${_hash(scope)}.$id';

  @override
  Iterable<String> practiceKeys(String scope) {
    final prefix = _practiceKey(scope, '');
    return _prefs
        .getKeys()
        .where((key) => key.startsWith(prefix))
        .map((key) => key.substring(prefix.length));
  }

  @override
  Future<void> clearStoryDrafts(String scope, String id) async {
    final keys = practiceKeys(scope).where((key) => _belongsTo(key, id));
    await Future.wait([for (final key in keys) savePractice(scope, key, null)]);
  }

  @override
  PracticeDraft? readPractice(String scope, String storyId) {
    final value = _prefs.getString(_practiceKey(scope, storyId));
    if (value == null) return null;
    try {
      return PracticeDraft.fromJson(jsonDecode(value) as Map);
    } catch (_) {
      return null;
    }
  }

  @override
  Future<void> savePractice(
    String scope,
    String storyId,
    PracticeDraft? draft,
  ) async {
    final key = _practiceKey(scope, storyId);
    final saved = draft == null
        ? await _prefs.remove(key)
        : await _prefs.setString(key, jsonEncode(draft.toStorage()));
    if (!saved) throw StateError('未能保存作答进度');
  }

  static String _selectionKey(String scope) =>
      '$_prefix.selection.${_hash(scope)}';

  static String _importDraftKey(String scope) =>
      '$_prefix.import_draft.${_hash(scope)}';

  @override
  Future<void> clearAccountDrafts(String scope) => _clear(scope, all: true);

  @override
  Future<void> clearHistoryDrafts(String scope) => _clear(scope, all: false);

  Future<void> _clear(String scope, {required bool all}) async {
    final practicePrefix = _practiceKey(scope, '');
    final keys = {
      if (all) _selectionKey(scope),
      if (all) _importDraftKey(scope),
      _generationKey(scope),
      ..._prefs.getKeys().where((key) => key.startsWith(practicePrefix)),
    };
    final removed = await Future.wait(keys.map(_prefs.remove));
    if (removed.contains(false)) throw StateError('未能清除全部草稿');
  }

  @override
  Future<List<VocabularyEntry>> readSelection(String scope) async {
    final raw = _prefs.getString(_selectionKey(scope));
    if (raw == null || raw.isEmpty) return const [];
    try {
      final decoded = jsonDecode(raw);
      if (decoded is! List) return const [];
      return decoded
          .whereType<Map>()
          .map(
            (entry) =>
                VocabularyEntry.fromJson(Map<String, dynamic>.from(entry)),
          )
          .where((entry) => entry.word.trim().isNotEmpty)
          .toList(growable: false);
    } catch (_) {
      return const [];
    }
  }

  @override
  Future<void> writeSelection(String scope, List<VocabularyEntry> words) async {
    final key = _selectionKey(scope);
    if (words.isEmpty) {
      await _prefs.remove(key);
      return;
    }
    await _prefs.setString(
      key,
      jsonEncode(words.map((entry) => entry.toJson()).toList()),
    );
  }

  @override
  Future<ImportDraft?> readImportDraft(String scope) async {
    final raw = _prefs.getString(_importDraftKey(scope));
    if (raw == null || raw.isEmpty) return null;
    try {
      final decoded = jsonDecode(raw);
      if (decoded is! Map) return null;
      final draft = ImportDraft.fromJson(Map<String, dynamic>.from(decoded));
      return draft.isEmpty ? null : draft;
    } catch (_) {
      return null;
    }
  }

  @override
  Future<void> writeImportDraft(String scope, ImportDraft draft) async {
    final key = _importDraftKey(scope);
    if (draft.isEmpty) {
      await _prefs.remove(key);
      return;
    }
    await _prefs.setString(key, jsonEncode(draft.toJson()));
  }

  @override
  Future<void> clearImportDraft(String scope) async {
    await _prefs.remove(_importDraftKey(scope));
  }
}

class MemoryStudyDraftStore implements StudyDraftStore {
  final _generation = <String, GenerationRequest>{};

  @override
  Future<void> clearAccountDrafts(String scope) async {
    selections.remove(scope);
    importDrafts.remove(scope);
    await clearHistoryDrafts(scope);
  }

  @override
  Future<void> clearHistoryDrafts(String scope) async {
    _generation.remove(scope);
    _practice.removeWhere((key, _) => key.$1 == scope);
  }

  @override
  GenerationRequest? readGeneration(String scope) => _generation[scope];

  @override
  Future<void> saveGeneration(String scope, GenerationRequest? request) async {
    if (request == null) {
      _generation.remove(scope);
    } else {
      _generation[scope] = request;
    }
  }

  @override
  Iterable<String> practiceKeys(String scope) =>
      _practice.keys.where((key) => key.$1 == scope).map((key) => key.$2);

  @override
  Future<void> clearStoryDrafts(String scope, String id) async {
    _practice.removeWhere(
      (key, _) => key.$1 == scope && _belongsTo(key.$2, id),
    );
  }

  final _practice = <(String, String), PracticeDraft>{};

  @override
  PracticeDraft? readPractice(String scope, String storyId) =>
      _practice[(scope, storyId)];

  @override
  Future<void> savePractice(
    String scope,
    String storyId,
    PracticeDraft? draft,
  ) async {
    if (draft == null) {
      _practice.remove((scope, storyId));
    } else {
      _practice[(scope, storyId)] = draft;
    }
  }

  MemoryStudyDraftStore({
    Map<String, List<VocabularyEntry>>? selections,
    Map<String, ImportDraft>? importDrafts,
  }) : selections = selections ?? {},
       importDrafts = importDrafts ?? {};

  final Map<String, List<VocabularyEntry>> selections;
  final Map<String, ImportDraft> importDrafts;

  @override
  Future<List<VocabularyEntry>> readSelection(String scope) async =>
      List<VocabularyEntry>.of(selections[scope] ?? const []);

  @override
  Future<void> writeSelection(String scope, List<VocabularyEntry> words) async {
    if (words.isEmpty) {
      selections.remove(scope);
    } else {
      selections[scope] = List<VocabularyEntry>.of(words);
    }
  }

  @override
  Future<ImportDraft?> readImportDraft(String scope) async =>
      importDrafts[scope];

  @override
  Future<void> writeImportDraft(String scope, ImportDraft draft) async {
    if (draft.isEmpty) {
      importDrafts.remove(scope);
    } else {
      importDrafts[scope] = draft;
    }
  }

  @override
  Future<void> clearImportDraft(String scope) async {
    importDrafts.remove(scope);
  }
}
