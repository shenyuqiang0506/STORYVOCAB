import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:crypto/crypto.dart';
import 'package:flutter/foundation.dart';
import 'package:path_provider/path_provider.dart';

import '../../core/network/api_exception.dart';
import '../../core/network/base_url.dart';
import '../learning/learning_models.dart';
import '../story/story.dart';

typedef ProgressWriter = Future<void> Function(String id, int position);
typedef PositionReader = Future<int> Function(String id);

/// A separate app-private directory for each verified session. Never store
/// cookies, raw session tags, answer keys or unfiltered server responses.
class OfflineLibrary extends ChangeNotifier {
  OfflineLibrary({
    required this.readPosition,
    required this.writePosition,
    this.root = getApplicationSupportDirectory,
  });
  final Future<Directory> Function() root;
  final PositionReader readPosition;
  final ProgressWriter writePosition;
  final _entries = <String, Map<String, dynamic>>{};
  Directory? _directory;
  int _generation = 0;
  Future<void> _writes = Future.value();
  Future<void>? _sync;
  bool _online = false;
  bool get available => _directory != null;
  bool get online => _online;
  bool get syncing => _sync != null;
  bool contains(String id) => _entries.containsKey(id);
  bool isPending(String id) => _entries[id]?['pending'] == true;
  int get pending => _entries.values.where((e) => e['pending'] == true).length;
  List<StorySummary> get list =>
      [
        for (final e in _entries.values)
          StorySummary.fromJson({...e, 'title': e['story']['title']}),
      ]..sort(
        (a, b) =>
            _entries[b.id]!['saved_at'].compareTo(_entries[a.id]!['saved_at'])
                as int,
      );
  Story open(String id) => Story.fromJson(_entries[id]!);
  String _digest(String input) => sha256.convert(utf8.encode(input)).toString();

  Future<Directory> _folder(String tag) async => Directory(
    '${(await root()).path}/reading/${_digest('$serviceOrigin|$tag')}',
  );

  Future<void> bind(String? tag, {required bool online}) async {
    final generation = ++_generation;
    _directory = null;
    _online = false;
    _sync = null;
    _entries.clear();
    if (tag == null || tag.isEmpty) return;
    try {
      final dir = await _folder(tag);
      await _writes;
      if (generation != _generation) return;
      await dir.create(recursive: true);
      final entries = <String, Map<String, dynamic>>{};
      await for (final file in dir.list(followLinks: false)) {
        if (file is! File || !file.path.endsWith('.json')) continue;
        try {
          final data =
              jsonDecode(await file.readAsString()) as Map<String, dynamic>;
          final story = Story.fromJson(data);
          if (data['saved_at'] is int &&
              data['reading_position'] is int &&
              data['reading_progress'] is int &&
              data['pending'] is bool &&
              file.path == '${dir.path}/${_digest(story.summary.id)}.json') {
            entries[story.summary.id] = data;
          }
        } catch (_) {
          /* Skip a damaged record without locking the other books. */
        }
      }
      if (generation != _generation) return;
      _directory = dir;
      _entries.addAll(entries);
      _online = online;
      notifyListeners();
      if (online && pending > 0) unawaited(sync());
    } catch (_) {
      // Storage failure must not prevent an online sign-in.
    }
  }

  /// 仅在服务端确认同一邮箱换发会话后迁移，包括尚未同步的阅读位置。
  Future<void> rotateSession(String tag) async {
    final old = _directory;
    final generation = ++_generation;
    _directory = null;
    _sync = null;
    _online = false;
    await _writes;
    if (generation != _generation) return;
    if (old != null) {
      try {
        final next = await _folder(tag);
        if (generation != _generation) return;
        if (old.path != next.path && !await next.exists()) {
          await old.rename(next.path);
        }
      } on FileSystemException {
        // 更换会话后仍可在线阅读。
      }
    }
    if (generation == _generation) await bind(tag, online: true);
  }

  Future<void> clear({String? storedTag, bool reportFailure = false}) async {
    var old = _directory;
    ++_generation;
    _entries.clear();
    _directory = null;
    _sync = null;
    _online = false;
    notifyListeners();
    await _writes;
    try {
      // A cold-start 401 can arrive before the cache was opened.
      if (old == null && storedTag != null && storedTag.isNotEmpty) {
        old = await _folder(storedTag);
      }
      if (old != null && await old.exists()) await old.delete(recursive: true);
    } catch (_) {
      if (reportFailure) rethrow;
      // The session key is discarded even if storage is unavailable.
    }
  }

