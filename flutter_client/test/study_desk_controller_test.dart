import 'package:flutter_test/flutter_test.dart';
import 'package:storyvocab_flutter/core/models/vocabulary.dart';
import 'package:storyvocab_flutter/core/network/api_exception.dart';
import 'package:storyvocab_flutter/core/storage/study_draft_store.dart';
import 'package:storyvocab_flutter/features/study/data/study_models.dart';
import 'package:storyvocab_flutter/features/study/study_desk_controller.dart';

import 'support/fakes.dart';

const _thirtyWords = [
  'art',
  'recall',
  'quiet',
  'story',
  'reader',
  'light',
  'morning',
  'window',
  'page',
  'word',
  'book',
  'study',
  'learn',
  'memory',
  'focus',
  'write',
  'read',
  'speak',
  'listen',
  'think',
  'travel',
  'campus',
  'market',
  'flower',
  'rain',
  'sound',
  'music',
  'paper',
  'pencil',
  'table',
];

StudyDeskController _desk({
  FakeStudyApi? api,
  MemoryStudyDraftStore? drafts,
  bool connected = true,
}) {
  return StudyDeskController(
    api: api ?? FakeStudyApi(snapshot: connectedSnapshot()),
    drafts: drafts ?? MemoryStudyDraftStore(),
    scope: 'scope',
    connected: connected,
  );
}

