import 'package:material_ui/material_ui.dart';

import '../../app/theme.dart';
import '../../app/wordmark.dart';
import '../../core/network/api_exception.dart';
import '../account/account_form.dart';
import '../account/maimemo_page.dart';
import '../account/password_page.dart';
import 'auth_controller.dart';

class LoginPage extends StatefulWidget {
  const LoginPage({super.key, required this.controller});

  final AuthController controller;

  @override
  State<LoginPage> createState() => _LoginPageState();
}

class _LoginPageState extends State<LoginPage> {
  final _email = TextEditingController();
  final _password = TextEditingController();
  final _invite = TextEditingController();

  bool _registerMode = false;
  bool _keepHistory = false;
  bool get _legacy => widget.controller.session?.legacyAccount == true;
  bool get _needsInvite => !_legacy && _registrationMode == 'invite';

  @override
  void initState() {
    super.initState();
    _registerMode = _legacy;
  }

  bool _submitting = false;
  String? _error;

  @override
  void dispose() {
    _email.dispose();
    _password.dispose();
    _invite.dispose();
    super.dispose();
  }

  String get _registrationMode =>
      widget.controller.session?.registrationMode ?? 'closed';

  bool get _canRegister =>
      _legacy || _registrationMode == 'open' || _registrationMode == 'invite';

  Future<void> _recover() async {
    final recovered = await Navigator.push<bool>(
      context,
      MaterialPageRoute(
        builder: (_) => MaimemoPage(auth: widget.controller, recover: true),
      ),
    );
    if (!mounted || recovered != true) return;
    setState(() {
      _registerMode = true;
      _error = null;
      _password.clear();
      _invite.clear();
    });
  }

  void _reset() {
    _password.clear();
    Navigator.push<void>(
      context,
      MaterialPageRoute(
        builder: (_) =>
            PasswordPage(auth: widget.controller, resetEmail: _email.text),
      ),
    );
  }

  Future<void> _submit() async {
    if (_submitting) return;
    final email = _email.text.trim();
    final password = _password.text;
    final emailError = validateEmail(email);
    if (emailError != null) {
      setState(() => _error = emailError);
      return;
    }
    if (_registerMode) {
      if (password.length < 12 || password.length > 128) {
        setState(() => _error = '密码须为 12–128 个字符。');
        return;
      }
      if (_needsInvite && _invite.text.trim().isEmpty) {
        setState(() => _error = '请输入邀请码。');
        return;
      }
    } else if (password.isEmpty) {
      setState(() => _error = '请输入密码。');
      return;
    }

    setState(() {
      _submitting = true;
      _error = null;
    });
    try {
      if (_registerMode) {
        await widget.controller.register(
          email: email,
          password: password,
          keepHistory: _legacy || _keepHistory,
          inviteCode: _needsInvite ? _invite.text.trim() : null,
        );
      } else {
        await widget.controller.login(email: email, password: password);
      }
    } on ApiException catch (error) {
      if (mounted) {
        setState(() => _error = error.message);
      }
    } catch (_) {
      if (mounted) {
        setState(() => _error = '操作失败，请稍后重试。');
      }
    } finally {
      if (mounted) {
        setState(() => _submitting = false);
      }
    }
  }

  void _toggleMode() {
    if (!_canRegister) return;
    setState(() {
      _registerMode = !_registerMode;
      _keepHistory = false;
      _password.clear();
      _error = null;
      _invite.clear();
    });
  }