  Future<void> _change(
    String id,
    Map<String, dynamic>? Function(Map<String, dynamic>?) edit,
  ) {
    final dir = _directory, generation = _generation;
    if (dir == null) return Future.error(StateError('离线存储不可用'));
    final task = _writes.then((_) async {
      if (generation != _generation) return;
      final entry = edit(_entries[id]);
      final path = '${dir.path}/${_digest(id)}.json';
      if (entry == null) {
        final file = File(path);
        if (await file.exists()) await file.delete();
      } else {
        final temp = File('$path.tmp');
        await temp.writeAsString(jsonEncode(entry), flush: true);
        await temp.rename(path);
      }
      if (generation != _generation) return;
      if (entry == null) {
        _entries.remove(id);
      } else {
        _entries[id] = entry;
      }
      notifyListeners();
    });
    _writes = task.catchError((Object _) {});
    return task;
  }

  /// 在请求发出前捕获当前账号。延迟回执不能清掉新会话的同名副本。
  Future<void> Function() removalFor(String id) {
    final binding = _generation;
    return () async {
      if (binding == _generation && available) await remove(id);
    };
  }

  Future<void> remove(String id) => _change(id, (_) => null);

  Future<void> save(Story story, List<List<Line>> lines, {int? position}) {
    final summary = story.summary;
    final detail = story.reading;
    return _change(
      summary.id,
      (previous) => {
        'id': summary.id,
        'source': summary.source,
        'created_at': summary.createdAt?.toIso8601String(),
        'saved_at': DateTime.now().millisecondsSinceEpoch,
        'reading_position':
            previous?['reading_position'] ?? position ?? detail.position,
        'reading_progress':
            previous?['reading_progress'] ??
            (position ?? 0).clamp(detail.progress, 10000),
        'pending': previous?['pending'] == true,
        'story': {
          'title': summary.title,
          if (detail.attribution.isNotEmpty) 'attribution': detail.attribution,
          'guide': detail.guide,
          'paragraphs': [
            for (final (i, paragraph) in story.paragraphs.indexed)
              {
                'en': paragraph.segments.map((s) => s.text).join(),
                'zh': paragraph.translation,
                'sentences': [
                  for (final line in lines[i]) {'en': line.en, 'zh': line.zh},
                ],
              },
          ],
          'extra_zh': story.extraZh,
          'vocabulary': [
            for (final w in story.vocabulary)
              {'word': w.word, 'meaning': w.meaning, 'forms': w.forms},
          ],
          'analyses': [
            for (final e in detail.analyses.entries)
              {
                'id': e.key,
                'core': e.value.core,
                'structure': e.value.structure,
                'phrases': e.value.phrases,
                'tip': e.value.tip,
              },
          ],
        },
      },
    );
  }

  Future<void> record(String id, int position) async {
    if (!contains(id)) return;
    final generation = _generation;
    await _change(id, (entry) {
      if (entry == null) return null;
      return {
        ...entry,
        'reading_position': position,
        'reading_progress': position.clamp(
          entry['reading_progress'] as int,
          10000,
        ),
        'pending': entry['source'] != 'ai',
      };
    });
    if (_online && generation == _generation && pending > 0) unawaited(sync());
  }

  /// Verify the last acknowledged position before resending a lost response.
  /// A newer local scroll during a request must never be cleared by that request.
  Future<void> sync() {
    if (!_online || !available) return Future.value();
    if (_sync != null) return _sync!;
    final generation = _generation;
    final task = _drain(generation).whenComplete(() {
      if (generation == _generation) {
        _sync = null;
        notifyListeners();
      }
    });
    _sync = task;
    notifyListeners();
    return task;
  }

  Future<void> _drain(int generation) async {
    while (generation == _generation) {
      final dirty = _entries.entries
          .where((e) => e.value['pending'] == true)
          .firstOrNull;
      if (dirty == null) return;
      final id = dirty.key, position = dirty.value['reading_position'] as int;
      try {
        final remote = await readPosition(id);
        if (generation != _generation) return;
        if (_entries[id] != dirty.value) continue;
        if (remote != position) await writePosition(id, position);
        if (generation != _generation) return;
        await _change(
          id,
          (current) => current == dirty.value
              ? {...dirty.value, 'pending': false}
              : current,
        );
      } on ApiException catch (e) {
        if (e.status != 404 || generation != _generation) return;
        try {
          await remove(id);
        } catch (_) {
          return;
        }
      } catch (_) {
        return;
      }
    }
  }
}
