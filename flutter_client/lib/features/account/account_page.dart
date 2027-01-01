import 'package:material_ui/material_ui.dart';
import 'package:package_info_plus/package_info_plus.dart';

import '../../app/theme.dart';
import '../../core/models/exam_target.dart';
import '../../core/models/session.dart';
import '../../core/storage/study_draft_store.dart';
import '../auth/auth_controller.dart';
import '../exams/exam_settings_page.dart';
import '../learning/learning_scope.dart';
import '../learning/report_page.dart';
import '../mobile/reminder_page.dart';
import '../study/data/study_api.dart';
import 'data_page.dart';
import 'maimemo_page.dart';
import 'updates_page.dart';

class AccountPage extends StatefulWidget {
  const AccountPage({
    super.key,
    required this.auth,
    required this.study,
    required this.updates,
    required this.drafts,
    required this.scope,
    required this.onHistory,
    required this.onCleared,
    this.underTabs = false,
  });

  final AuthController auth;
  final StudyApi study;
  final UpdateLog updates;
  final bool underTabs;
  final StudyDraftStore drafts;
  final String scope;
  final VoidCallback onHistory;
  final void Function({required bool cloud}) onCleared;

  @override
  State<AccountPage> createState() => _AccountPageState();
}

class _AccountPageState extends State<AccountPage> {
  late final _version = PackageInfo.fromPlatform();
  bool _confirming = false;

  Future<void> _logout() async {
    if (_confirming || widget.auth.signingOut) return;
    _confirming = true;
    try {
      final clear = await showDialog<bool>(
        context: context,
        builder: (_) => const _LogoutDialog(),
      );
      if (!mounted || clear == null) return;
      final drafts = widget.drafts;
      final scope = widget.scope;
      await widget.auth.logout(
        clearDrafts: clear ? () => drafts.clearAccountDrafts(scope) : null,
      );
    } catch (_) {
      if (mounted) {
        ScaffoldMessenger.of(context)
            .showSnackBar(const SnackBar(content: Text('未能清除本机登录凭据，请重试。')));
      }
    } finally {
      _confirming = false;
    }
  }

