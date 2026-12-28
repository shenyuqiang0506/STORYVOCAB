import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:storyvocab_flutter/app/theme.dart';
import 'package:storyvocab_flutter/core/models/practice_draft.dart';
import 'package:storyvocab_flutter/core/network/api_exception.dart';
import 'package:storyvocab_flutter/core/storage/study_draft_store.dart';
import 'package:storyvocab_flutter/features/practice/practice_page.dart';
import 'package:storyvocab_flutter/features/story/story.dart';

import 'support/fakes.dart';

void main() {
  test('按账号、短文保存答案和提交编号，重试复用，修改后换号', () async {
    SharedPreferences.setMockInitialValues({});
    final prefs = await SharedPreferences.getInstance();
    final store = SharedPreferencesStudyDraftStore(prefs);
    final submitted = PracticeDraft().edit(1, 'art').forSubmission();
    expect(submitted.attemptId, matches(RegExp(r'^[a-z0-9-]{8,80}$')));
    await store.savePractice('a', 'story', submitted);
    final restored = SharedPreferencesStudyDraftStore(prefs);
    expect(restored.readPractice('b', 'story'), isNull);
    expect(restored.readPractice('a', 'other'), isNull);
    final draft = restored.readPractice('a', 'story')!;
    expect(draft.answers, {'1': 'art'});
    expect(draft.forSubmission().attemptId, submitted.attemptId);
    expect(
      draft.edit(1, 'arts').forSubmission().attemptId,
      isNot(submitted.attemptId),
    );
    await restored.savePractice('a', 'story', null);
    expect(store.readPractice('a', 'story'), isNull);
  });

  testWidgets('断网重开保留作答并复用编号，修改后再提交清草稿', (tester) async {
    final story = Story.fromJson({
      'id': 'a',
      'source': 'import',
      'story': {
        'title': 'Practice',
        'paragraphs': [
          {'en': 'Art and recall.'},
        ],
        'vocabulary': [
          {'word': 'art'},
          {'word': 'recall'},
        ],
      },
    });
    final drafts = MemoryStudyDraftStore();
    final api = FakeStoryApi()
      ..submitError = ApiException('连接中断', isNetwork: true);
    Widget page() => MaterialApp(
      theme: AppTheme.light(),
      home: PracticePage(story: story, api: api, drafts: drafts, scope: 'me'),
    );
    final field = find.byKey(const ValueKey('answer-1'));
    Future<void> submit() async {
      await tester.pump();
      await tester.tap(find.text('提交答案  1 / 2'));
      await tester.pumpAndSettle();
    }

    await tester.pumpWidget(page());
    await tester.enterText(field, 'wrong');
    await submit();
    expect(find.text('连接中断'), findsOneWidget);
    await tester.pumpWidget(const SizedBox());
    await tester.pumpWidget(page());
    expect(tester.widget<TextField>(field).controller!.text, 'wrong');
    await submit();
    expect(api.submissions[0].attemptId, api.submissions[1].attemptId);
    api.submitError = null;
    await tester.enterText(field, 'art');
    await submit();
    expect(
      api.submissions.last.attemptId,
      isNot(api.submissions.first.attemptId),
    );
    expect(drafts.readPractice('me', 'a'), isNull);
    expect(find.text('1 / 2'), findsOneWidget);
  });

  testWidgets('旋转屏幕和打开键盘后保留输入，长答案能换行复盘', (tester) async {
    tester.view.physicalSize = const Size(360, 740);
    tester.view.devicePixelRatio = 1;
    tester.platformDispatcher.textScaleFactorTestValue = 1.3;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    addTearDown(tester.view.resetViewInsets);
    addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
    final story = Story.fromJson({
      'id': 'long',
      'story': {
        'title': 'Practice',
        'paragraphs': [
          {'en': 'I recall the art we saw. ' * 80},
        ],
        'vocabulary': [
          {'word': 'art'},
          {'word': 'recall'},
        ],
      },
    });
    await tester.pumpWidget(
      MaterialApp(
        theme: AppTheme.light(),
        home: PracticePage(
          story: story,
          api: FakeStoryApi(),
          drafts: MemoryStudyDraftStore(),
          scope: 'me',
        ),
      ),
    );
    final field = find.byKey(const ValueKey('answer-2'));
    await tester.enterText(field, 'x' * 120);
    tester.view.physicalSize = const Size(740, 360);
    tester.view.viewInsets = const FakeViewPadding(bottom: 190);
    await tester.pumpAndSettle();
    expect(tester.widget<TextField>(field).controller!.text, 'x' * 120);
    expect(tester.takeException(), isNull);
    tester.view.resetViewInsets();
    tester.view.physicalSize = const Size(360, 740);
    await tester.pumpAndSettle();
    await tester.tap(find.text('提交答案  1 / 2'));
    await tester.pumpAndSettle();
    expect(find.text('0 / 2'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
}
