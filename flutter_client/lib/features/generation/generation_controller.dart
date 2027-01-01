import 'dart:async';

import 'package:flutter/foundation.dart';

import '../../core/models/generation_request.dart';
import '../../core/network/api_exception.dart';
import '../../core/storage/study_draft_store.dart';
import '../story/story.dart';
import '../story/story_api.dart';
import 'generation_api.dart';

enum GenerationState {
  idle,
  running,
  offline,
  missing,
  failed,
  cancelled,
  ready,
}

/// 由学习台持有。切换路由不取消任务，恢复时只查询已有编号。
class GenerationController extends ChangeNotifier {
  GenerationController({
    required this.api,
    required this.stories,
    required this.drafts,
    required this.scope,
  });

  final GenerationApi api;
  final StoryApi stories;
  final StudyDraftStore drafts;
  final String scope;

  GenerationState state = GenerationState.idle;
  GenerationRequest? request;
  Generating? progress;
  Story? story;
  String? message;
  String? _storyId;
  Timer? _timer;
  bool _paused = false;
  bool _disposed = false;
  bool _busy = false;
  bool _cancelQueued = false;
  bool _cancelling = false;
  int _interruptions = 0;

  bool get pending => switch (state) {
    GenerationState.idle ||
    GenerationState.failed ||
    GenerationState.cancelled => false,
    _ => true,
  };

  bool get canCancel =>
      state == GenerationState.running &&
      progress != null &&
      progress!.stage != 'saving' &&
      _storyId == null &&
      !_cancelling &&
      !_cancelQueued;

  String get label {
    if (_cancelQueued || _cancelling) return '取消中';
    if (_storyId != null) return '正在打开短文';
    return progress?.label ?? '正在确认任务';
  }

  Future<void> restore() async {
    if (request != null) return;
    request = drafts.readGeneration(scope);
    if (request != null) await reconnect();
  }

  String? _suggestedStyle;
  String? get initialStyle => state == GenerationState.idle
      ? _suggestedStyle ?? request?.style
      : request?.style;

  void prepare(List<String> words, {String? suggestedStyle}) {
    if (pending) return;
    // 同一轮重试沿用用户实际提交的风格。换词或切换目标后再应用推荐。
    if (_suggestedStyle != suggestedStyle ||
        !listEquals(request?.words, words)) {
      _suggestedStyle = suggestedStyle;
      state = GenerationState.idle;
      message = null;
      progress = null;
    }
  }

  Future<void> submit(GenerationRequest input) async {
    if (_disposed || _busy || pending) return;
    if (request?.sameInput(input) != true) request = input;
    progress = null;
    _storyId = null;
    _interruptions = 0;
    state = GenerationState.running;
    message = null;
    _busy = true;
    notifyListeners();
    try {
      await drafts.saveGeneration(scope, request);
    } catch (_) {
      if (!_disposed) {
        _busy = false;
        state = GenerationState.failed;
        message = '无法保存任务，请检查本机存储后重试。';
        notifyListeners();
      }
      return;
    }
    _busy = false;
    if (!_disposed) await _run(start: true);
  }

  Future<void> reconnect() async {
    if (_disposed ||
        _busy ||
        request == null ||
        state == GenerationState.ready) {
      return;
    }
    state = GenerationState.running;
    _interruptions = 0;
    message = null;
    notifyListeners();
    await _run();
  }

  void pause() {
    _paused = true;
    _timer?.cancel();
  }

  void resume() {
    _paused = false;
    if (state == GenerationState.running || state == GenerationState.offline) {
      unawaited(reconnect());
    }
  }

  void cancel() {
    if (!canCancel) return;
    _cancelQueued = true;
    notifyListeners();
    if (!_busy) unawaited(_run());
  }

  Future<void> _run({bool start = false}) async {
    if (_disposed || _busy || state != GenerationState.running) return;
    _timer?.cancel();
    _busy = true;
    final job = request!;
    try {
      if (_cancelQueued) {
        _cancelQueued = false;
        _cancelling = true;
        // 取消请求的回执不代表最终状态，保存与取消竞争时以查询为准。
        _cancelling = await api.cancel(job.id);
        if (_disposed) return;
      }
      if (_storyId == null) {
        final update = start ? await api.start(job) : await api.lookup(job.id);
        if (_disposed) return;
        switch (update) {
          case Generating():
            progress = update;
            if (progress!.stage == 'saving') {
              _cancelQueued = false;
              _cancelling = false;
            }
          case Generated():
            _storyId = update.storyId;
            _cancelQueued = _cancelling = false;
            notifyListeners();
          case GenerationStopped():
            await _stop(update);
            return;
        }
      }
      if (_storyId != null) {
        final result = await stories.fetchStory(_storyId!);
        if (_disposed || request != job) return;
        story = result;
        state = GenerationState.ready;
      }
      _interruptions = 0;
      message = null;
    } catch (error) {
      if (_disposed || request != job) return;
      final failure = error is ApiException ? error : ApiException('无法确认生成进度。');
      message = failure.message;
      if (failure.code == 'job_not_found' || failure.status == 404) {
        state = GenerationState.missing;
      } else if (failure.isNetwork || (failure.status ?? 0) >= 500) {
        // 包括 POST 回执丢失。任何自动重试都只能是 GET。
        if (++_interruptions >= 3) state = GenerationState.offline;
        _cancelling = false;
      } else if (start &&
          _storyId == null &&
          failure.status != null &&
          !failure.isSessionError) {
        await _stop(GenerationStopped(failure.message));
      } else {
        state = GenerationState.offline;
      }
    } finally {
      _busy = false;
      if (!_disposed) {
        if (state != GenerationState.running) {
          _cancelQueued = _cancelling = false;
        }
        notifyListeners();
        if (!_paused && state == GenerationState.running) {
          final delay = _cancelQueued ? 0 : 1300 * (1 << _interruptions);
          _timer = Timer(Duration(milliseconds: delay), _run);
        }
      }
    }
  }

  Future<void> _stop(GenerationStopped result) async {
    state = result.cancelled
        ? GenerationState.cancelled
        : GenerationState.failed;
    message = result.message;
    await _clearDraft();
  }

  Future<void> _clearDraft() async {
    try {
      await drafts.saveGeneration(scope, null);
    } catch (_) {
      // 清理失败最多会在下次启动时恢复一次查询，不重复提交。
    }
  }

  void forgetStory(String id) {
    if (_disposed || _storyId != id) return;
    _timer?.cancel();
    _resetTask();
  }

  /// 用户已打开文章，或在任务丢失时主动返回选词。
  void finish() {
    if (state != GenerationState.ready && state != GenerationState.missing) {
      return;
    }
    _resetTask(keepRequest: state == GenerationState.missing);
  }

  void _resetTask({bool keepRequest = false}) {
    if (!keepRequest) request = null;
    state = GenerationState.idle;
    story = null;
    message = null;
    progress = null;
    _storyId = null;
    unawaited(_clearDraft());
    notifyListeners();
  }

  @override
  void dispose() {
    _disposed = true;
    _timer?.cancel();
    super.dispose();
  }
}
