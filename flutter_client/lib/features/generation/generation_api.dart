import '../../core/models/generation_request.dart';
import '../../core/network/api_client.dart';
import '../../core/network/api_exception.dart';

sealed class GenerationUpdate {
  const GenerationUpdate();

  static GenerationUpdate parse(String id, Map<String, dynamic> data) {
    if (data['job_id'] != null && data['job_id'] != id) {
      throw ApiException('生成任务编号不匹配。');
    }
    final storyId = data['id'];
    if (storyId is String &&
        storyId.isNotEmpty &&
        (data['status'] == 'succeeded' || data['story'] is Map)) {
      return Generated(storyId);
    }
    if (data['job_id'] == id) {
      switch (data['status']) {
        case 'running':
          final elapsed = data['elapsed'];
          if (elapsed is int && elapsed >= 0 && data['stage'] is String) {
            return Generating(data['stage'] as String, elapsed);
          }
        case 'failed':
        case 'cancelled':
          final cancelled = data['status'] == 'cancelled';
          return GenerationStopped(
            data['message']?.toString() ??
                (cancelled ? '已取消生成' : '生成失败，请稍后再试。'),
            cancelled: cancelled,
          );
      }
    }
    throw ApiException('无法确认生成进度。');
  }
}

class Generating extends GenerationUpdate {
  const Generating(this.stage, this.elapsed);
  final String stage;
  final int elapsed;

  String get label => switch (stage) {
    'preparing' => '准备中',
    'supplementing' => '补充目标词',
    'rewriting' => '改写中',
    'saving' => '保存中',
    _ => '生成中',
  };
}

class Generated extends GenerationUpdate {
  const Generated(this.storyId);
  final String storyId;
}

class GenerationStopped extends GenerationUpdate {
  const GenerationStopped(this.message, {this.cancelled = false});
  final String message;
  final bool cancelled;
}

abstract interface class GenerationApi {
  Future<GenerationUpdate> start(GenerationRequest request);
  Future<GenerationUpdate> lookup(String id);
  Future<bool> cancel(String id);
}

class HttpGenerationApi implements GenerationApi {
  HttpGenerationApi(this._client);
  final ApiClient _client;

  @override
  Future<GenerationUpdate> start(GenerationRequest request) async =>
      GenerationUpdate.parse(
        request.id,
        await _client.post('/generate', body: request.toJson()),
      );

  @override
  Future<GenerationUpdate> lookup(String id) async =>
      GenerationUpdate.parse(id, await _client.get('/generate/$id'));

  @override
  Future<bool> cancel(String id) async =>
      (await _client.post('/generate/$id/cancel'))['cancelled'] == true;
}
