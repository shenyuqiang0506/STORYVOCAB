import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:storyvocab_flutter/features/learning/learning_api.dart';

import 'fakes.dart';
import 'learning_flow.dart' show hit;

const samplePaper = {
  '_id': 'sample',
  'year': 2026,
  'title': 'The Orchard',
  'exam': 'cet4',
  'revision': 3,
  'published_count': 2,
};
const reading = {
  'kind': 'reading',
  'title': 'Reading',
  'passage': 'A robin landed on the gate.',
  'questions': [
    {
      'number': 46,
      'stem': 'What landed on the gate?',
      'options': {'A': 'A kite', 'B': 'A robin'},
    },
  ],
};
const translation = {
  'kind': 'translation',
  'title': '汉译英',
  'passage': '天色已晚。',
  'questions': [
    {'number': 57, 'label': '翻译', 'stem': '请翻译。', 'options': {}},
  ],
};
const examWord = {
  'word': 'land',
  'forms': ['landed'],
  'meaning': '落下',
  'frequency': 3,
  'pending': 1,
  'wrong': 1,
  'stats': [
    {'exam': 'cet4', 'year': 2026, 'count': 3},
  ],
  'source': {
    'en': 'A robin landed on the gate.',
    'paper_id': 'sample',
    'revision': 3,
    'surface': 'landed',
    'section': 'Reading',
    'label': '原文',
    'title': 'The Orchard',
  },
};

Map<String, dynamic> sampleAttempt({
  Map responses = const {},
  int section = 0,
  int version = 0,
  int? seconds,
  bool drill = false,
}) => {
  'id': drill ? 'retry' : 'first',
  'version': version,
  'run': 1,
  'section': section,
  'responses': responses,
  'server_time': '2026-01-01T08:00:00Z',
  'deadline': seconds == null
      ? null
      : DateTime.utc(2026, 1, 1, 8, 0, seconds).toIso8601String(),
};

class ExamFixture {
  final requests = <({String path, Map body})>[];
  Map<String, dynamic>? current, drill, draft;
  bool queued = false;
  final note = {
    'explanation': '主语是 robin。',
    'evidence': 'A robin landed',
    'options': {'A': '没有风筝。'},
  };

  Widget app() => buildApp(
    controller: buildController(api: FakeAuthApi()..loggedIn = true),
    learning: LearningApi(FixtureClient(handle)),
  );

  Future<Map<String, dynamic>> handle(String path, Object? payload) async {
    final body = payload as Map? ?? {};
    requests.add((path: path, body: body));
    switch (path) {
      case '/cet':
      case '/postgraduate':
        return {'items': []};
      case '/papers?page=1':
        return {
          'items': [samplePaper],
          'pages': 1,
          'years': [2026],
        };
      case '/papers/sample?revision=3':
        return {
          ...samplePaper,
          'sections': [reading, translation],
          'attempt': current,
        };
      case '/papers/sample/attempts':
        return current ??= sampleAttempt(
          seconds: body['minutes'] == 0 ? null : 120,
        );
      case '/papers/sample/drills':
        return drill ??= sampleAttempt(drill: true);
      case '/papers/sample?revision=3&drill=1':
        return {
          ...samplePaper,
          'sections': [reading],
          'attempt': drill,
        };
      case '/papers/sample/attempts/first':
      case '/papers/sample/drills/retry':
        final again = path.endsWith('retry');
        final active = (again ? drill : current)!;
        if (body['action'] == 'check') return {...active};
        if (body['version'] != active['version']) {
          throw StateError('Stale version');
        }
        final submit = body['action'] == 'submit';
        final next = <String, dynamic>{
          ...active,
          'version': active['version'] + 1,
          'responses': body['responses'],
          'section': body['section'],
          if (submit) ...{
            'submitted_at': '2026-01-01T08:01:00Z',
            'reason': 'manual',
            'score': {
              'correct': again ? 1 : 0,
              'wrong': again ? 0 : 1,
              'blank': 0,
              'total': 1,
              'keys': {'46': 'B'},
            },
            'solutions': {
              '46': note,
              if (!again) '57': {'translation': 'It was getting late.'},
            },
          },
        };
        if (again) {
          drill = next;
        } else {
          current = next;
        }
        return next;
      case '/paper-mistakes':
        return {
          'items': [
            {
              ...samplePaper,
              'run': drill == null ? 0 : 1,
              'training': false,
              'active': false,
              'questions': [
                {
                  'number': 46,
                  'wrong_count': 1,
                  'stem': 'What landed on the gate?',
                  'resolved': drill?['score'] != null,
                },
              ],
            },
          ],
        };
      case '/papers/sample?revision=3&mistake=46':
        return {
          ...samplePaper,
          'sections': [reading],
          'mistake': {
            'number': 46,
            'selected': 'A',
            'key': 'B',
            'solution': note,
          },
        };
      case '/private-papers?page=1':
        return {
          'items': [?draft],
          'pages': 1,
          'years': [2026],
        };
      case '/private-papers':
        draft = {
          '_id': 'mine',
          'title': body['title'],
          'private': true,
          'exam': body['exam'],
          'year': 2026,
          'revision': 1,
          'ready': body['ready'],
          'version': 1,
        };
        return {
          'id': 'mine',
          'revision': 1,
          'ready': body['ready'],
          'version': 1,
        };
      case '/paper-words?scope=private':
      case '/paper-words?scope=public':
      case '/paper-words?scope=queue':
        return {
          'items': [
            if (queued || !path.endsWith('queue'))
              {...examWord, 'queued': queued},
          ],
          'paperCount': 1,
          'years': [2026],
        };
      case '/paper-words':
        queued = body['action'] == 'add';
        return {'ok': true};
      case '/vocabulary/flash':
        return {
          'items': [
            {
              'word': 'land',
              'paper': {'id': 'sample', 'revision': 3},
              'surface': 'landed',
              'segments': [
                {'text': 'A robin '},
                {'text': 'landed', 'hit': true},
                {'text': ' on the gate.'},
              ],
              'options': ['land', 'landed'],
            },
          ],
        };
      case '/reviews/flash':
        return {
          'total_count': 1,
          'correct_count': 1,
          'attempt_id': body['attempt_id'],
          'items': [
            {'word': 'land', 'correct': true, 'group_id': 1},
          ],
        };
    }
    throw StateError('Unexpected request $path');
  }
}

