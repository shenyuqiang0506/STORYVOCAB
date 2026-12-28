/// 统一的接口异常：优先展示服务端 `message`，并保留 `code` 供调用方分流处理。
class ApiException implements Exception {
  ApiException(
    this.message, {
    this.code,
    this.status,
    this.details,
    this.isNetwork = false,
  });

  final String message;
  final String? code;
  final int? status;
  final Object? details;

  /// 连接失败、超时等未拿到服务端响应的情况。
  final bool isNetwork;

  bool get isSessionError =>
      code == 'session_required' || code == 'session_changed';

  @override
  String toString() => message;
}
