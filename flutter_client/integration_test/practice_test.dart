import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';

import '../test/support/practice_flow.dart';
import '../test/support/generation_flow.dart';

void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();
  testWidgets('设置、取消、重新生成并进入精读', runGenerationFlow);
  testWidgets('从选词到评分、重练和历史重开', runPracticeFlow);
}
