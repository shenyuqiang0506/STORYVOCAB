import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:storyvocab_flutter/core/network/api_exception.dart';
import 'package:storyvocab_flutter/features/exams/attempt_controller.dart';
import 'package:storyvocab_flutter/features/exams/exam_api.dart';
import 'package:storyvocab_flutter/features/exams/exam_models.dart';
import 'package:storyvocab_flutter/features/learning/learning_api.dart';

import 'support/fakes.dart';
import 'support/exam_flow.dart';

void main() {
  final sheet = Sheet({
    ...samplePaper,
    'sections': [reading, translation],
  });
  final q = sheet.questions.first.question;
  AttemptController controller(
    FixtureClient client, {
    Map? record,
    Sheet? testSheet,
  }) {
    final instance = AttemptController(
      ExamApi(client),
      testSheet ?? sheet,
      Attempt(record ?? sampleAttempt()),
    );
    addTearDown(instance.dispose);
    return instance;
  }

  test('按接口区分整卷、专项与个人练习，搜索参数保留空格和特殊字符', () async {
    final paths = <String>[];
    final api = ExamApi(
      FixtureClient((path, body) async {
        paths.add(path);
        return {
          'items': [samplePaper],
          'pages': 2,
          'years': [2026],
        };
      }),
    );
    await api.library('training', exam: 'cet4');
    await api.library('training', exam: 'postgraduate1');
    await api.library('training', exam: 'personal');
    await api.library(
      'private',
      exam: 'cet6',
      year: 2026,
      kind: 'longMatch',
      query: 'A+B & C',
      page: 2,
    );
    expect(paths.take(3), ['/cet', '/postgraduate', '/cet']);
    expect(Uri.parse(paths.last).queryParameters, {
      'page': '2',
      'exam': 'cet6',
      'year': '2026',
      'kind': 'longMatch',
      'q': 'A+B & C',
    });
  });

  test('服务器拒绝前先校验时长和复练题号，整卷与错题请求分开', () async {
    final f = ExamFixture();
    final api = ExamApi(FixtureClient(f.handle));
    for (final minutes in [-1, 241]) {
      await expectLater(
        api.start(sheet.paper, previous: 0, minutes: minutes),
        throwsA(isA<ApiException>()),
      );
    }
    await expectLater(
      api.start(sheet.paper, previous: 0, numbers: [1, 1]),
      throwsA(isA<ApiException>()),
    );
    expect(f.requests, isEmpty);
    await api.start(sheet.paper, previous: 0, numbers: [46]);
    final retry = await api.open(sheet.paper, drill: true);
    expect(retry.questions.single.question.number, 46);
    expect(retry.attempt!.deadline, isNull);
  });

  test('复练不接受范围外题号，未交卷时忽略异常返回的答案与解析', () {
    expect(
      () => sheet.validate(Attempt(sampleAttempt(responses: {'48': 'A'}))),
      throwsA(isA<ApiException>()),
    );
    final a = Attempt({
      ...sampleAttempt(),
      'solutions': {
        '46': {'explanation': 'hidden'},
      },
      'score': {
        'keys': {'46': 'C'},
      },
    });
    expect(a.score, isNull);
    expect(a.solutions, isEmpty);
  });

  test('15 选 10 交换或移动已选词，排序题禁用固定项，长篇可重复选段', () {
    for (final kind in ['matching', 'bank', 'longMatch']) {
      final group = Sheet({
        ...samplePaper,
        'sections': [
          {
            'kind': kind,
            'title': 'Choices',
            'choices': {'A': 'one', 'B': 'two', 'C': 'three'},
            if (kind == 'matching') 'order': ['C', 41, 42],
            'questions': [
              {'number': 41},
              {'number': 42},
            ],
          },
        ],
      });
      final c = controller(
        FixtureClient((_, _) async => throw StateError('不应调用接口')),
        testSheet: group,
      );
      final one = group.questions.first.question,
          two = group.questions.last.question;
      if (kind == 'matching') {
        c.answer(one, 'C');
        expect(c.answers, isEmpty);
      }
      c.answer(one, 'A');
      c.answer(two, 'B');
      c.answer(two, 'A');
      expect(c.answers, {'41': kind == 'longMatch' ? 'A' : 'B', '42': 'A'});
      c.answer(two, 'A');
      expect(c.answers.containsKey('42'), false);
      if (kind != 'longMatch') {
        c.answer(two, 'B');
        expect(c.answers, {'42': 'B'});
      }
    }
  });

  test('保存等待期间继续修改并交卷，按递增版本串行提交且不重发', () async {
    final wait = Completer<void>();
    final history = <Map>[];
    final f = ExamFixture()..current = sampleAttempt();
    final c = controller(
      FixtureClient((path, payload) async {
        final body = payload as Map;
        history.add(body);
        if (body['action'] == 'save') await wait.future;
        return f.handle(path, payload);
      }),
    );
    c.answer(q, 'B');
    final saved = c.sync();
    c.answer(q, 'A');
    final submitted = c.sync(submit: true);
    c.sync(submit: true);
    c.answer(q, 'B');
    expect(history.single['responses'], {'46': 'B'});
    wait.complete();
    await Future.wait([saved, submitted]);
    expect(history.map((h) => h['version']), [0, 1]);
    expect(history.map((h) => h['action']), ['save', 'submit']);
    expect(c.attempt.responses, {'46': 'A'});
    expect(c.finished, isTrue);
  });

  test('丢失保存回执后先 check，确认原写入已成功时不重复保存', () async {
    final f = ExamFixture()..current = sampleAttempt();
    final c = controller(
      FixtureClient((path, payload) async {
        final data = await f.handle(path, payload);
        if ((payload as Map)['action'] == 'save') {
          throw ApiException('断线', isNetwork: true);
        }
        return data;
      }),
    );
    c.answer(q, 'B');
    await c.sync();
    expect(c.error, isNotNull);
    expect(c.safeToLeave, false);
    await c.sync();
    expect(f.requests.map((r) => r.body['action']), ['save', 'check']);
    expect(c.safeToLeave, true);
    expect(c.attempt.version, 1);
  });

  test('并发写入有冲突时锁定本地答案，不覆盖其他设备的版本', () async {
    final calls = <Map>[];
    final c = controller(
      FixtureClient((_, payload) async {
        calls.add(payload as Map);
        return sampleAttempt(version: 1, responses: {'46': 'B'});
      }),
    );
    c.answer(q, 'A');
    await c.sync(check: true);
    await c.sync(submit: true);
    expect(c.conflict, isTrue);
    expect(c.answers, {'46': 'A'});
    expect(calls.single, {'action': 'check', 'revision': 3});
  });

  test('截止时间按服务器时钟结算，超时未送达的输入不会列入成绩', () async {
    final c = controller(
      FixtureClient((path, payload) async {
        expect(payload, {'action': 'check', 'revision': 3});
        return {
          ...sampleAttempt(version: 2, seconds: 0),
          'submitted_at': '2026-01-01T08:00:00Z',
          'reason': 'timeout',
          'score': {
            'total': 1,
            'wrong': 0,
            'correct': 0,
            'blank': 1,
            'keys': {'46': 'B'},
          },
        };
      }),
      record: sampleAttempt(seconds: 0),
    );
    expect(c.expired, true);
    c.answer(q, 'B');
    await c.sync(check: true);
    expect(c.attempt.timeout, true);
    expect(c.answers, isEmpty);
    expect(c.attempt.score!.blank, 1);
  });

  test('写作与翻译全为主观题时保留原稿，成绩总数为零', () {
    final record = Sheet({
      ...samplePaper,
      'sections': [translation],
      'attempt': {
        ...sampleAttempt(responses: {'57': 'Draft'}),
        'submitted_at': '2026-01-01T08:03:00Z',
        'score': {'total': 0, 'wrong': 0, 'correct': 0, 'blank': 0, 'keys': {}},
      },
    });
    expect(record.attempt!.responses['57'], 'Draft');
    expect(record.attempt!.score!.total, 0);
  });

  test('私密编辑使用 version，练习使用 revision，校验返回的私密属性', () async {
    final original = {...samplePaper, 'private': true, 'version': 8};
    final calls = <Map>[];
    final api = ExamApi(
      FixtureClient((path, body) async {
        if (path == '/private-papers/sample') return original;
        if (path == '/private-papers') {
          calls.add(body as Map);
          return {
            'id': 'sample',
            'version': 9,
            'revision': 3,
            'ready': true,
            'ok': true,
          };
        }
        expect(path, '/papers/sample?revision=3');
        return {
          ...samplePaper,
          'sections': [reading],
        };
      }),
    );
    final p = Paper(original);
    final data = await api.original(p);
    await api.savePrivate({'title': 'Revision'}, ready: true, original: data);
    await api.deletePrivate(data);
    expect(calls.first, {
      'title': 'Revision',
      'ready': true,
      'id': 'sample',
      'version': 8,
      'action': 'save',
    });
    expect(calls.last, {
      'id': 'sample',
      'version': 8,
      'confirmed': true,
      'action': 'delete',
    });
    await expectLater(api.open(p), throwsA(isA<ApiException>()));
  });

  test('清单按出处添加，按词移除，墨墨只收到排序去重后的词形', () async {
    final calls = <Map>[];
    final api = ExamApi(
      FixtureClient((path, body) async {
        calls.add(body as Map);
        if (path == '/study/word-status') {
          return {
            'items': [
              {'spelling': 'landed', 'status': 'learned'},
            ],
          };
        }
        return {'ok': true};
      }),
    );
    final item = PaperWord(examWord);
    await api.queue([item]);
    expect(calls.last, {
      'action': 'add',
      'items': [
        {'word': 'land', 'paper_id': 'sample', 'revision': 3},
      ],
    });
    await api.queue([item], remove: true);
    expect(calls.last, {
      'action': 'remove',
      'items': ['land'],
    });
    expect(await api.statuses([item, item]), {'land': '已学'});
    expect(calls.last, {
      'spellings': ['land', 'landed'],
    });
    await expectLater(api.queue([]), throwsA(isA<ApiException>()));
  });

  test('试卷来源变化时拒绝开始真题原句复练', () async {
    final fixture = ExamFixture();
    final learning = LearningApi(FixtureClient(fixture.handle));
    await expectLater(
      learning.paperFlash(['land'], [(id: 'old', revision: 1)]),
      throwsA(isA<ApiException>()),
    );
  });
}
