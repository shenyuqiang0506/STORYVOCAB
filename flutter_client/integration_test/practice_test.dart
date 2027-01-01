import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';
import 'package:storyvocab_flutter/features/mobile/mobile_tools.dart';
import 'package:storyvocab_flutter/features/mobile/offline_library.dart';
import 'package:storyvocab_flutter/features/story/story.dart';

import '../test/support/p13_flow.dart';
import '../test/support/p14_flow.dart';
import '../test/support/exam_study_flow.dart';
import '../test/support/reading_p9_flow.dart';
import '../test/support/vocabulary_flow.dart';
import '../test/support/batch_flow.dart';
import '../test/support/today_flow.dart';
import '../test/support/exam_flow.dart';
import '../test/support/learning_flow.dart';
import '../test/support/mobile_flow.dart';
import '../test/support/account_flow.dart';
import '../test/support/account_management_flow.dart';
import '../test/support/practice_flow.dart';
import '../test/support/practice_history_flow.dart';
import '../test/support/generation_flow.dart';

void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();
  testWidgets('考试分级阅读与最近短文', runGradedReading);
  testWidgets('清单批量移出确认与十词复练', runQueueBatch);
  testWidgets('专项目标、独立重试与个人短文', runTraining);
  testWidgets('真题词频筛选与批量选词', runFrequency);
  testWidgets('断网、失效和切换账号', runSessionBoundary);
  testWidgets('提醒拒绝后返回学习', runDeniedReminder);
  testWidgets('逐句自译、续写和反馈更新', runTranslation);
  testWidgets('学习报告与更新记录', runReport);
  testWidgets('轮次对比、仅重做错题和恢复作答', runRoundHistory);
  testWidgets('单篇删除确认和自选挖空续答', runStoryRemoval);
  testWidgets('备考目标、分级阅读、推荐和取消重试', runExamStudy);
  testWidgets('备考真题带词和无 AI 导入', runPaperReturn);
  testWidgets('备考练习错词回到首页', runMistakeReturn);
  testWidgets('学习目标冲突、今日进度与难词复练', runTodayFlow);
  testWidgets('读取系统提醒并在本机重新打开离线副本', (tester) async {
    final minutes = await MobileTools.reminder();
    expect(minutes, anyOf(isNull, inInclusiveRange(0, 1439)));
    final books = OfflineLibrary(
      readPosition: (_) async => throw StateError('离线请求'),
      writePosition: (_, _) async => throw StateError('离线写入'),
    );
    const tag = 'integration-only-offline';
    try {
      await books.bind(tag, online: false);
      final story = Story.fromJson(LearningFixture.article);
      await books.save(story, story.reading.lines);
      await books.record('entry', 4700);
      await books.bind(tag, online: false);
      expect(books.open('entry').reading.position, 4700);
      expect(books.open('entry').reading.lines, story.reading.lines);
      expect(books.pending, 1);
    } finally {
      await books.clear();
    }
  });
  testWidgets('墨墨更换、解绑、修改密码和清空历史', runManagementFlow);
  testWidgets('旧账号绑定邮箱与口令重置', runRecoveryFlow);
  testWidgets('手动校对导入、原句听写与切换目标词', runMobileFlow);
  testWidgets('考试限时续答、解析与错题复练', runExamFlow);
  testWidgets('私密卷草稿与真题词汇清单', runPrivateFlow);
  testWidgets('词典查词、墨墨记录、跨篇定位和保留筛选', runDictionaryFlow);
  testWidgets('词库收藏、原句复练、只练错词和近期难词', runVocabularyFlow);
  testWidgets('外刊阅读理解与错题订正', runReadingQuiz);
  testWidgets('外刊选词、挖空与原句检索', runReadingWords);
  testWidgets('每日外刊、原句收藏、复练和报告', runReadingFlow);
  testWidgets('墨墨写入预览和只读核对', runMemoFlow);
  testWidgets('批量复习选词与近期词手动补选', runBatchFlow);
  testWidgets('我的、历史翻页、继续练习和退出', runAccountFlow);
  testWidgets('设置、取消、重新生成并进入精读', runGenerationFlow);
  testWidgets('从选词到评分、重练和历史重开', runPracticeFlow);
}