  @override
  Widget build(BuildContext context) {
    final announcement = widget.controller.session?.announcement?.trim();
    final hasAnnouncement = announcement != null && announcement.isNotEmpty;

    return Scaffold(
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.symmetric(horizontal: 24, vertical: 32),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 420),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  const Wordmark(fontSize: 42),
                  const SizedBox(height: 16),
                  const _ClozeMotif(),
                  const SizedBox(height: 32),
                  if (widget.controller.notice case final notice?) ...[
                    Semantics(
                      liveRegion: true,
                      child: Text(
                        notice,
                        style: const TextStyle(color: AppColors.warning),
                      ),
                    ),
                    const SizedBox(height: 16),
                  ],
                  if (hasAnnouncement) ...[
                    _Announcement(text: announcement),
                    const SizedBox(height: 20),
                  ],
                  if (_registerMode && _legacy) ...[
                    Text('绑定邮箱', style: Theme.of(context).textTheme.titleLarge),
                    const SizedBox(height: 6),
                    const Text('旧账号的学习历史会保留在新邮箱下。'),
                    const SizedBox(height: 20),
                  ],
                  AutofillGroup(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        TextField(
                          controller: _email,
                          enabled: !_submitting,
                          keyboardType: TextInputType.emailAddress,
                          textInputAction: TextInputAction.next,
                          autocorrect: false,
                          enableSuggestions: false,
                          autofillHints: const [AutofillHints.email],
                          decoration: const InputDecoration(
                            labelText: '邮箱',
                            hintText: 'name@example.com',
                          ),
                        ),
                        const SizedBox(height: 12),
                        TextField(
                          controller: _password,
                          enabled: !_submitting,
                          obscureText: true,
                          textInputAction: _registerMode
                              ? TextInputAction.next
                              : TextInputAction.done,
                          autocorrect: false,
                          enableSuggestions: false,
                          autofillHints: [
                            _registerMode
                                ? AutofillHints.newPassword
                                : AutofillHints.password,
                          ],
                          onSubmitted: (_) {
                            if (!_registerMode) _submit();
                          },
                          decoration: InputDecoration(
                            labelText: '密码',
                            helperText: _registerMode ? '12–128 个字符' : null,
                          ),
                        ),
                        if (_registerMode && _needsInvite) ...[
                          const SizedBox(height: 12),
                          TextField(
                            controller: _invite,
                            enabled: !_submitting,
                            textInputAction: TextInputAction.done,
                            autocorrect: false,
                            enableSuggestions: false,
                            onSubmitted: (_) => _submit(),
                            decoration: const InputDecoration(labelText: '邀请码'),
                          ),
                        ],
                      ],
                    ),
                  ),
                  if (_registerMode &&
                      widget.controller.session?.canKeepHistory == true)
                    CheckboxListTile(
                      contentPadding: EdgeInsets.zero,
                      title: const Text('将本机旧记录保留到新账号'),
                      value: _keepHistory,
                      onChanged: _submitting
                          ? null
                          : (v) => setState(() => _keepHistory = v ?? false),
                    ),
                  if (_error != null) ...[
                    const SizedBox(height: 12),
                    Semantics(
                      liveRegion: true,
                      child: Text(
                        _error!,
                        style: const TextStyle(
                          color: AppColors.red,
                          fontSize: 13.5,
                          height: 1.45,
                        ),
                      ),
                    ),
                  ],
                  const SizedBox(height: 20),
                  ElevatedButton(
                    onPressed: _submitting ? null : _submit,
                    child: Text(
                      _submitting
                          ? (_registerMode ? '正在注册…' : '正在登录…')
                          : (_registerMode
                                ? (_legacy ? '绑定邮箱并保留历史' : '注册')
                                : '登录'),
                    ),
                  ),
                  const SizedBox(height: 6),
                  Wrap(
                    alignment: WrapAlignment.center,
                    spacing: 4,
                    children: [
                      if (_canRegister)
                        TextButton(
                          onPressed: _submitting ? null : _toggleMode,
                          child: Text(
                            _registerMode
                                ? '已有账号，去登录'
                                : _legacy
                                ? '绑定邮箱'
                                : '注册新账号',
                          ),
                        ),
                      if (!_registerMode)
                        TextButton(
                          onPressed: _submitting ? null : _reset,
                          child: const Text('忘记密码'),
                        ),
                      if (!_registerMode && !_legacy)
                        TextButton(
                          onPressed: _submitting ? null : _recover,
                          child: const Text('找回旧账号'),
                        ),
                    ],
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// 用一段带空格的短文示意产品核心：读故事，再把词填回去。
class _ClozeMotif extends StatelessWidget {
  const _ClozeMotif();

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.fromLTRB(20, 18, 20, 20),
      decoration: BoxDecoration(
        color: AppColors.paper,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: AppColors.line),
      ),
      child: Text.rich(
        TextSpan(
          style: const TextStyle(
            fontFamily: AppText.readingFamily,
            fontFamilyFallback: AppText.readingFallback,
            fontSize: 19,
            height: 1.55,
            color: AppColors.ink,
          ),
          children: [
            const TextSpan(text: 'She read the story again and paused at the '),
            WidgetSpan(
              alignment: PlaceholderAlignment.baseline,
              baseline: TextBaseline.alphabetic,
              child: Container(
                width: 72,
                height: 20,
                decoration: const BoxDecoration(
                  color: AppColors.tint,
                  border: Border(
                    bottom: BorderSide(color: AppColors.green, width: 2),
                  ),
                ),
              ),
            ),
            const TextSpan(text: '.'),
          ],
        ),
      ),
    );
  }
}

class _Announcement extends StatelessWidget {
  const _Announcement({required this.text});

  final String text;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.fromLTRB(12, 2, 0, 2),
      decoration: const BoxDecoration(
        border: Border(left: BorderSide(color: AppColors.accentLine, width: 3)),
      ),
      child: Text(
        text,
        style: const TextStyle(
          fontSize: 14,
          color: AppColors.ink,
          height: 1.55,
        ),
      ),
    );
  }
}
