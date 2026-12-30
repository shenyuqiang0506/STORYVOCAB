import 'package:material_ui/material_ui.dart';

import '../../app/theme.dart';
import '../../core/network/api_exception.dart';
import '../auth/auth_controller.dart';
import '../learning/learning_scope.dart';
import '../mobile/mobile_tools.dart';
import 'account_form.dart';

class MaimemoPage extends StatefulWidget {
  const MaimemoPage({super.key, required this.auth, this.recover = false});
  final AuthController auth;
  final bool recover;

  @override
  State<MaimemoPage> createState() => _MaimemoPageState();
}

class _MaimemoPageState extends State<MaimemoPage> {
  final _token = TextEditingController();
  bool _busy = false;
  Object? _error;

  @override
  void dispose() {
    _token.dispose();
    super.dispose();
  }

  Future<void> _run(Future<void> Function() action) async {
    if (_busy) return;
    FocusScope.of(context).unfocus();
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await action();
    } catch (error) {
      if (mounted) setState(() => _error = error);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _submit() => _run(() async {
    final token = _token.text.trim();
    if (!RegExp(r'^[\x21-\x7e]{8,4096}$').hasMatch(token)) {
      throw ApiException('请输入从墨墨官方获取的完整 Token。');
    }
    if (widget.recover) {
      await widget.auth.recoverLegacy(token);
      if (mounted) Navigator.pop(context, true);
    } else {
      await widget.auth.connectMaimemo(token);
      if (!mounted || !widget.auth.isAuthenticated) return;
      _token.clear();
      notifyLearner(context, '墨墨已连接，正在同步今日词。');
      Navigator.pop(context);
    }
  });

  Future<void> _disconnect() async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        scrollable: true,
        title: const Text('解绑墨墨？'),
        content: const Text('将停止同步今日词。邮箱账号、练习历史和已选词都会保留。'),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context),
            child: const Text('取消'),
          ),
          TextButton(
            onPressed: () => Navigator.pop(context, true),
            style: TextButton.styleFrom(foregroundColor: AppColors.red),
            child: const Text('确认解绑'),
          ),
        ],
      ),
    );
    if (!mounted || confirmed != true) return;
    await _run(() async {
      await widget.auth.disconnectMaimemo();
      if (!mounted || !widget.auth.isAuthenticated) return;
      _token.clear();
      notifyLearner(context, '已解绑墨墨。');
      Navigator.pop(context);
    });
  }

  Future<void> _open(AccountLink link) => _run(() async {
    final auth = widget.auth;
    if (link == AccountLink.account) auth.expectAuthorization(true);
    if (!await MobileTools.openAccountLink(link)) {
      if (link == AccountLink.account) auth.expectAuthorization(false);
      throw ApiException('未能打开系统浏览器，请检查默认浏览器设置。');
    }
  });

  Future<void> _refresh() => _run(() async {
    await widget.auth.checkConnection();
    if (!mounted) return;
    _token.clear();
    notifyLearner(context, '已刷新连接状态。');
  });

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: widget.auth,
    builder: (context, _) {
      final session = widget.auth.session;
      final recover = widget.recover;
      final connected = session?.connected == true;
      final oidc = session?.authMode == 'oidc';
      final example = session?.mode == 'fixture';
      final action = recover
          ? '找回旧账号'
          : connected
          ? '更换 Token'
          : '连接墨墨';
      final status = switch (session?.mode) {
        'oidc' => '已通过墨墨授权连接',
        'token' => '已通过 Token 连接',
        'fixture' => '正在使用样例词表',
        _ => '未连接墨墨',
      };
      return AccountForm(
        title: recover ? '找回旧账号' : '墨墨连接',
        busy: _busy,
        children: [
          if (recover)
            const Text('输入旧账号使用的墨墨 Token。找回后，绑定新邮箱即可保留学习历史。')
          else ...[
            Row(
              children: [
                Icon(
                  connected ? Icons.link : Icons.link_off,
                  color: AppColors.green,
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: Text(
                    status,
                    style: Theme.of(context).textTheme.titleMedium,
                  ),
                ),
                IconButton(
                  tooltip: '刷新连接状态',
                  onPressed: _busy ? null : _refresh,
                  icon: const Icon(Icons.refresh),
                ),
              ],
            ),
            Text(
              connected && !example ? '更换连接会保留词境的练习历史。' : '连接后可同步墨墨的今日词。',
              style: const TextStyle(color: AppColors.muted),
            ),
          ],
          const SizedBox(height: 26),
          SecretField(
            _token,
            recover
                ? '原墨墨 Token'
                : connected
                ? '新墨墨 Token'
                : '墨墨 Token',
            enabled: !_busy,
            onDone: _submit,
          ),
          AccountError(_error),
          const SizedBox(height: 18),
          ElevatedButton(
            onPressed: _busy ? null : _submit,
            child: Text(_busy ? '处理中…' : action),
          ),
          if (!recover)
            TextButton.icon(
              onPressed: _busy ? null : () => _open(AccountLink.tokens),
              icon: const Icon(Icons.open_in_new, size: 18),
              label: const Text('获取墨墨 Token'),
            ),
          if (oidc ||
              (!recover && !connected && session?.authMode == 'fixture')) ...[
            const SizedBox(height: 22),
            const Divider(),
            const SizedBox(height: 18),
            Text(
              recover
                  ? '曾用墨墨授权登录？在网页找回旧账号并绑定邮箱，再回到 App 用该邮箱登录。'
                  : '在浏览器中确认登录 ${session?.email}，选择「${oidc ? '前往墨墨授权' : '使用模拟墨墨词表'}」。返回后会自动核对连接状态。',
              style: const TextStyle(color: AppColors.muted),
            ),
            const SizedBox(height: 14),
            OutlinedButton.icon(
              onPressed: _busy
                  ? null
                  : () => _open(
                      recover ? AccountLink.legacy : AccountLink.account,
                    ),
              icon: const Icon(Icons.open_in_new, size: 18),
              label: Text(
                recover
                    ? '通过墨墨授权找回'
                    : oidc
                    ? '前往网页授权'
                    : '在网页连接样例词表',
              ),
            ),
          ],
          if (!recover && connected) ...[
            const SizedBox(height: 30),
            TextButton(
              onPressed: _busy ? null : _disconnect,
              style: TextButton.styleFrom(foregroundColor: AppColors.red),
              child: Text(example ? '退出样例词表' : '解绑墨墨'),
            ),
          ],
        ],
      );
    },
  );
}
