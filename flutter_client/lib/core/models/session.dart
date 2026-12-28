/// 服务端 `/api/auth/session` 返回的会话与站点信息。
class GenerationInfo {
  const GenerationInfo({
    required this.mode,
    this.deepThinkingModel,
    this.paused = false,
    this.sampleWords = const [],
  });

  final String mode;
  final String? deepThinkingModel;
  final bool paused;
  final List<String> sampleWords;

  bool get available => !paused && (mode == 'compatible' || mode == 'fixture');

  bool get supportsDeepThinking =>
      mode == 'compatible' &&
      deepThinkingModel != null &&
      deepThinkingModel!.isNotEmpty;

  factory GenerationInfo.fromJson(Map<String, dynamic>? json) {
    if (json == null) {
      return const GenerationInfo(mode: 'unavailable');
    }
    final rawWords = json['sample_words'];
    return GenerationInfo(
      mode: json['mode']?.toString() ?? 'unavailable',
      deepThinkingModel: json['deep_thinking_model']?.toString(),
      paused: json['paused'] == true,
      sampleWords: rawWords is List
          ? rawWords.map((item) => item.toString()).toList(growable: false)
          : const [],
    );
  }
}

class Session {
  const Session({
    this.mode,
    this.email,
    this.sessionTag,
    this.canKeepHistory = false,
    this.authMode = 'fixture',
    this.tokenPage = '',
    this.envToken = false,
    this.registrationMode = 'closed',
    this.announcement,
    this.generation = const GenerationInfo(mode: 'unavailable'),
    this.studyGoal,
  });

  final String? mode;
  final String? email;
  final String? sessionTag;
  final bool canKeepHistory;
  final String authMode;
  final String tokenPage;
  final bool envToken;

  /// open / invite / closed
  final String registrationMode;
  final String? announcement;
  final GenerationInfo generation;
  final Object? studyGoal;

  bool get isAuthenticated => email != null && email!.isNotEmpty;

  bool get registrationOpen => registrationMode == 'open';

  bool get registrationInvite => registrationMode == 'invite';

  bool get registrationClosed => registrationMode == 'closed';

  factory Session.fromJson(Map<String, dynamic> json) {
    final generationJson = json['generation'];
    return Session(
      mode: json['mode']?.toString(),
      email: json['email']?.toString(),
      sessionTag: json['session_tag']?.toString(),
      canKeepHistory: json['can_keep_history'] == true,
      authMode: json['auth_mode']?.toString() ?? 'fixture',
      tokenPage: json['token_page']?.toString() ?? '',
      envToken: json['env_token'] == true,
      registrationMode: json['registration_mode']?.toString() ?? 'closed',
      announcement: json['announcement']?.toString(),
      generation: GenerationInfo.fromJson(
        generationJson is Map
            ? Map<String, dynamic>.from(generationJson)
            : null,
      ),
      studyGoal: json['study_goal'],
    );
  }
}
