import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:storyvocab_flutter/app/theme.dart';
import 'package:storyvocab_flutter/core/models/vocabulary.dart';
import 'package:storyvocab_flutter/core/network/api_exception.dart';
import 'package:storyvocab_flutter/core/storage/study_draft_store.dart';
import 'package:storyvocab_flutter/features/importing/import_page.dart';

import 'support/fakes.dart';

Widget _wrapImport({
  required MemoryStudyDraftStore drafts,
  FakeStoryApi? storyApi,
  List<VocabularyEntry>? selection,
}) {
  return MaterialApp(
    theme: AppTheme.light(),
    home: ImportPage(
      selection:
          selection ??
          const [VocabularyEntry(word: 'art'), VocabularyEntry(word: 'recall')],
      scope: 'scope',
      storyApi: storyApi ?? FakeStoryApi(),
      drafts: drafts,
    ),
  );
}

void main() {
  testWidgets('过长和超段数时能看到错误，修正后服务不可用仍保存本机内容', (tester) async {
    final api = FakeStoryApi()
      ..importError = ApiException('服务暂不可用，请稍后重试。', status: 503);
    final drafts = MemoryStudyDraftStore();
    await tester.pumpWidget(_wrapImport(drafts: drafts, storyApi: api));
    await tester.pumpAndSettle();
    final en = find.byKey(const ValueKey('import-en'));
    for (final (input, error) in [
      ('a' * 5001, '英文段落单段最多 5000 个字符。'),
      (List.filled(31, 'Art.').join('\n\n'), '英文原文最多 30 段。'),
      ('I recall the art.', '服务暂不可用，请稍后重试。'),
    ]) {
      await tester.enterText(en, input);
      await tester.tap(find.byKey(const ValueKey('import-submit')));
      await tester.pumpAndSettle();
      expect(find.text(error).hitTestable(), findsOneWidget);
      expect(tester.widget<TextField>(en).controller?.text, input);
    }
    expect(api.importCount, 1);
    expect(drafts.importDrafts['scope']?.english, 'I recall the art.');
  });

  testWidgets('恢复草稿、编辑释义并提交导入', (tester) async {
    final drafts = MemoryStudyDraftStore(
      importDrafts: {
        'scope': const ImportDraft(
          title: 'Saturday',
          english: 'Art helps me recall a quiet Saturday.',
          chinese: '艺术帮我回想起一个安静的周六。',
          vocabulary: [
            VocabularyEntry(word: 'art', meaning: '艺术'),
            VocabularyEntry(word: 'recall', meaning: '回想起'),
          ],
        ),
      },
    );
    final storyApi = FakeStoryApi();
    await tester.pumpWidget(_wrapImport(drafts: drafts, storyApi: storyApi));
    await tester.pumpAndSettle();

    final titleField = tester.widget<TextField>(
      find.byKey(const ValueKey('import-title')),
    );
    final enField = tester.widget<TextField>(
      find.byKey(const ValueKey('import-en')),
    );
    final zhField = tester.widget<TextField>(
      find.byKey(const ValueKey('import-zh')),
    );
    expect(titleField.controller!.text, 'Saturday');
    expect(enField.controller!.text, 'Art helps me recall a quiet Saturday.');
    expect(zhField.controller!.text, '艺术帮我回想起一个安静的周六。');
    expect(
      tester
          .widget<TextField>(find.byKey(const ValueKey('import-meaning-art')))
          .controller!
          .text,
      '艺术',
    );

    await tester.enterText(
      find.byKey(const ValueKey('import-meaning-recall')),
      '回想',
    );
    await tester.pump();
    await tester.tap(find.byKey(const ValueKey('import-submit')));
    await tester.pumpAndSettle();

    expect(storyApi.importCount, 1);
    expect(storyApi.lastTitle, 'Saturday');
    expect(storyApi.lastEn, ['Art helps me recall a quiet Saturday.']);
    expect(storyApi.lastZh, ['艺术帮我回想起一个安静的周六。']);
    expect(storyApi.lastVocabulary, const [
      VocabularyEntry(word: 'art', meaning: '艺术'),
      VocabularyEntry(word: 'recall', meaning: '回想'),
    ]);
    expect(find.text('The Saturday Sketch'), findsOneWidget);
    expect(find.text('开始挖空练习'), findsOneWidget);
    expect(drafts.importDrafts['scope'], isNull);
    expect(drafts.selections['scope'], storyApi.lastVocabulary);
  });

  testWidgets('空英文校验失败且不发请求', (tester) async {
    final drafts = MemoryStudyDraftStore();
    final storyApi = FakeStoryApi();
    await tester.pumpWidget(_wrapImport(drafts: drafts, storyApi: storyApi));
    await tester.pumpAndSettle();

    await tester.tap(find.byKey(const ValueKey('import-submit')));
    await tester.pump();

    expect(
      tester.widget<Text>(find.byKey(const ValueKey('import-error'))).data,
      '请粘贴英文原文。',
    );
    expect(storyApi.importCount, 0);
  });

  testWidgets('服务端缺词错误回显并保留输入', (tester) async {
    final drafts = MemoryStudyDraftStore();
    final storyApi = FakeStoryApi()
      ..importError = ApiException(
        '英文原文缺少目标词 recall。',
        code: 'invalid_input',
        status: 400,
        details: {
          'missing': ['recall'],
        },
      );
    await tester.pumpWidget(_wrapImport(drafts: drafts, storyApi: storyApi));
    await tester.pumpAndSettle();

    await tester.enterText(
      find.byKey(const ValueKey('import-en')),
      'Art is a quiet subject.',
    );
    await tester.tap(find.byKey(const ValueKey('import-submit')));
    await tester.pumpAndSettle();

    expect(storyApi.importCount, 1);
    expect(find.text('英文原文缺少目标词 recall。'), findsOneWidget);
    expect(
      tester
          .widget<TextField>(find.byKey(const ValueKey('import-en')))
          .controller!
          .text,
      'Art is a quiet subject.',
    );
  });

  testWidgets('输入自动保存草稿，重建页面后可恢复', (tester) async {
    final drafts = MemoryStudyDraftStore();
    await tester.pumpWidget(_wrapImport(drafts: drafts));
    await tester.pumpAndSettle();

    await tester.enterText(
      find.byKey(const ValueKey('import-title')),
      'My title',
    );
    await tester.enterText(
      find.byKey(const ValueKey('import-en')),
      'Art and recall.\n\nAnother paragraph.',
    );
    await tester.enterText(find.byKey(const ValueKey('import-zh')), '艺术与回想。');
    await tester.enterText(
      find.byKey(const ValueKey('import-meaning-recall')),
      '回想',
    );
    await tester.pump(const Duration(milliseconds: 500));

    expect(drafts.importDrafts['scope']?.title, 'My title');
    expect(
      drafts.importDrafts['scope']?.english,
      contains('Another paragraph.'),
    );
    expect(drafts.selections['scope']?.last.meaning, '回想');

    await tester.pumpWidget(const SizedBox());
    await tester.pump();
    await tester.pumpWidget(_wrapImport(drafts: drafts));
    await tester.pumpAndSettle();

    expect(
      tester
          .widget<TextField>(find.byKey(const ValueKey('import-title')))
          .controller!
          .text,
      'My title',
    );
    expect(
      tester
          .widget<TextField>(find.byKey(const ValueKey('import-en')))
          .controller!
          .text,
      contains('Another paragraph.'),
    );
    expect(
      tester
          .widget<TextField>(
            find.byKey(const ValueKey('import-meaning-recall')),
          )
          .controller!
          .text,
      '回想',
    );
  });

  testWidgets('清空草稿后字段与草稿清空但保留选词', (tester) async {
    final drafts = MemoryStudyDraftStore(
      importDrafts: {
        'scope': const ImportDraft(
          title: 'Draft',
          english: 'Art helps me recall.',
          vocabulary: [
            VocabularyEntry(word: 'art', meaning: '艺术'),
            VocabularyEntry(word: 'recall', meaning: '回想'),
          ],
        ),
      },
    );
    await tester.pumpWidget(_wrapImport(drafts: drafts));
    await tester.pumpAndSettle();

    await tester.tap(find.byKey(const ValueKey('import-clear-draft')));
    await tester.pumpAndSettle();
    expect(find.text('清空草稿？'), findsOneWidget);
    await tester.tap(find.byKey(const ValueKey('clear-draft-confirm')));
    await tester.pumpAndSettle();

    expect(
      tester
          .widget<TextField>(find.byKey(const ValueKey('import-title')))
          .controller!
          .text,
      isEmpty,
    );
    expect(
      tester
          .widget<TextField>(find.byKey(const ValueKey('import-en')))
          .controller!
          .text,
      isEmpty,
    );
    expect(drafts.importDrafts['scope'], isNull);
    expect(drafts.selections['scope']?.map((entry) => entry.word), [
      'art',
      'recall',
    ]);
  });
}
