import 'package:material_ui/material_ui.dart';
import 'package:package_info_plus/package_info_plus.dart';
import 'package:shared_preferences/shared_preferences.dart';

class UpdateLog {
  UpdateLog(this._prefs) : unread = _prefs?.getString(_key) != _latest;
  static const _key = 'storyvocab.updates.seen';
  static const _latest = 'translation-report';
  final SharedPreferences? _prefs;
  bool unread;

  Future<bool> markSeen() async {
    unread = false;
    try {
      return await _prefs?.setString(_key, _latest) ?? true;
    } catch (_) {
      return false;
    }
  }
}

class UpdatesPage extends StatelessWidget {
  const UpdatesPage({
    super.key,
    required this.announcement,
    required this.version,
  });
  final String? announcement;
  final Future<PackageInfo> version;
  static const _recent = [
    (Icons.translate, '逐句自译', '在「阅读」打开写作翻译，选择最近练习或导入双语短文。写完一句，再揭示译文。译稿只保存在本机。'),
    (Icons.bar_chart_outlined, '学习报告', '在「我的」查看近 30 天的首次反馈、难词和累计掌握度。'),
    (Icons.outlined_flag, '短文反馈', '在短文或自译页标记译文、词义和答案问题。同一篇的同类反馈可以更新。'),
  ];
  static const _history = [
    ('练习记录', '查看历次作答，比较两轮成绩，重练错题。'),
    ('备考练习', '按备考目标选词，带入短文生成，查看词表覆盖。'),
    ('词库与词典', '管理个人词库，查词义、例句和学习记录。'),
    ('外刊精读', '收藏文章，逐句对照，把选中的词带回学习台。'),
    ('今日学习', '查看墨墨进度和待复习词，设置学习目标。'),
    ('账号与墨墨', '管理账号、绑定墨墨和清除本机数据。'),
  ];

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context).textTheme;
    return Scaffold(
      appBar: AppBar(title: const Text('更新记录')),
      body: SafeArea(
        child: SingleChildScrollView(
          padding: const EdgeInsets.fromLTRB(24, 12, 24, 32),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              if (announcement?.isNotEmpty == true) ...[
                Text('公告', style: theme.titleMedium),
                const SizedBox(height: 8),
                Text(announcement!),
                const SizedBox(height: 28),
              ],
              FutureBuilder<PackageInfo>(
                future: version,
                builder: (context, snapshot) {
                  final info = snapshot.data;
                  return Text(
                    info == null
                        ? '本次更新'
                        : '当前版本 ${info.version} (${info.buildNumber})',
                    style: theme.titleLarge,
                  );
                },
              ),
              for (final (icon, title, content) in _recent)
                Padding(
                  padding: const EdgeInsets.only(top: 22),
                  child: Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Icon(icon),
                      const SizedBox(width: 14),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(title, style: theme.titleMedium),
                            const SizedBox(height: 5),
                            Text(content, style: theme.bodyMedium),
                          ],
                        ),
                      ),
                    ],
                  ),
                ),
              const SizedBox(height: 34),
              Text('以往更新', style: theme.titleLarge),
              const SizedBox(height: 12),
              for (final (title, content) in _history)
                ExpansionTile(
                  tilePadding: EdgeInsets.zero,
                  title: Text(title),
                  expandedAlignment: Alignment.centerLeft,
                  childrenPadding: const EdgeInsets.only(bottom: 16),
                  children: [Text(content)],
                ),
            ],
          ),
        ),
      ),
    );
  }
}