  @override
  Widget build(BuildContext context) {
    final session = widget.auth.session;
    if (session == null) return const SizedBox.shrink();
    final theme = Theme.of(context).textTheme;
    final announcement = session.announcement?.trim();
    return SafeArea(
      bottom: false,
      child: Align(
        alignment: Alignment.topCenter,
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 640),
          child: SingleChildScrollView(
            padding: EdgeInsets.fromLTRB(
              24,
              28,
              24,
              28 +
                  (widget.underTabs ? MediaQuery.paddingOf(context).bottom : 0),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Semantics(
                  header: true,
                  child: Text(session.email ?? '', style: theme.headlineMedium),
                ),
                const SizedBox(height: 4),
                Semantics(
                  label: '墨墨连接',
                  button: true,
                  child: InkWell(
                    onTap: () => Navigator.push<void>(
                      context,
                      MaterialPageRoute(
                        builder: (_) => MaimemoPage(auth: widget.auth),
                      ),
                    ),
                    child: Padding(
                      padding: const EdgeInsets.symmetric(vertical: 12),
                      child: _Connection(session: session),
                    ),
                  ),
                ),
                const SizedBox(height: 20),
                Material(
                  color: AppColors.green,
                  borderRadius: BorderRadius.circular(10),
                  clipBehavior: Clip.antiAlias,
                  child: ListTile(
                    onTap: widget.onHistory,
                    contentPadding: const EdgeInsets.symmetric(
                      horizontal: 18,
                      vertical: 10,
                    ),
                    leading: const Icon(Icons.history, color: AppColors.paper),
                    title: Text(
                      '练习历史',
                      style: theme.titleMedium?.copyWith(
                        color: AppColors.paper,
                      ),
                    ),
                    trailing: const Icon(
                      Icons.chevron_right,
                      color: AppColors.paper,
                    ),
                  ),
                ),
                const SizedBox(height: 8),
                ListTile(
                  onTap: () => Navigator.push<void>(
                    context,
                    MaterialPageRoute(
                      builder: (_) => ReportPage(
                        study: widget.study,
                        connected: session.connected,
                        target: ExamTarget.forGoal(session.goal?.exam),
                      ),
                    ),
                  ),
                  leading: const Icon(Icons.bar_chart_outlined),
                  title: const Text('学习报告'),
                  trailing: const Icon(Icons.chevron_right),
                ),
                ListTile(
                  onTap: () => Navigator.push<void>(
                    context,
                    MaterialPageRoute(builder: (_) => const ReminderPage()),
                  ),
                  leading: const Icon(Icons.notifications_none),
                  title: const Text('学习提醒'),
                  trailing: const Icon(Icons.chevron_right),
                ),
                ListTile(
                  onTap: () => ExamSettingsPage.open(context),
                  leading: const Icon(Icons.tune),
                  title: const Text('答题设置'),
                  trailing: const Icon(Icons.chevron_right),
                ),
                ListTile(
                  onTap: () => Navigator.push<void>(
                    context,
                    MaterialPageRoute(
                      builder: (_) => DataPage(
                        auth: widget.auth,
                        drafts: widget.drafts,
                        scope: widget.scope,
                        onCleared: widget.onCleared,
                      ),
                    ),
                  ),
                  leading: const Icon(Icons.manage_accounts_outlined),
                  title: const Text('账号与数据'),
                  trailing: const Icon(Icons.chevron_right),
                ),
                ListTile(
                  leading: const Icon(Icons.new_releases_outlined),
                  title: const Text('更新记录'),
                  trailing: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      if (widget.updates.unread)
                        Text(
                          '新功能',
                          style: theme.bodySmall?.copyWith(
                            color: AppColors.green,
                          ),
                        ),
                      const Icon(Icons.chevron_right),
                    ],
                  ),
                  onTap: () async {
                    Navigator.push<void>(
                      context,
                      MaterialPageRoute(
                        builder: (_) => UpdatesPage(
                          announcement: announcement,
                          version: _version,
                        ),
                      ),
                    );
                    if (!widget.updates.unread) return;
                    final saved = await widget.updates.markSeen();
                    if (!mounted) return;
                    setState(() {});
                    if (!saved) notifyLearner(this.context, '未能保存已读状态。');
                  },
                ),
                if (announcement != null && announcement.isNotEmpty) ...[
                  const SizedBox(height: 32),
                  Text('公告', style: theme.titleMedium),
                  const SizedBox(height: 8),
                  Text(announcement, style: theme.bodyMedium),
                ],
                const SizedBox(height: 32),
                const Divider(),
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: 18),
                  child: Wrap(
                    alignment: WrapAlignment.spaceBetween,
                    spacing: 12,
                    children: [
                      const Text('应用版本'),
                      FutureBuilder<PackageInfo>(
                        future: _version,
                        builder: (context, snapshot) {
                          final info = snapshot.data;
                          return Text(
                            info == null
                                ? (snapshot.hasError ? '暂时无法读取' : '…')
                                : '${info.version} (${info.buildNumber})',
                            key: const ValueKey('app-version'),
                            style: const TextStyle(color: AppColors.muted),
                          );
                        },
                      ),
                    ],
                  ),
                ),
                const Divider(),
                const SizedBox(height: 24),
                TextButton(
                  onPressed: widget.auth.signingOut ? null : _logout,
                  style: TextButton.styleFrom(foregroundColor: AppColors.red),
                  child: Text(widget.auth.signingOut ? '正在退出…' : '退出登录'),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _Connection extends StatelessWidget {
  const _Connection({required this.session});
  final Session session;
  @override
  Widget build(BuildContext context) {
    final label = switch (session.mode) {
      'oidc' => '墨墨已连接 · 授权登录',
      'token' => '墨墨已连接 · Token',
      'fixture' => '墨墨样例模式',
      'email' || null => '邮箱登录 · 未连接墨墨',
      _ => '墨墨连接状态未知',
    };
    return Row(
      children: [
        Icon(
          session.connected ? Icons.link : Icons.link_off,
          color: AppColors.muted,
          size: 20,
        ),
        const SizedBox(width: 8),
        Expanded(
          child: Text(label, style: const TextStyle(color: AppColors.muted)),
        ),
        const Icon(Icons.chevron_right, color: AppColors.muted),
      ],
    );
  }
}

class _LogoutDialog extends StatefulWidget {
  const _LogoutDialog();
  @override
  State<_LogoutDialog> createState() => _LogoutDialogState();
}

class _LogoutDialogState extends State<_LogoutDialog> {
  bool _clear = false;

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
      insetPadding: const EdgeInsets.symmetric(horizontal: 20, vertical: 24),
      scrollable: true,
      title: const Text('退出登录？'),
      content: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const Text('已保存的短文和成绩会保留在账号中。'),
          if (LearningScope.maybeOf(context)?.library case final library?
              when library.list.isNotEmpty)
            Padding(
              padding: const EdgeInsets.only(top: 8),
              child: Text(
                library.pending > 0
                    ? '本机离线副本会被移除，${library.pending} 篇进度尚未同步。'
                    : '本机离线副本会被移除。',
              ),
            ),
          const SizedBox(height: 10),
          CheckboxListTile(
            contentPadding: EdgeInsets.zero,
            value: _clear,
            controlAffinity: ListTileControlAffinity.leading,
            title: const Text('清除本机草稿'),
            subtitle: const Text('包括此账号的选词、导入、生成进度和未交卷答案。'),
            onChanged: (value) => setState(() => _clear = value ?? false),
          ),
        ],
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: const Text('取消'),
        ),
        TextButton(
          onPressed: () => Navigator.pop(context, _clear),
          style: TextButton.styleFrom(foregroundColor: AppColors.red),
          child: const Text('确认退出'),
        ),
      ],
    );
  }
}
