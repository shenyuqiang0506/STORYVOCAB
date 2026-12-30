import 'package:flutter/foundation.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';

import '../test/support/word_exam_flow.dart';

void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();
  testWidgets('上下分栏、原文回填、答题设置和答题卡定位', (tester) async {
    await runWordExam(
      tester,
      capture: (stage) async {
        if (const bool.fromEnvironment('EXAM_CAPTURE')) {
          debugPrint('EXAM_${stage}_READY');
          await tester.pump(const Duration(seconds: 4));
        }
      },
    );
  });
}
