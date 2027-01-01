import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:storyvocab_flutter/core/models/exam_target.dart';
import 'package:storyvocab_flutter/core/network/api_exception.dart';
import 'package:storyvocab_flutter/core/models/vocabulary.dart';
import 'package:storyvocab_flutter/core/storage/study_draft_store.dart';
import 'package:storyvocab_flutter/features/learning/exam_word_index.dart';
import 'package:storyvocab_flutter/features/learning/learning_scope.dart';
import 'package:storyvocab_flutter/features/study/data/study_models.dart';
import 'package:storyvocab_flutter/features/study/exam_selection.dart';
import 'package:storyvocab_flutter/features/study/study_desk_controller.dart';
import 'package:storyvocab_flutter/features/story/story.dart';

import 'support/fakes.dart';
import 'support/exam_study_flow.dart';
import 'support/learning_flow.dart';
import 'support/vocabulary_flow.dart';
import 'support/generation_flow.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  late ExamWordIndex index;
  setUpAll(() async {
    index = await ExamWordIndex.load();
  });
  for (final flow in {
    '目标、推荐、生成与重试': runExamStudy,
    '真题词汇与导入': runPaperReturn,
    '本轮错词': runMistakeReturn,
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

  testWidgets('未绑定写权限时，近期难词即使没有原句也能带回选词', (t) async {
    await openBook(t, VocabularyFixture(), mode: 'fixture');
    await hit(t, find.text('近期难词'));
    await hit(
      t,
      find.descendant(
        of: find.byKey(const ValueKey('vocab-unlisted')),
        matching: find.byType(Checkbox),
      ),
    );
    await hit(t, find.text('带回选词'));
    expect(
      find.byKey(const ValueKey('selected-word-unlisted')),
      findsOneWidget,
    );
  });

  testWidgets('闪练仅回填本轮错词的词头', (t) async {
    await openBook(t, VocabularyFixture());
    Future<void> tap(String text) => hit(t, find.text(text));
    await hit(t, find.byTooltip('收藏 recall 和原句'));
    await tap('已收藏');
    await tap('选入前 2 词');
    await tap('原句复练 · 2');
    await tap('art');
    await tap('下一题');
    await tap('art');
    await tap('提交闪练');
    await tap('错词带回选词');
    expect(find.byKey(const ValueKey('selected-word-recall')), findsOneWidget);
    expect(find.byKey(const ValueKey('selected-word-art')), findsNothing);
  });

  testWidgets('考试生成断网后重进，只查询原编号', (t) async {
    final api = FakeGenerationApi()
      ..lookupError = ApiException('离线', isNetwork: true);
    final drafts = MemoryStudyDraftStore();
    await loadGenerationDesk(t, api, store: drafts);
    Future<void> tap(String text) => hit(t, find.text(text));
    await tap('AI 生成');
    await tap('四级英语阅读');
    await tap('生成短文');
    final request = api.starts.single;
    await t.pump(const Duration(seconds: 12));
    await t.pumpAndSettle();
    expect(drafts.readGeneration(generationScope)?.style, '四级英语阅读');
    await t.pumpWidget(const SizedBox.shrink());
    api.lookupError = null;
    await loadGenerationDesk(t, api, store: drafts);
    expect(api.starts, hasLength(1));
    expect(api.lookups, isNotEmpty);
    expect(api.lookups, everyElement(request.id));
  });

  testWidgets('跨账号回填隔离，旧页面回调失效且保留原账号草稿', (t) async {
    final auth = buildController(api: FakeAuthApi()..loggedIn = true);
    final drafts = MemoryStudyDraftStore();
    await t.pumpWidget(buildApp(controller: auth, drafts: drafts));
    await t.pumpAndSettle();
    final send = t
        .element(find.text('今日学习'))
        .getInheritedWidgetOfExactType<LearningScope>()!
        .returnWords!;
    send(const [VocabularyEntry(word: 'recall')], exam: 'cet6');
    await t.pumpAndSettle();
    expect(find.text('六级词表'), findsOneWidget);
    await auth.logout();
    await t.pumpAndSettle();
    await auth.login(email: 'second@example.com', password: 'test');
    await t.pumpAndSettle();
    send(const [VocabularyEntry(word: 'campus')], exam: 'cet6');
    await t.pumpAndSettle();
    expect(find.text('已选 0 / 30'), findsOneWidget);
    expect(find.text('备考词表'), findsOneWidget);
    expect((await drafts.readSelection(generationScope)).single.word, 'recall');
  });

  test('四个方向对应三种协议，覆盖按词头精确去重', () {
    expect(ExamTarget.forGoal('日常英语'), isNull);
    expect(ExamTarget.values.map((t) => t.style), [
      '四级英语阅读',
      '六级英语阅读',
      '考研英语阅读',
      '考研英语阅读',
    ]);
    expect(index.pool('ky'), same(index.pool(ExamTarget.postgraduate2.pool)));
    expect(index.pool('cet4'), contains('art'));
    expect(index.pool('cet6'), isNot(contains('art')));
    final list = ExamSelection(index, ExamTarget.cet4, [
      (word: 'Recall', level: 'mastered', due: false),
      (word: 'recall', level: 'learning', due: true),
      (word: 'recalling', level: 'mastered', due: false),
    ]);
    expect(list.coverage, (practiced: 1, mastered: 1));
    expect(ExamSelection(index, ExamTarget.cet4, null).coverage, isNull);
  });

  test('推荐优先级、近期降权或跳过、排除已选、随机补足余量', () async {
    final list = ExamSelection(
      index,
      ExamTarget.cet6,
      (await ExamStudyFixture().reviews()).mastery,
    );
    const today = [
      StudyItem(vocId: '1', spelling: 'Test', firstResponse: 'VAGUE'),
      StudyItem(vocId: '2', spelling: 'Recall', firstResponse: 'FORGET'),
      StudyItem(vocId: '3', spelling: 'SKETCH', firstResponse: 'FORGET'),
      StudyItem(vocId: '4', spelling: 'art', firstResponse: 'FORGET'),
    ];
    expect(list.suggest(today, {}, {'recall'}, false), [
      'sketch',
      'test',
      'campus',
      'recall',
    ]);
    expect(list.suggest(today, {'test'}, {'recall'}, true), [
      'sketch',
      'campus',
    ]);
    final used = list.pool.take(29).toSet();
    final tail = list.pool.last;
    expect(
      list.draw(used, list.pool.skip(29).take(list.pool.length - 30).toSet()),
      [tail],
    );
    expect(list.draw({...used, tail}, {}), isEmpty);
    expect(list.suggest(today, used, {}, false), hasLength(1));
  });

  test('整组回填超限或非法时不改草稿，同词保留原释义', () async {
    final store = MemoryStudyDraftStore();
    final desk = StudyDeskController(
      api: FakeStudyApi(),
      drafts: store,
      scope: 'a',
      connected: false,
    );
    addTearDown(desk.dispose);
    await desk.init();
    final words = index.pool('cet4').take(29).toList();
    desk.addEntries([
      for (final word in words) VocabularyEntry(word: word, meaning: '原释义'),
    ]);
    final saved = await store.readSelection('a');
    expect(desk.addWords(['land', 'recall']), isFalse);
    expect(desk.addWords(['land', 'no spaces']), isFalse);
    expect(await store.readSelection('a'), saved);
    expect(desk.addWords([words.first.toUpperCase(), 'land', 'Land']), isTrue);
    expect(desk.selected.first.meaning, '原释义');
    expect(desk.selectedCount, 30);
  });

  test('自选挖空保留判分词形，回填使用词头', () {
    final story = Story.fromJson({
      'id': 'entry',
      'source': 'ai',
      'story': {
        'title': 'Sky',
        'paragraphs': [
          {'en': 'They landed.'},
        ],
        'vocabulary': [
          {
            'word': 'land',
            'forms': ['landed'],
            'meaning': '降落',
          },
        ],
      },
    }).withBlanks([2]);
    expect(story.vocabulary.single.word, 'landed');
    expect(story.practiceTarget(1).word, 'land');
  });

  testWidgets('复习接口不可用时仍可搜词、移除和随机抽取', (t) async {
    await t.pumpWidget(
      buildApp(
        controller: buildController(api: FakeAuthApi()..loggedIn = true),
        studyApi: _Offline(),
      ),
    );
    await t.pumpAndSettle();
    await hit(t, find.byKey(const ValueKey('exam-picker')));
    expect(find.text('重新加载掌握进度'), findsOneWidget);
    await t.enterText(find.byType(TextField), 'RECALL');
    await t.pumpAndSettle();
    final word = find.byKey(const ValueKey('exam-word-recall'));
    await hit(t, word);
    expect(find.text('完成选词 · 1 / 30'), findsOneWidget);
    await hit(t, word);
    await hit(t, find.text('随机抽 10 词'));
    await hit(t, find.text('完成选词 · 10 / 30'));
    expect(find.text('已选 10 / 30'), findsOneWidget);
  });
}

class _Offline extends FakeStudyApi {
  @override
  Future<Never> reviews() async => throw StateError('offline');
}
