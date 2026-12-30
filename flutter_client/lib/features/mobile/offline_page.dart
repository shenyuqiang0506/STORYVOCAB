import 'package:material_ui/material_ui.dart';

import '../learning/learning_scope.dart';
import '../story/story_page.dart';
import 'offline_library.dart';

class OfflinePage extends StatelessWidget {
  const OfflinePage(this.library, {super.key});
  final OfflineLibrary library;

  Future<void> _remove(BuildContext context, String id) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('移除离线副本？'),
        content: library.isPending(id) ? const Text('尚未同步的阅读位置也会被删除。') : null,
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx),
            child: const Text('取消'),
          ),
          TextButton(
            onPressed: () => Navigator.pop(ctx, true),
            child: const Text('移除'),
          ),
        ],
      ),
    );
    if (ok != true) return;
    try {
      await library.remove(id);
    } catch (_) {
      if (context.mounted) notifyLearner(context, '没有移除成功，请重试。');
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: const Text('离线阅读')),
    body: SafeArea(
      child: ListenableBuilder(
        listenable: library,
        builder: (context, _) {
          final books = library.list;
          if (books.isEmpty) {
            return const Center(child: Text('在精读页点下载，保存离线副本。'));
          }
          return Column(
            children: [
              if (library.pending > 0)
                ListTile(
                  leading: const Icon(Icons.cloud_off_outlined),
                  title: Text('${library.pending} 篇进度待同步'),
                  trailing: library.online
                      ? TextButton(
                          onPressed: library.syncing ? null : library.sync,
                          child: Text(library.syncing ? '同步中' : '同步'),
                        )
                      : null,
                ),
              Expanded(
                child: ListView.separated(
                  itemCount: books.length,
                  separatorBuilder: (_, _) =>
                      const Divider(indent: 18, endIndent: 18),
                  itemBuilder: (context, i) {
                    final book = books[i];
                    return ListTile(
                      contentPadding: const EdgeInsets.symmetric(
                        vertical: 8,
                        horizontal: 20,
                      ),
                      title: Text(book.title),
                      subtitle: Text(book.caption),
                      trailing: IconButton(
                        tooltip: '移除离线副本',
                        onPressed: () => _remove(context, book.id),
                        icon: const Icon(Icons.delete_outline),
                      ),
                      onTap: () {
                        if (!library.contains(book.id)) return;
                        final story = library.open(book.id);
                        Navigator.push<void>(
                          context,
                          MaterialPageRoute(
                            builder: (_) => StoryPage.offline(story: story),
                          ),
                        );
                      },
                    );
                  },
                ),
              ),
            ],
          );
        },
      ),
    ),
  );
}
