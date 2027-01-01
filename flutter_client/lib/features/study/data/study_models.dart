import '../../../core/utils/word_utils.dart';

/// 今日词条目，对应 `/api/study/today` 的 `items`。
class StudyItem {
  const StudyItem({
    required this.vocId,
    required this.spelling,
    this.order = 0,
    this.firstResponse,
    this.isNew = false,
    this.isFinished = true,
  });

  final String vocId;
  final String spelling;
  final int order;

  /// FORGET / VAGUE / FAMILIAR / WELL_FAMILIAR / CANCEL_WELL_FAMILIAR
  final String? firstResponse;
  final bool isNew;
  final bool isFinished;

  String get normalizedWord => normalizeWord(spelling);

  String get feedbackLabel => responseLabel(firstResponse);

  static String responseLabel(String? response) {
    switch (response) {
      case 'FORGET':
        return '忘记';
      case 'VAGUE':
        return '模糊';
      case 'FAMILIAR':
        return '认识';
      case 'WELL_FAMILIAR':
        return '熟知';
      case 'CANCEL_WELL_FAMILIAR':
        return '取消熟知';
      default:
        return '';
    }
  }

  factory StudyItem.fromJson(Map<String, dynamic> json) {
    final rawOrder = json['order'];
    return StudyItem(
      vocId: json['voc_id']?.toString() ?? '',
      spelling: json['spelling']?.toString() ?? '',
      order: rawOrder is num ? rawOrder.toInt() : 0,
      firstResponse: json['first_response']?.toString(),
      isNew: json['is_new'] == true,
      isFinished: json['is_finished'] != false,
    );
  }
}

/// `/api/study/today` 与 `/api/study/sync` 返回的快照。
class StudySnapshot {
  const StudySnapshot({
    this.studyDate = '',
    this.items = const [],
    this.recentWords = const [],
    this.syncedAt,
    this.possiblyIncomplete = false,
    this.status = 'idle',
    this.error,
  });

  final String studyDate;
  final List<StudyItem> items;
  final List<String> recentWords;
  final DateTime? syncedAt;
  final bool possiblyIncomplete;

  /// disconnected / ready / idle / error
  final String status;
  final String? error;

  bool get disconnected => status == 'disconnected';

  factory StudySnapshot.fromJson(Map<String, dynamic> json) {
    final rawItems = json['items'];
    final rawRecent = json['recent_words'];
    final syncedAtRaw = json['synced_at']?.toString();
    return StudySnapshot(
      studyDate: json['study_date']?.toString() ?? '',
      items: rawItems is List
          ? rawItems
                .whereType<Map>()
                .map(
                  (item) => StudyItem.fromJson(Map<String, dynamic>.from(item)),
                )
                .toList(growable: false)
          : const [],
      recentWords: rawRecent is List
          ? rawRecent.map((word) => word.toString()).toList(growable: false)
          : const [],
      syncedAt: syncedAtRaw == null ? null : DateTime.tryParse(syncedAtRaw),
      possiblyIncomplete: json['possibly_incomplete'] == true,
      status: json['status']?.toString() ?? 'idle',
      error: json['error']?.toString(),
    );
  }
}
