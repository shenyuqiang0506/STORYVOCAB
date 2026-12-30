import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:storyvocab_flutter/features/exams/exam_files.dart';
import 'package:storyvocab_flutter/features/exams/exam_models.dart';
import 'package:storyvocab_flutter/features/exams/paper_page.dart';
import 'package:storyvocab_flutter/features/learning/learning_api.dart';
import 'package:storyvocab_flutter/features/learning/learning_scope.dart';

import 'support/exam_flow.dart';
import 'support/fakes.dart';
import 'support/learning_flow.dart' show hit;

void small(WidgetTester tester) {
  tester.view.physicalSize = const Size(360, 740);
  tester.view.devicePixelRatio = 1;
  tester.platformDispatcher.textScaleFactorTestValue = 1.3;
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);
  addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
}

void main() {
  testWidgets('限时作答、重开与解析、错题单独复练', (tester) async {
    small(tester);
    await runExamFlow(tester);
  });
  testWidgets('私密预览与草稿、真题原句清单', (tester) async {
    small(tester);
    await runPrivateFlow(tester);
  });

  testWidgets('读取本机题面不发送请求，保存时才携带正文、文件名和私密操作', (t) async {
    final f = ExamFixture();
    final bridge = t.binding.defaultBinaryMessenger;
    bridge.setMockMethodCallHandler(examFiles, (call) async {
      expect(call.method, 'text');
      return {'name': 'Example.md', 'text': 'Text 1\nAn example.'};
    });
    addTearDown(() => bridge.setMockMethodCallHandler(examFiles, null));
    await t.pumpWidget(f.app());
    await t.pumpAndSettle();
    Future<void> tap(String text) => hit(t, find.text(text).first);
    await tap('考试');
    await tap('私密卷');
    await tap('导入私密卷');
    final before = f.requests.length;
    await tap('读取题面文件');
    expect(find.text('Example'), findsOneWidget);
    await tap('预览私密卷');
    expect(f.requests.length, before);
    await tap('保存为可练习试卷');
    final sent = f.requests
        .where((r) => r.path == '/private-papers')
        .single
        .body;
    expect(sent['source'], 'Text 1\nAn example.');
    expect(sent['filename'], 'Example.md');
    expect(sent['action'], 'create');
    expect(sent['ready'], true);
    expect(f.requests.any((r) => r.path.startsWith('/admin')), false);
  });

  testWidgets('正在作答时答题卡按原号跳题，选择一项后可取消并自动保存', (t) async {
    small(t);
    final f = ExamFixture()..current = sampleAttempt();
    await t.pumpWidget(
      LearningScope(
        api: LearningApi(FixtureClient(f.handle)),
        canWrite: false,
        child: MaterialApp(home: PaperPage(paper: Paper(samplePaper))),
      ),
    );
    await t.pumpAndSettle();
    await hit(t, find.text('A kite'));
    await t.pump(const Duration(milliseconds: 500));
    expect(f.current!['responses'], {'46': 'A'});
    await hit(t, find.text('A kite'));
    await t.pump(const Duration(milliseconds: 500));
    expect(f.current!['responses'], isEmpty);
    await hit(t, find.byTooltip('答题卡'));
    await hit(t, find.text('翻译 –'));
    expect(find.text('天色已晚。'), findsOneWidget);
    await t.pump(const Duration(milliseconds: 500));
    expect(f.current!['section'], 1);
    expect(find.text('It was getting late.'), findsNothing);
  });

  testWidgets('专项接口故障后保留切换到公开卷的入口', (t) async {
    final f = ExamFixture();
    final client = FixtureClient((path, body) async {
      if (path == '/postgraduate') throw StateError('offline');
      return f.handle(path, body);
    });
    await t.pumpWidget(
      buildApp(
        controller: buildController(api: FakeAuthApi()..loggedIn = true),
        learning: LearningApi(client),
      ),
    );
    await t.pumpAndSettle();
    await hit(t, find.text('考试'));
    expect(find.text('重试'), findsOneWidget);
    await hit(t, find.text('公开卷'));
    expect(find.text('The Orchard'), findsOneWidget);
  });
}
