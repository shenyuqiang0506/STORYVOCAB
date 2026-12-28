import 'package:flutter_test/flutter_test.dart';
import 'package:storyvocab_flutter/features/study/data/study_models.dart';

void main() {
  test('解析今日词快照与反馈标签', () {
    final snapshot = StudySnapshot.fromJson({
      'study_date': '2026-12-28',
      'items': [
        {
          'voc_id': 'v1',
          'spelling': 'art',
          'order': 2,
          'first_response': 'FORGET',
          'is_new': false,
          'is_finished': true,
        },
        {
          'voc_id': 'v2',
          'spelling': 'recall',
          'order': 1,
          'first_response': 'WELL_FAMILIAR',
          'is_new': true,
          'is_finished': false,
        },
      ],
      'recent_words': ['art', 'quiet'],
      'synced_at': '2026-12-28T02:00:00.000Z',
      'possibly_incomplete': true,
      'status': 'ready',
    });

    expect(snapshot.items, hasLength(2));
    expect(snapshot.items.first.spelling, 'art');
    expect(snapshot.items.first.order, 2);
    expect(snapshot.items.first.feedbackLabel, '忘记');
    expect(snapshot.items.last.firstResponse, 'WELL_FAMILIAR');
    expect(snapshot.items.last.feedbackLabel, '熟知');
    expect(snapshot.items.last.isNew, isTrue);
    expect(snapshot.recentWords, ['art', 'quiet']);
    expect(snapshot.syncedAt, isNotNull);
    expect(snapshot.possiblyIncomplete, isTrue);
    expect(snapshot.status, 'ready');
    expect(snapshot.disconnected, isFalse);
  });

  test('未连接墨墨与缺省字段的安全解析', () {
    final snapshot = StudySnapshot.fromJson({
      'study_date': '2026-12-28',
      'items': <Object>[],
      'status': 'disconnected',
    });

    expect(snapshot.disconnected, isTrue);
    expect(snapshot.items, isEmpty);
    expect(snapshot.recentWords, isEmpty);
    expect(snapshot.syncedAt, isNull);
    expect(snapshot.error, isNull);
  });

  test('容错解析非数组字段', () {
    final snapshot = StudySnapshot.fromJson({
      'items': 'bad',
      'recent_words': {'a': 1},
      'status': null,
    });
    expect(snapshot.items, isEmpty);
    expect(snapshot.recentWords, isEmpty);
    expect(snapshot.status, 'idle');
  });
}
