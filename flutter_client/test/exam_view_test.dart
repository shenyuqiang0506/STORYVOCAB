import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:storyvocab_flutter/features/exams/exam_preferences.dart';

import 'support/fakes.dart';
import 'support/learning_flow.dart' show hit;
import 'support/word_exam_flow.dart';

void main() {
  testWidgets('长文分栏、改选、取消、关闭再开启回填与跳题定位', (tester) async {
    tester.view.physicalSize = const Size(360, 740);
    tester.view.devicePixelRatio = 1;
    tester.platformDispatcher.textScaleFactorTestValue = 1.3;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
    await runWordExam(tester);
  });

  testWidgets('选词填空恢复已选词，共享词库交换后两处原文同步更新', (tester) async {
    final fixture = WordExamFixture(
      section: bankSection,
      responses: {'26': 'A'},
    );
    await tester.pumpWidget(fixture.paper());
    await tester.pumpAndSettle();
    expect(blankText(tester, 26).data, 'rest');
    expect(blankText(tester, 27).data, '【27】');
    await hit(tester, examKey('exam-option-B'));
    await hit(tester, examKey('exam-option-A'));
    expect(blankText(tester, 26).data, 'leave');
    expect(blankText(tester, 27).data, 'rest');
    await tester.pump(const Duration(milliseconds: 500));
    expect(fixture.current!['responses'], {'26': 'B', '27': 'A'});
    await hit(tester, find.text('上一题'));
    await hit(tester, examKey('exam-option-B'));
    expect(blankText(tester, 26).data, '【26】');
    expect(blankText(tester, 27).data, 'rest');
    await tester.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('上下分栏与回填可独立关闭，重读本机设置时保留且不改作答', (tester) async {
    SharedPreferences.setMockInitialValues({});
    final storage = await SharedPreferences.getInstance();
    final prefs = ExamPreferences(storage);
    final fixture = WordExamFixture(responses: {'1': 'A'});
    await tester.pumpWidget(fixture.paper(settings: prefs));
    await tester.pumpAndSettle();
    await hit(tester, find.byTooltip('答题设置'));
    await hit(tester, find.text('上下分栏答题'));
    await tester.pageBack();
    await tester.pumpAndSettle();
    expect(examKey('exam-passage'), findsNothing);
    expect(blankText(tester, 1).data, 'recorded');
    expect(blankText(tester, 2).data, '【2】');
    await storage.reload();
    final reloaded = ExamPreferences(storage);
    expect(reloaded.split, isFalse);
    expect(reloaded.fill, isTrue);
    await hit(tester, find.byTooltip('答题设置'));
    await hit(tester, find.text('回填并高亮所选词'));
    await tester.pageBack();
    await tester.pumpAndSettle();
    expect(examKey('exam-blank-1'), findsNothing);
    await storage.reload();
    expect(ExamPreferences(storage).fill, isFalse);
    expect(fixture.requests, isEmpty);
    expect(fixture.current!['responses'], {'1': 'A'});
  });

  testWidgets('横屏长篇阅读两栏独立滚动，切题保留原文位置并重置选项', (tester) async {
    tester.view.physicalSize = const Size(720, 360);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    final fixture = WordExamFixture(
      section: {
        'title': '阅读理解',
        'kind': 'reading',
        'passage': 'A quiet day by the river. ' * 100,
        'questions': [
          for (final n in [21, 22])
            {
              'number': n,
              'stem': 'What did the visitors see?',
              'options': {
                'A': 'A bridge',
                'B': 'A river',
                'C': 'A forest',
                'D': 'A lake',
              },
            },
        ],
      },
    );
    await tester.pumpWidget(fixture.paper());
    await tester.pumpAndSettle();
    double offset(String key) => tester
        .state<ScrollableState>(
          find
              .descendant(of: examKey(key), matching: find.byType(Scrollable))
              .first,
        )
        .position
        .pixels;
    await tester.drag(examKey('exam-passage'), const Offset(0, -110));
    await tester.pumpAndSettle();
    final position = offset('exam-passage');
    expect(position, greaterThan(0));
    expect(offset('exam-question-21'), 0);
    await tester.drag(examKey('exam-question-21'), const Offset(0, -110));
    await tester.pumpAndSettle();
    expect(offset('exam-question-21'), greaterThan(0));
    expect(offset('exam-passage'), position);
    await hit(tester, find.text('下一题'));
    expect(offset('exam-question-22'), 0);
    expect(offset('exam-passage'), position);
  });

  testWidgets('我的页面可以打开同一个答题设置', (tester) async {
    await tester.pumpWidget(
      buildApp(
        controller: buildController(api: FakeAuthApi()..loggedIn = true),
      ),
    );
    await tester.pumpAndSettle();
    await hit(tester, find.text('我的'));
    await hit(tester, find.text('答题设置'));
    await hit(tester, find.text('回填并高亮所选词'));
    await tester.pageBack();
    await tester.pumpAndSettle();
    await hit(tester, find.text('答题设置'));
    expect(
      tester
          .widget<SwitchListTile>(
            find.widgetWithText(SwitchListTile, '回填并高亮所选词'),
          )
          .value,
      isFalse,
    );
  });
}