void main() {
  test('跨日刷新失败时不回填旧请求，保留用户已选目标词', () async {
    final api = FakeStudyApi(snapshot: connectedSnapshot());
    final desk = _desk(api: api);
    await desk.init();
    desk.addManual('library');
    final yesterday = desk.syncToday();
    api.fetchError = ApiException('当天数据暂不可用');
    await desk.startNewDay();
    await yesterday;
    expect(desk.snapshot, isNull);
    expect(desk.loadError, '当天数据暂不可用');
    expect(desk.selectedKeys, {'library'});
    api.fetchError = null;
    api.snapshot = const StudySnapshot(studyDate: '2026-12-29');
    await desk.loadToday();
    expect(desk.snapshot?.studyDate, '2026-12-29');
    expect(desk.loadError, isNull);
    desk.dispose();
  });
  test('全部筛选中先去重再截取，排除已选项并保留释义，近期词可手动加入', () async {
    final drafts = MemoryStudyDraftStore(
      selections: {
        'scope': const [VocabularyEntry(word: 'art', meaning: '艺术')],
      },
    );
    final api = FakeStudyApi(
      snapshot: StudySnapshot(
        recentWords: const ['RECALL'],
        items: [
          const StudyItem(vocId: '0', spelling: 'ART', firstResponse: 'FORGET'),
          const StudyItem(
            vocId: '1',
            spelling: 'take off',
            firstResponse: 'FORGET',
          ),
          const StudyItem(
            vocId: '2',
            spelling: 'easy',
            firstResponse: 'FAMILIAR',
          ),
          for (final (i, word) in _thirtyWords.indexed)
            StudyItem(
              vocId: 'i$i',
              order: i + 3,
              spelling: word,
              firstResponse: i < 2 ? 'FORGET' : 'VAGUE',
            ),
        ],
      ),
    );
    final desk = _desk(api: api, drafts: drafts);
    await desk.init();
    desk.setFilter('all');
    expect(desk.batchAdditions(ReviewBatch.forgotten), ['recall']);
    expect(
      desk.batchAdditions(ReviewBatch.first15),
      _thirtyWords.sublist(1, 15),
    );
    desk.setSkipRecent(true);
    expect(desk.batchAdditions(ReviewBatch.forgotten), isEmpty);
    expect(
      desk.batchAdditions(ReviewBatch.first15),
      // 跳过 recall 后，已选的 art 仍占前 15 个中的一个位置。
      _thirtyWords.sublist(2, 16),
    );
    expect(desk.addWords(desk.batchAdditions(ReviewBatch.first30)), isTrue);
    expect(desk.selectedCount, 29);
    desk.toggleWord('recall');
    expect(desk.selectedCount, 30);
    expect(desk.selected.first.meaning, '艺术');
    expect(desk.selectedKeys, isNot(contains('easy')));
    expect(desk.batchAdditions(ReviewBatch.first30), isEmpty);
  });

  test('加载快照：按忘记→模糊排序，默认只显示需要复习的词', () async {
    final api = FakeStudyApi(
      snapshot: connectedSnapshot(
        items: const [
          StudyItem(
            vocId: '1',
            spelling: 'quiet',
            order: 1,
            firstResponse: 'FAMILIAR',
          ),
          StudyItem(
            vocId: '2',
            spelling: 'recall',
            order: 2,
            firstResponse: 'VAGUE',
          ),
          StudyItem(
            vocId: '3',
            spelling: 'art',
            order: 3,
            firstResponse: 'FORGET',
          ),
          StudyItem(vocId: '4', spelling: 'weird', order: 4),
        ],
      ),
    );
    final desk = _desk(api: api);
    await desk.init();

    expect(desk.loaded, isTrue);
    expect(desk.loadError, isNull);
    expect(desk.visibleItems.map((item) => item.spelling), ['art', 'recall']);

    desk.setFilter('all');
    expect(desk.visibleItems.map((item) => item.spelling), [
      'art',
      'recall',
      'quiet',
      'weird',
    ]);

    desk.setFilter('FORGET');
    expect(desk.visibleItems.map((item) => item.spelling), ['art']);

    desk.setFilter('VAGUE');
    expect(desk.visibleItems.map((item) => item.spelling), ['recall']);
  });

  test('选词：去重、非法词、取消与清空', () async {
    final drafts = MemoryStudyDraftStore();
    final desk = _desk(drafts: drafts);
    await desk.init();

    expect(desk.addWords(['art', 'recall', 'art']), isTrue);
    expect(desk.selected.map((entry) => entry.word), ['art', 'recall']);
    expect(desk.canImport, isTrue);

    expect(desk.addWords(['bad word']), isFalse);
    expect(desk.wordError, contains('须为单个英文词'));
    expect(desk.selected.length, 2);

    desk.toggleWord('art');
    expect(desk.selected.map((entry) => entry.word), ['recall']);
    expect(desk.canImport, isFalse);

    desk.toggleWord('art');
    expect(desk.selected.map((entry) => entry.word), ['recall', 'art']);

    await Future<void>.delayed(Duration.zero);
    expect(drafts.selections['scope'], isNotNull);

    desk.clearSelection();
    expect(desk.selected, isEmpty);
    await Future<void>.delayed(Duration.zero);
    expect(drafts.selections['scope'], isNull);
  });

  test('超过 30 词上限时保留原有选词并提示', () async {
    final desk = _desk();
    await desk.init();

    expect(desk.addWords(_thirtyWords), isTrue);
    expect(desk.selected.length, 30);

    expect(desk.addWords(['extra']), isFalse);
    expect(desk.wordError, '最多选择 30 个目标词。');
    expect(desk.selected.length, 30);

    desk.clearSelection();
    expect(desk.addWords(_thirtyWords.take(29)), isTrue);
    expect(desk.addWords(['extra', 'more']), isFalse);
    expect(desk.selected.length, 29);
    expect(desk.wordError, contains('最多选择 30 个目标词'));
  });

  test('手动输入按分隔符加入，空输入与非法词报错', () async {
    final desk = _desk();
    await desk.init();

    expect(desk.addManual('art, recall，quiet'), isTrue);
    expect(desk.selected.map((entry) => entry.word), [
      'art',
      'recall',
      'quiet',
    ]);

    expect(desk.addManual('   '), isFalse);
    expect(desk.wordError, '请输入英文单词。');

    expect(desk.addManual('bad1'), isFalse);
    expect(desk.wordError, contains('bad1'));
    expect(desk.selected.length, 3);
  });

  test('启动时从本地草稿恢复选词，过滤非法与重复项', () async {
    final drafts = MemoryStudyDraftStore(
      selections: {
        'scope': const [
          VocabularyEntry(word: 'art', meaning: '艺术'),
          VocabularyEntry(word: 'ART', meaning: '重复'),
          VocabularyEntry(word: 'bad word'),
          VocabularyEntry(word: 'recall', meaning: '回想'),
        ],
      },
    );
    final desk = _desk(drafts: drafts);
    await desk.init();

    expect(desk.selected.map((entry) => entry.word), ['art', 'recall']);
    expect(desk.selected.first.meaning, '艺术');
    expect(desk.canImport, isTrue);
  });

  test('同步失败保留旧快照并提示，重试可恢复', () async {
    final api = FakeStudyApi(
      snapshot: connectedSnapshot(
        items: const [
          StudyItem(
            vocId: '1',
            spelling: 'art',
            order: 1,
            firstResponse: 'FORGET',
          ),
        ],
      ),
    );
    final desk = _desk(api: api);
    await desk.init();
    expect(desk.visibleItems.map((item) => item.spelling), ['art']);

    api.snapshot = connectedSnapshot(
      items: const [
        StudyItem(
          vocId: '2',
          spelling: 'memory',
          order: 1,
          firstResponse: 'VAGUE',
        ),
      ],
    );
    await desk.syncToday();
    expect(api.syncCount, 1);
    expect(desk.syncError, isNull);
    expect(desk.visibleItems.map((item) => item.spelling), ['memory']);

    api.syncError = ApiException(
      '请先连接墨墨，或手动添加目标词。',
      code: 'maimemo_required',
      status: 401,
    );
    await desk.syncToday();
    expect(desk.syncError, '请先连接墨墨，或手动添加目标词。');
    expect(desk.visibleItems.map((item) => item.spelling), ['memory']);

    api.syncError = null;
    api.snapshot = connectedSnapshot(
      items: const [
        StudyItem(
          vocId: '3',
          spelling: 'quiet',
          order: 1,
          firstResponse: 'FORGET',
        ),
      ],
    );
    await desk.syncToday();
    expect(desk.syncError, isNull);
    expect(desk.visibleItems.map((item) => item.spelling), ['quiet']);
  });

  test('加载失败进入错误态，重试成功后清除错误', () async {
    final api = FakeStudyApi()
      ..fetchError = ApiException('无法连接词境服务，请稍后重试。', isNetwork: true);
    final desk = _desk(api: api);
    await desk.init();

    expect(desk.loadError, '无法连接词境服务，请稍后重试。');
    expect(desk.snapshot, isNull);
    expect(desk.loaded, isFalse);

    api.fetchError = null;
    api.snapshot = connectedSnapshot();
    await desk.loadToday();
    expect(desk.loadError, isNull);
    expect(desk.loaded, isTrue);
    expect(desk.visibleItems, isNotEmpty);
  });
}