Future<void> _back(WidgetTester t) async {
  await t.binding.handlePopRoute();
  await t.pumpAndSettle();
}

Future<void> _expectGrade(
  WidgetTester t,
  ExamFixture fixture,
  String label,
) async {
  final target = find.text(label);
  for (var i = 0; i < 30 && target.evaluate().isEmpty; i++) {
    await t.pump(const Duration(milliseconds: 100));
  }
  expect(
    target,
    findsOneWidget,
    reason:
        'Requests ${fixture.requests.map((r) => r.body["action"] ?? r.path)} / ${t.widgetList<Text>(find.byType(Text)).map((e) => e.data)}',
  );
}

Future<void> runExamFlow(WidgetTester t) async {
  final f = ExamFixture();
  await t.pumpWidget(const SizedBox.shrink());
  await t.pumpWidget(f.app());
  await t.pumpAndSettle();
  Future<void> tap(String text) => hit(t, find.text(text).first);
  await tap('考试');
  await tap('公开卷');
  await tap('The Orchard');
  await tap('限时训练');
  await t.enterText(find.byType(TextField), '2');
  await tap('开始作答');
  expect(f.requests.last.body, {'previous': 0, 'minutes': 2, 'revision': 3});
  expect(find.text('主语是 robin。'), findsNothing);
  await tap('A kite');
  await tap('下一题');
  await t.enterText(find.byType(TextField), 'It was late.');
  // Return immediately, before the debounce on slower devices. The route must flush edits.
  await _back(t);
  expect(find.text('公开卷'), findsOneWidget);
  expect(f.current!['responses'], {'46': 'A', '57': 'It was late.'});
  expect(f.current!['section'], 1);
  f.current!['server_time'] = '2026-01-01T08:00:40Z';
  await tap('The Orchard');
  expect(find.text('It was late.'), findsOneWidget);
  expect(find.textContaining(RegExp(r'^1:(20|1[5-9])$')), findsOneWidget);
  final savedVersion = f.current!['version'];
  await tap('交卷');
  await tap('确认交卷');
  await _expectGrade(t, f, '客观题答对 0 / 1');
  expect(f.requests.last.body['version'], savedVersion);
  await tap('翻译 · 参考译文');
  expect(find.text('It was getting late.'), findsOneWidget);
  await tap('上一题');
  expect(find.text('主语是 robin。'), findsOneWidget);
  expect(find.text('没有风筝。'), findsOneWidget);
  await tap('成绩');
  await tap('复练错题');
  await tap('46. What landed on the gate?');
  expect(find.textContaining('最近错选 A'), findsOneWidget);
  await _back(t);
  await hit(t, find.byType(Checkbox));
  await tap('复练 1 题');
  expect(f.requests.firstWhere((r) => r.path.endsWith('/drills')).body, {
    'numbers': [46],
    'previous': 0,
    'minutes': 0,
    'revision': 3,
  });
  expect(find.text('主语是 robin。'), findsNothing);
  await tap('A robin');
  await tap('交卷');
  await tap('确认交卷');
  await _expectGrade(t, f, '客观题答对 1 / 1');
  expect(f.current!['score']['wrong'], 1);
  expect(f.drill!['responses'], {'46': 'B'});
  await t.pumpWidget(const SizedBox.shrink());
}

Future<void> runPrivateFlow(WidgetTester t) async {
  final f = ExamFixture();
  await t.pumpWidget(const SizedBox.shrink());
  await t.pumpWidget(f.app());
  await t.pumpAndSettle();
  Future<void> tap(String text) => hit(t, find.text(text).first);
  await tap('考试');
  await tap('私密卷');
  await tap('导入私密卷');
  await t.enterText(find.byType(TextField).first, 'My reading');
  await t.enterText(
    find.byType(TextField).at(3),
    'Text 1\nA robin landed on the gate.',
  );
  await t.enterText(find.byType(TextField).at(4), '46B');
  FocusManager.instance.primaryFocus?.unfocus();
  await t.pumpAndSettle();
  await tap('预览私密卷');
  expect(f.requests.where((r) => r.path == '/private-papers'), isEmpty);
  await tap('保存草稿');
  expect(f.draft!['ready'], false);
  expect(find.text('My reading'), findsOneWidget);
  await tap('真题词频');
  expect(f.requests.last.path, '/paper-words?scope=private');
  await hit(t, find.byType(Checkbox));
  await tap('加入复练清单 · 1');
  await tap('清单');
  await hit(t, find.byType(Checkbox));
  await tap('原句复练 · 1');
  await tap('landed');
  await tap('提交闪练');
  expect(find.text('答对 1 / 1'), findsOneWidget);
  final grade = f.requests.last.body;
  expect(grade['paper'], true);
  expect(grade.containsKey('wordbook'), false);
  expect(grade['items'], [
    {
      'word': 'land',
      'answer': 'landed',
      'surface': 'landed',
      'paper': {'id': 'sample', 'revision': 3},
    },
  ]);
  await t.pumpWidget(const SizedBox.shrink());
}
