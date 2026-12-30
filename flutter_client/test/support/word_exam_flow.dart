import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:storyvocab_flutter/app/theme.dart';
import 'package:storyvocab_flutter/features/exams/exam_models.dart';
import 'package:storyvocab_flutter/features/exams/exam_preferences.dart';
import 'package:storyvocab_flutter/features/exams/paper_page.dart';
import 'package:storyvocab_flutter/features/learning/learning_api.dart';
import 'package:storyvocab_flutter/features/learning/learning_scope.dart';

import 'exam_flow.dart';
import 'fakes.dart';
import 'learning_flow.dart' show hit;

const clozeSection = {
  'kind': 'cloze',
  'title': '完形填空',
  'passage':
      'For more than a century, people in a small fishing town have kept a record of the first birds to arrive each spring. The dates were once 【1】 in the margins of a family calendar. Today, the same observations help researchers 【2】 how a warmer climate affects migration.\n'
      'The value of these notes lies in the details. A scientist working in a single season might easily overlook the slow changes that shape the life of a coastal town. But a record that spans generations can tell a different story.\n'
      'Each morning the volunteers return to the old pier, even in heavy rain. They count the birds they see, note the weather, and compare their results with the records of previous years. Their work has become an important 【3】 of local knowledge.',
  'questions': [
    {
      'number': 1,
      'stem': '第 1 空',
      'options': {
        'A': 'recorded',
        'B': 'measured',
        'C': 'replaced',
        'D': 'offered',
      },
    },
    {
      'number': 2,
      'stem': '第 2 空',
      'options': {'A': 'forget', 'B': 'discover', 'C': 'decide', 'D': 'assume'},
    },
    {
      'number': 3,
      'stem': '第 3 空',
      'options': {'A': 'routine', 'B': 'source', 'C': 'result', 'D': 'cause'},
    },
  ],
};

const bankSection = {
  'kind': 'bank',
  'title': '选词填空',
  'passage': 'The birds 【26】 near the river and 【27】 at sunrise.',
  'choices': {'A': 'rest', 'B': 'leave', 'C': 'arrive'},
  'questions': [
    {'number': 26, 'stem': 'The birds 【26】 near the river'},
    {'number': 27, 'stem': 'and 【27】 at sunrise.'},
  ],
};

class WordExamFixture extends ExamFixture {
  WordExamFixture({
    this.section = clozeSection,
    Map<String, String> responses = const {},
  }) {
    current = sampleAttempt(responses: responses);
  }
  final Map<String, Object> section;
  Map<String, Object> get info => {
    ...samplePaper,
    'title': '考研英语一 · 专项练习',
    'exam': 'postgraduate1',
    'published_count': (section['questions'] as List).length,
  };

  @override
  Future<Map<String, dynamic>> handle(String path, Object? payload) async {
    if (path == '/papers?page=1') {
      return {
        'items': [info],
        'pages': 1,
        'years': [2026],
      };
    }
    if (path == '/papers/sample?revision=3') {
      return {
        ...info,
        'sections': [section],
        'attempt': current,
      };
    }
    return super.handle(path, payload);
  }

  Widget paper({ExamPreferences? settings}) => LearningScope(
    api: LearningApi(FixtureClient(handle)),
    canWrite: false,
    examPreferences: settings,
    child: MaterialApp(
      theme: AppTheme.light(),
      home: PaperPage(paper: Paper(info)),
    ),
  );
}

Finder examKey(String key) => find.byKey(ValueKey(key));
Text blankText(WidgetTester tester, int number) =>
    tester.widget<Text>(examKey('exam-blank-$number'));

Future<void> runWordExam(
  WidgetTester tester, {
  Future<void> Function(String)? capture,
}) async {
  final fixture = WordExamFixture();
  await tester.pumpWidget(fixture.app());
  await tester.pumpAndSettle();
  await hit(tester, find.text('考试'));
  await hit(tester, find.text('公开卷'));
  await hit(tester, find.text('考研英语一 · 专项练习'));
  final upper = examKey('exam-passage');
  final lower = examKey('exam-question-1');
  expect(tester.getBottomLeft(upper).dy, lessThan(tester.getTopLeft(lower).dy));
  expect(blankText(tester, 1).data, '【1】');
  await hit(tester, examKey('exam-option-A'));
  expect(blankText(tester, 1).data, 'recorded');
  expect(blankText(tester, 1).style!.backgroundColor, AppColors.highlight);
  await hit(tester, find.text('下一题'));
  await hit(tester, examKey('exam-option-B'));
  await tester.pump(const Duration(milliseconds: 550));
  await tester.pumpAndSettle();
  expect(blankText(tester, 1).data, 'recorded');
  expect(blankText(tester, 1).style!.backgroundColor, AppColors.tint);
  expect(blankText(tester, 2).data, 'discover');
  expect(fixture.current!['responses'], {'1': 'A', '2': 'B'});
  await capture?.call('SPLIT');
  await hit(tester, find.byTooltip('答题设置'));
  await capture?.call('SETTINGS');
  await hit(tester, find.text('回填并高亮所选词'));
  await tester.pageBack();
  await tester.pumpAndSettle();
  expect(blankText(tester, 2).data, '【2】');
  expect(examKey('exam-blank-1'), findsNothing);
  expect(fixture.current!['responses'], {'1': 'A', '2': 'B'});
  await hit(tester, find.byTooltip('答题设置'));
  await hit(tester, find.text('回填并高亮所选词'));
  await tester.pageBack();
  await tester.pumpAndSettle();
  expect(blankText(tester, 2).data, 'discover');
  await hit(tester, examKey('exam-option-C'));
  expect(blankText(tester, 2).data, 'decide');
  await hit(tester, examKey('exam-option-C'));
  expect(blankText(tester, 2).data, '【2】');
  await hit(tester, find.byTooltip('答题卡'));
  await hit(tester, find.text('3 –'));
  final blank = tester.getCenter(examKey('exam-blank-3'));
  expect(tester.getRect(upper).contains(blank), isTrue);
  final before = tester.getRect(upper).height;
  await tester.drag(examKey('exam-divider'), const Offset(0, -75));
  await tester.pumpAndSettle();
  expect(tester.getRect(upper).height, lessThan(before));
  await hit(tester, examKey('exam-option-B'));
  await tester.pump(const Duration(milliseconds: 550));
  await tester.pumpAndSettle();
  expect(blankText(tester, 3).data, 'source');
  expect(fixture.current!['responses'], {'1': 'A', '3': 'B'});
  await tester.pumpWidget(const SizedBox.shrink());
}
