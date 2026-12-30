import 'dart:async';

import 'package:flutter/foundation.dart';

import '../../core/network/api_exception.dart';
import 'exam_api.dart';
import 'exam_models.dart';

/// The server owns the deadline and the grade. Only one write may use a
/// draft version. Keep edits made during a request for the following write.
class AttemptController extends ChangeNotifier {
  AttemptController(this.api, this.sheet, this.attempt)
    : answers = Map.of(attempt.responses),
      section = attempt.section {
    sheet.validate(attempt);
    _clock.start();
    if (attempt.deadline != null && !finished) {
      _ticker = Timer.periodic(const Duration(seconds: 1), (_) {
        if (expired && !busy && error == null) {
          sync(check: true);
        } else {
          _changed();
        }
      });
    }
  }
  final ExamApi api;
  final Sheet sheet;
  Attempt attempt;
  final Map<String, String> answers;
  int section;
  final _clock = Stopwatch();
  Timer? _ticker, _debounce;
  Future<void>? _pending;
  ({Map<String, String> answers, int section})? _unconfirmed;
  bool _check = false, _disposed = false;
  bool submitting = false, conflict = false;
  Object? error;

  bool get busy => _pending != null;
  bool get finished => attempt.finished;
  bool get dirty =>
      !finished &&
      (section != attempt.section || !mapEquals(answers, attempt.responses));
  bool get locked => finished || expired || conflict || submitting;
  bool get safeToLeave => finished || (!busy && !dirty && _unconfirmed == null);
  int? get remaining {
    final deadline = attempt.deadline;
    if (deadline == null || finished) return null;
    final ms =
        deadline.difference(attempt.serverTime).inMilliseconds -
        _clock.elapsedMilliseconds;
    return ms <= 0 ? 0 : (ms / 1000).ceil();
  }

  bool get expired => remaining == 0;
  void _changed() {
    if (!_disposed) notifyListeners();
  }

  void select(int index) {
    if (locked || section == index) return;
    section = index;
    _edited();
  }

  void answer(Question q, String value) {
    if (locked) return;
    final s = sheet.sections[section];
    final number = q.number.toString();
    if (!s.written && value.isNotEmpty) {
      if (!s.options(q).containsKey(value) || s.order.contains(value)) return;
      if (answers[number] == value) {
        value = '';
      } else if (s.unique) {
        // Move an occupied letter or swap both answers atomically.
        for (final item in s.questions) {
          final other = item.number.toString();
          if (answers[other] != value) continue;
          final old = answers[number];
          if (old == null) {
            answers.remove(other);
          } else {
            answers[other] = old;
          }
          break;
        }
      }
    }
    if (value.isEmpty) {
      answers.remove(number);
    } else {
      answers[number] = value;
    }
    _edited();
  }

  void _edited() {
    _debounce?.cancel();
    if (error == null) {
      _debounce = Timer(const Duration(milliseconds: 400), sync);
    }
    _changed();
  }

  Future<void> sync({bool check = false, bool submit = false}) {
    if (_disposed || finished || conflict || (submit && locked)) {
      return Future.value();
    }
    _debounce?.cancel();
    _check |= check || error != null || expired;
    error = null;
    submitting |= submit;
    if (_pending != null) {
      _changed();
      return _pending!;
    }
    final future = _drain().whenComplete(() {
      _pending = null;
      submitting = false;
      _changed();
    });
    _pending = future;
    _changed();
    return future;
  }

  Future<void> _drain() async {
    try {
      while (!_disposed &&
          !finished &&
          (_check || dirty || submitting || expired)) {
        final checking = _check || expired;
        _check = false;
        if (!checking) {
          _unconfirmed = (answers: Map.of(answers), section: section);
        }
        final next = await api.update(
          sheet,
          attempt,
          answers: checking ? null : _unconfirmed!.answers,
          section: checking ? null : section,
          submit: !checking && submitting,
        );
        if (_disposed) return;
        if (!next.finished) {
          final sent = _unconfirmed;
          // A lost acknowledgement may have advanced exactly one version.
          // Never replay over a divergent draft, even when the local input is newer.
          if (next.version != attempt.version &&
              (next.version != attempt.version + 1 ||
                  sent == null ||
                  next.section != sent.section ||
                  !mapEquals(next.responses, sent.answers))) {
            throw ApiException('另一台设备已更新作答。请重新打开试卷。', code: 'draft_changed');
          }
        }
        _unconfirmed = null;
        attempt = next;
        _clock.reset();
        if (finished) {
          _ticker?.cancel();
          _debounce?.cancel();
          section = attempt.section;
          answers
            ..clear()
            ..addAll(attempt.responses);
        } else if (expired) {
          throw ApiException('正在等待服务器结算，请重新核对。');
        }
        _changed();
      }
    } catch (e) {
      _debounce?.cancel();
      error = e;
      conflict =
          e is ApiException &&
          (e.code == 'draft_changed' ||
              e.code == 'paper_active' ||
              e.status == 404);
    }
  }

  @override
  void dispose() {
    _disposed = true;
    _ticker?.cancel();
    _debounce?.cancel();
    _clock.stop();
    super.dispose();
  }
}
