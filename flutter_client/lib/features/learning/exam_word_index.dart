import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';

import '../../core/utils/word_utils.dart';

const examLists = {'cet4': '四级', 'cet6': '六级', 'ky': '考研'};

class ExamWordIndex {
  ExamWordIndex._(this._words, this.license);
  final Map<String, List<String>> _words;
  final String license;
  static Future<ExamWordIndex>? _pending;
  static ExamWordIndex? _cached;
  static Future<ExamWordIndex> load() {
    final cached = _cached;
    if (cached != null) return SynchronousFuture(cached);
    return _pending ??= _read();
  }

  static Future<ExamWordIndex> _read() async {
    try {
      final json = jsonDecode(
        await rootBundle.loadString('assets/exam-words.json'),
      ) as Map;
      final index = <String, List<String>>{};
      for (final group in (json['groups'] as Map).entries) {
        final tags = (group.key as String).split(' ');
        for (final word in (group.value as String).split(' ')) {
          index[word] = tags;
        }
      }
      return _cached = ExamWordIndex._(index, json['license'] as String);
    } finally {
      _pending = null;
    }
  }

  final _pools = <String, List<String>>{};
  List<String> pool(String id) => _pools.putIfAbsent(id, () {
    final words = [
      for (final entry in _words.entries)
        if (entry.value.contains(id) && isSelectableWord(entry.key)) entry.key,
    ]..sort();
    return List.unmodifiable(words);
  });

  bool contains(String id, String word) =>
      _words[normalizeWord(word)]?.contains(id) ?? false;

  Set<String> tags(String word, String headword) => {
    ...?_words[normalizeWord(word)],
    ...?_words[normalizeWord(headword)],
  };

  static void registerLicense() {
    LicenseRegistry.addLicense(() async* {
      final index = await load();
      yield LicenseEntryWithLineBreaks(['ECDICT'], index.license);
    });
  }
}
