import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:storyvocab_flutter/core/models/practice_draft.dart';
import 'package:storyvocab_flutter/core/network/api_exception.dart';
import 'package:storyvocab_flutter/core/storage/study_draft_store.dart';
import 'package:storyvocab_flutter/features/story/story_api.dart';

import 'fakes.dart';
import 'generation_flow.dart';
import 'learning_flow.dart';

class RoundFixture {
  final records = <Map<String, dynamic>>[];
  final drafts = MemoryStudyDraftStore();
  final calls = <String>[];
  final submissions = <Map>[];
  Object? deleteBody;
  bool failDelete = false, deleted = false, failList = false;
  late final api = HttpStoryApi(FixtureClient(handle));

  Widget app() => buildApp(
    controller: buildController(api: FakeAuthApi()..loggedIn = true),
    storyApi: api,
    drafts: drafts,
  );

  Future<Map<String, dynamic>> handle(String path, Object? body) async {
    calls.add(path);
    const base = '/generations/entry';
    const summary = {
      'id': 'entry',
      'source': 'import',
      'title': 'At First Light',
    };
    switch (path) {
      case '/generations?page=1':
        return {
          'items': [if (!deleted) summary],
          'has_more': false,
        };
      case base:
        return {
          ...summary,
          'story': {
            'title': summary['title'],
            'paragraphs': [
              {'en': 'We recalled the art. Art matters.'},
            ],
            'vocabulary': [
              {'word': 'art', 'meaning': '艺术'},
              {
                'word': 'recall',
                'meaning': '想起',
                'forms': ['recalled'],
              },
            ],
          },
        };
      case '$base/practice':
        if (body == null) {
          if (failList) throw ApiException('成绩暂时不可用');
          return {'items': records};
        }
        final request = body as Map;
        submissions.add(request);
        final answers = request['answers'] as Map;
        final record = {
          'attempt_id': request['attempt_id'],
          'checked_at': '2026-12-20T10:0${records.length}:00Z',
          'total_count': 2,
          'correct_count':
              (answers['1'] == 'art' ? 1 : 0) +
              (answers['2'] == 'recall' ? 1 : 0),
          'answer_items': [
            for (final (i, word) in ['art', 'recall'].indexed)
              {
                'group_id': i + 1,
                'answer': answers['${i + 1}'] ?? '',
                'correct': answers['${i + 1}'] == word,
              },
          ],
        };
        records.add(record);
        return record;
      case '$base/delete':
        deleteBody = body;
        if (failDelete) throw ApiException('断线', isNetwork: true);
        deleted = true;
        return {'ok': true};
      default:
        if (records.isNotEmpty &&
            path == '$base/practice/${records.first['attempt_id']}/mistakes') {
          return {
            'words': ['recall'],
          };
        }
        throw StateError('未配置的回执 $path');
    }
  }
}

Future<void> runRoundHistory(WidgetTester t) async {
  final fixture = RoundFixture();
  await t.pumpWidget(fixture.app());
  await t.pumpAndSettle();
  Future<void> tap(String text) => hit(t, find.text(text));
  Future<void> type(int id, String answer) async {
    final field = find.byKey(ValueKey('answer-$id'));
    await t.ensureVisible(field);
    await t.enterText(field, answer);
    FocusManager.instance.primaryFocus?.unfocus();
    await t.pumpAndSettle();
  }

  await tap('At First Light');
  await tap('开始挖空练习');
  await type(1, 'art');
  await type(2, 'wrong');
  await tap('提交答案  2 / 2');
  expect(
    fixture.submissions.single.keys,
    unorderedEquals(['answers', 'attempt_id']),
  );
  expect(find.text('50%'), findsOneWidget);
  await tap('仅重做错题');
  expect(find.byType(TextField), findsOneWidget);
  expect(find.byKey(const ValueKey('answer-1')), findsNothing);
  await type(2, 'rec');
  await t.pageBack();
  await t.pumpAndSettle();
  await tap('继续挖空练习');
  expect(t.widget<TextField>(find.byType(TextField)).controller!.text, 'rec');
  await type(2, 'recall');
  await tap('提交答案  1 / 1');
  expect(
    fixture.submissions.last.keys,
    unorderedEquals(['answers', 'attempt_id']),
  );
  expect(fixture.submissions.last['answers'], {'1': 'art', '2': 'recall'});
  expect(find.text('100%'), findsOneWidget);
  expect(find.text('仅重做错题'), findsNothing);
  expect(
    fixture.records.last['attempt_id'],
    isNot(fixture.records.first['attempt_id']),
  );
  await tap('返回阅读');
  await tap('练习记录');
  expect(find.text('比上轮多答对 1 题'), findsOneWidget);
  await tap('1 / 2  ·  50%');
  expect(find.text('你的答案  wrong'), findsOneWidget);
  await tap('错词带回选词');
  expect(find.byKey(const ValueKey('selected-word-recall')), findsOneWidget);
  expect(
    fixture.calls.lastWhere((p) => p.endsWith('/mistakes')),
    contains(fixture.records.first['attempt_id']),
  );
  await t.pumpWidget(const SizedBox.shrink());
}

Future<void> runStoryRemoval(WidgetTester t) async {
  final f = RoundFixture();
  final draft = PracticeDraft().edit(1, 'work');
  for (final id in [
    'entry',
    'reading:entry:1,2',
    'quiz:entry:new:all',
    'entry2',
  ]) {
    await f.drafts.savePractice(generationScope, id, draft);
  }
  await t.pumpWidget(f.app());
  await t.pumpAndSettle();
  await hit(t, find.byTooltip('练习历史'));
  Future<void> tap(String text) => hit(t, find.text(text));
  Future<void> more() => hit(t, find.byTooltip('更多操作 · At First Light'));
  await more();
  await tap('练习记录');
  expect(find.text('继续自选挖空'), findsOneWidget);
  expect(find.textContaining('原文第 1、2 词'), findsOneWidget);
  expect(find.textContaining('recalled'), findsNothing);
  await tap('继续自选挖空');
  expect(
    t
        .widget<TextField>(find.byKey(const ValueKey('answer-1')))
        .controller!
        .text,
    'work',
  );
  await t.pageBack();
  await t.pumpAndSettle();
  await t.pageBack();
  await t.pumpAndSettle();
  await more();
  await tap('删除短文');
  await tap('取消');
  expect(f.calls.where((path) => path.endsWith('/delete')), isEmpty);
  expect(find.text('At First Light'), findsOneWidget);
  await more();
  await tap('删除短文');
  await tap('永久删除');
  expect(f.deleteBody, isEmpty);
  expect(f.deleted, isTrue);
  expect(f.drafts.practiceKeys(generationScope), ['entry2']);
  expect(find.text('暂无练习记录'), findsOneWidget);
  await t.pageBack();
  await t.pumpAndSettle();
  expect(find.text('At First Light'), findsNothing);
  await t.pumpWidget(const SizedBox.shrink());
}
