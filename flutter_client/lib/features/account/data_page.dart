import 'package:material_ui/material_ui.dart';

import '../../app/theme.dart';
import '../../core/network/api_exception.dart';
import '../../core/storage/study_draft_store.dart';
import '../auth/auth_controller.dart';
import '../learning/learning_scope.dart';
import 'account_form.dart';
import 'password_page.dart';

class DataPage extends StatefulWidget {
  const DataPage({
    super.key,
    required this.auth,
    required this.drafts,
    required this.scope,
    required this.onCleared,
  });

  final AuthController auth;
  final StudyDraftStore drafts;
  final String scope;
  final void Function({required bool cloud}) onCleared;

  @override
  State<DataPage> createState() => _DataPageState();
}

class _DataPageState extends State<DataPage> {
  bool _busy = false;
  Object? _error;

  Future<void> _clear({required bool cloud}) async {
    if (_busy) return;
    final current = widget.auth.session;
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (_) => _ConfirmClear(
        email: current?.email ?? '',
        cloud: cloud,
        pending: widget.auth.library?.pending ?? 0,
      ),
    );
    if (!mounted ||
        confirmed != true ||
        current?.email != widget.auth.session?.email) {
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final drafts = widget.drafts;
      final scope = widget.scope;
      if (cloud) {
        await widget.auth.clearHistory(() => drafts.clearHistoryDrafts(scope));
      } else {
        await drafts.clearAccountDrafts(scope);
      }
      if (!mounted) return;
      widget.onCleared(cloud: cloud);
      notifyLearner(context, cloud ? '云端学习历史已清空。' : '本机草稿已清除。');
    } catch (error) {
      if (!mounted) return;
      if (error is ApiException && error.code == 'local_cleanup_failed') {
        widget.onCleared(cloud: true);
      }
      setState(() => _error = error);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => AccountForm(
    title: '账号与数据',
    busy: _busy,
    children: [
      Text(
        widget.auth.session?.email ?? '',
        style: Theme.of(context).textTheme.titleLarge,
      ),
      const SizedBox(height: 16),
      ListTile(
        contentPadding: EdgeInsets.zero,
        leading: const Icon(Icons.lock_outline),
        title: const Text('修改密码'),
        trailing: const Icon(Icons.chevron_right),
        onTap: _busy
            ? null
            : () => Navigator.push<void>(
                context,
                MaterialPageRoute(
                  builder: (_) => PasswordPage(auth: widget.auth),
                ),
              ),
      ),
      const SizedBox(height: 24),
      const Divider(),
      ListTile(
        contentPadding: EdgeInsets.zero,
        leading: const Icon(Icons.phone_iphone),
        title: const Text('仅清除本机草稿'),
        subtitle: const Text('保留云端历史和离线文章'),
        onTap: _busy ? null : () => _clear(cloud: false),
      ),
      const SizedBox(height: 14),
      ListTile(
        contentPadding: EdgeInsets.zero,
        leading: const Icon(Icons.delete_outline, color: AppColors.red),
        title: const Text('清空云端学习历史', style: TextStyle(color: AppColors.red)),
        subtitle: const Text('影响此账号的所有设备，无法撤销'),
        onTap: _busy ? null : () => _clear(cloud: true),
      ),
      if (_busy) const LinearProgressIndicator(semanticsLabel: '正在清理'),
      AccountError(_error),
    ],
  );
}

class _ConfirmClear extends StatefulWidget {
  const _ConfirmClear({
    required this.email,
    required this.cloud,
    required this.pending,
  });
  final String email;
  final bool cloud;
  final int pending;

  @override
  State<_ConfirmClear> createState() => _ConfirmClearState();
}

class _ConfirmClearState extends State<_ConfirmClear> {
  bool _confirmed = false;

  @override
  Widget build(BuildContext context) => AlertDialog(
    scrollable: true,
    insetPadding: const EdgeInsets.symmetric(horizontal: 20, vertical: 24),
    title: Text(widget.cloud ? '清空云端学习历史？' : '清除本机草稿？'),
    content: Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(widget.email, style: Theme.of(context).textTheme.titleMedium),
        const SizedBox(height: 16),
        if (widget.cloud) ...[
          const Text('将从词境删除所有设备共用的记录'),
          const SizedBox(height: 8),
          const Text(
            '• 生成和导入的短文、作答与成绩\n• 私密试卷、考试训练和词表\n• 阅读收藏、生词、学习快照、反馈和墨墨写入记录',
          ),
          const SizedBox(height: 14),
          const Text('进行中的生成会停止。本机离线副本、未交卷答案和生成进度会移除。'),
          if (widget.pending > 0)
            Text(
              '还有 ${widget.pending} 篇离线进度没有同步。',
              style: const TextStyle(color: AppColors.red),
            ),
          const SizedBox(height: 10),
          const Text('保留邮箱账号、墨墨连接、手动选词和导入草稿。墨墨里的数据不受影响。'),
          CheckboxListTile(
            contentPadding: EdgeInsets.zero,
            controlAffinity: ListTileControlAffinity.leading,
            value: _confirmed,
            title: const Text('我了解清空后无法恢复'),
            onChanged: (v) => setState(() => _confirmed = v ?? false),
          ),
        ] else
          const Text('仅移除此账号在本机的选词、导入草稿、生成进度和未交卷答案。云端历史、正在生成的任务和离线文章都会保留。'),
      ],
    ),
    actions: [
      TextButton(
        onPressed: () => Navigator.pop(context),
        child: const Text('取消'),
      ),
      TextButton(
        onPressed: widget.cloud && !_confirmed
            ? null
            : () => Navigator.pop(context, true),
        style: TextButton.styleFrom(foregroundColor: AppColors.red),
        child: Text(widget.cloud ? '确认清空云端历史' : '确认清除草稿'),
      ),
    ],
  );
}
