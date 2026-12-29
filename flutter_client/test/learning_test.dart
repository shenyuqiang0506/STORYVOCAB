import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:storyvocab_flutter/core/network/api_exception.dart';
import 'package:storyvocab_flutter/features/learning/learning_api.dart';
import 'package:storyvocab_flutter/features/learning/learning_models.dart';
import 'package:storyvocab_flutter/features/learning/learning_scope.dart';
import 'package:storyvocab_flutter/features/learning/memo_page.dart';

import 'support/fakes.dart';
import 'support/learning_flow.dart';

void small(WidgetTester tester) {
  tester.view.physicalSize = const Size(360, 740);
  tester.view.devicePixelRatio = 1;
  tester.platformDispatcher.textScaleFactorTestValue = 1.3;
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);
  addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
}

void main() {
  testWidgets('外刊原句收藏、词形复练和每词记录天数', (tester) async {
    small(tester);
    await runReadingFlow(tester);
  });
  testWidgets('今日未初始化保留勾选，预览确认和部分成功后核对', (tester) async {
    small(tester);
    await runMemoFlow(tester);
  });
  testWidgets('未连接墨墨不允许写入，错词闪练不使用词库原句参数', (tester) async {
    final fixture = LearningFixture()..saved = true;
    await tester.pumpWidget(fixture.app(mode: 'email'));
    await tester.pumpAndSettle();
    Future<void> tap(String label) => hit(tester, find.text(label));
    await tap('词库');
    await hit(tester, find.byType(Checkbox).first);
    expect(find.text('墨墨操作'), findsNothing);
    await tap('错词闪练');
    await tap('Recalled');
    await tap('提交闪练');
    expect(find.text('答对 1 / 1'), findsOneWidget);
    final body = fixture.calls.last.body;
    expect(body.containsKey('wordbook'), false);
    expect(body['items'].first.containsKey('sentence'), false);
  });
  test('旧版整段翻译不会套到单个原句，称谓不单独切句', () {
    final lines = paragraphLines({
      'en': 'Dr. Adams came. She left.',
      'zh': '两句话',
    });
    expect(lines.map((l) => l.en), ['Dr. Adams came.', 'She left.']);
    expect(lines.every((l) => l.zh.isEmpty), isTrue);
  });
  test('只复用已有文章，个人导入缺少编号时不新建公共练习', () async {
    final api = LearningApi(
      FixtureClient((_, _) async => throw StateError('不应请求网络')),
    );
    expect(
      await api.open(
        Article({
          'id': 'private-aa',
          'title': 'Private',
          'provider': 'private',
          'storyId': 'aa',
        }),
      ),
      'aa',
    );
    await expectLater(
      api.open(
        Article({
          'id': 'private-aa',
          'title': 'Private',
          'provider': 'private',
        }),
      ),
      throwsA(isA<ApiException>()),
    );
  });
  testWidgets('请求超时后只能核对，不能重发确认', (tester) async {
    final calls = <String>[];
    final api = LearningApi(
      FixtureClient((path, payload) async {
        calls.add(path);
        if (path.endsWith('/confirm')) {
          throw ApiException('网络中断', isNetwork: true);
        }
        return {
          'id': 'once',
          'action': 'add',
          'pending': ['art'],
          'state': path.endsWith('/preview') ? 'preview' : 'checked',
          if (path.endsWith('/check')) 'observed': ['art'],
        };
      }),
    );
    await tester.pumpWidget(
      LearningScope(
        api: api,
        canWrite: true,
        child: MaterialApp(
          home: Builder(
            builder: (context) => TextButton(
              onPressed: () => openMemo(context, ['art']),
              child: const Text('操作'),
            ),
          ),
        ),
      ),
    );
    Future<void> tap(String label) => hit(tester, find.text(label));
    await tap('操作');
    await tap('预览操作');
    await tap('确认写入');
    expect(find.text('网络中断'), findsOneWidget);
    expect(find.text('确认写入'), findsNothing);
    await tap('核对结果');
    expect(find.text('已核对当前状态'), findsOneWidget);
    expect(calls.map((c) => c.split('/').last), [
      'preview',
      'confirm',
      'check',
    ]);
  });
}
