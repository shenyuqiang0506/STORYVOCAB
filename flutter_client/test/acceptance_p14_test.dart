import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:storyvocab_flutter/core/network/api_exception.dart';
import 'package:storyvocab_flutter/features/learning/learning_api.dart';
import 'package:storyvocab_flutter/features/learning/exam_word_index.dart';

import 'support/exam_flow.dart';
import 'support/fakes.dart';
import 'support/learning_flow.dart';
import 'support/p14_flow.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  setUpAll(() async {
    await ExamWordIndex.load();
  });
  for (final flow in {
    '专项和个人短文': runTraining,
    '批量清单和复练上限': runQueueBatch,
    '分级阅读和最近短文': runGradedReading,
    '词频筛选': runFrequency,
    '会话失效': runSessionBoundary,
    '通知权限被拒绝': runDeniedReminder,
  }.entries) {
    testWidgets('360dp 大字 ${flow.key}', (t) async {
      t.view.physicalSize = const Size(360, 740);
      t.view.devicePixelRatio = 1;
      t.platformDispatcher.textScaleFactorTestValue = 1.3;
      addTearDown(t.view.resetPhysicalSize);
      addTearDown(t.view.resetDevicePixelRatio);
      addTearDown(t.platformDispatcher.clearTextScaleFactorTestValue);
      await flow.value(t);
    });
  }
  testWidgets('快速连点同一份试卷和开始作答，不重复开卷或创建轮次', (t) async {
    final fixture = ExamFixture();
    final started = Completer<Map<String, dynamic>>();
    var starts = 0;
    await t.pumpWidget(
      buildApp(
        controller: buildController(api: FakeAuthApi()..loggedIn = true),
        learning: LearningApi(
          FixtureClient((path, body) async {
            if (path == '/papers/sample/attempts') {
              starts++;
              return started.future;
            }
            return fixture.handle(path, body);
          }),
        ),
      ),
    );
    await t.pumpAndSettle();
    await hit(t, find.text('考试'));
    await hit(t, find.text('公开卷'));
    final open = t
        .widget<InkWell>(find.widgetWithText(InkWell, 'The Orchard'))
        .onTap!;
    // 模拟上一帧的点击回调在路由切换期间再次到达。
    open();
    open();
    await t.pumpAndSettle();
    expect(
      fixture.requests.where((r) => r.path == '/papers/sample?revision=3'),
      hasLength(1),
    );
    final start = find.text('开始作答');
    await t.ensureVisible(start);
    await t.pumpAndSettle();
    await t.tap(start);
    await t.tap(start);
    await t.pump();
    expect(starts, 1);
    started.complete(sampleAttempt());
    await t.pumpAndSettle();
    expect(find.byTooltip('答题卡'), findsOneWidget);
  });

  testWidgets('报告中查词断网，重试后能继续查看例句', (t) async {
    final fixture = LearningFixture();
    var count = 0;
    await t.pumpWidget(
      buildApp(
        controller: buildController(api: FakeAuthApi()..loggedIn = true),
        learning: LearningApi(
          FixtureClient((path, body) async {
            if (path == '/dictionary?word=recall' && ++count == 1) {
              throw ApiException('断网', isNetwork: true);
            }
            return fixture.handle(path, body);
          }),
        ),
      ),
    );
    await t.pumpAndSettle();
    for (final label in ['我的', '学习报告', 'recall', '查词失败，重试']) {
      await hit(t, find.text(label));
    }
    expect(count, 2);
    expect(find.text('我记得那条河。'), findsOneWidget);
  });

  testWidgets('公开卷和私密卷筛选独立；末页数据减少后回到有效页', (t) async {
    final calls = <String>[];
    final fixture = ExamFixture();
    var removed = false;
    await t.pumpWidget(
      buildApp(
        controller: buildController(api: FakeAuthApi()..loggedIn = true),
        learning: LearningApi(
          FixtureClient((path, body) async {
            calls.add(path);
            if (path.startsWith('/papers?')) {
              final params = Uri.parse(path).queryParameters;
              final second = params['page'] == '2';
              return {
                'years': [2026],
                'pages': removed ? 1 : 2,
                'items': [
                  if (!removed || !second)
                    {...samplePaper, 'title': second ? 'Second' : 'First'},
                ],
              };
            }
            return fixture.handle(path, body);
          }),
        ),
      ),
    );
    await t.pumpAndSettle();
    Future<void> tap(String label) => hit(t, find.text(label));
    await tap('考试');
    await tap('公开卷');
    await hit(t, find.byTooltip('筛选试卷'));
    await tap('四级');
    await tap('应用筛选');
    await tap('下一页');
    expect(find.text('Second'), findsOneWidget);
    await tap('私密卷');
    expect(calls.last, '/private-papers?page=1');
    await tap('公开卷');
    expect(calls.last, '/papers?page=2&exam=cet4');
    removed = true;
    await hit(t, find.byTooltip('刷新试卷'));
    expect(calls.last, '/papers?page=1&exam=cet4');
    expect(find.text('First'), findsOneWidget);
    expect(find.text('2 / 1'), findsNothing);
  });
}
