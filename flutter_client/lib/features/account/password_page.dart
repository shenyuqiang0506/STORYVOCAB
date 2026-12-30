import 'package:material_ui/material_ui.dart';

import '../../app/theme.dart';
import '../../core/network/api_exception.dart';
import '../auth/auth_controller.dart';
import '../learning/learning_scope.dart';
import 'account_form.dart';

class PasswordPage extends StatefulWidget {
  const PasswordPage({super.key, required this.auth, this.resetEmail});

  final AuthController auth;
  // 登录页传入已填写的邮箱，空字符串表示尚未填写。
  final String? resetEmail;

  @override
  State<PasswordPage> createState() => _PasswordPageState();
}

class _PasswordPageState extends State<PasswordPage> {
  late final _email = TextEditingController(text: widget.resetEmail);
  final _proof = TextEditingController();
  final _password = TextEditingController();
  final _repeat = TextEditingController();
  bool get _reset => widget.resetEmail != null;
  bool _busy = false;
  Object? _error;

  @override
  void dispose() {
    _email.dispose();
    _proof.dispose();
    _password.dispose();
    _repeat.dispose();
    super.dispose();
  }

  String? _validate() {
    if (_reset) {
      final emailError = validateEmail(_email.text.trim());
      if (emailError != null) return emailError;
      final code = _proof.text.trim();
      if (code.isEmpty || code.length > 128) return '请输入有效的一次性重置口令。';
    } else if (_proof.text.isEmpty || _proof.text.length > 128) {
      return '请输入当前密码。';
    }
    final password = _password.text;
    if (password.length < 12 || password.length > 128) {
      return '新密码须为 12–128 个字符。';
    }
    if (!_reset && _proof.text == password) return '新密码不能与当前密码相同。';
    if (_repeat.text != password) return '两次输入的新密码不一致。';
    return null;
  }

  Future<void> _submit() async {
    if (_busy) return;
    final validation = _validate();
    if (validation != null) {
      setState(() => _error = ApiException(validation));
      return;
    }
    FocusScope.of(context).unfocus();
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      if (_reset) {
        await widget.auth.resetPassword(
          _email.text.trim(),
          _proof.text.trim(),
          _password.text,
        );
      } else {
        await widget.auth.changePassword(_proof.text, _password.text);
        if (mounted && widget.auth.isAuthenticated) {
          notifyLearner(context, '密码已修改，其他设备需重新登录。');
          Navigator.pop(context);
        }
      }
    } catch (error) {
      if (!mounted) return;
      if (error is ApiException && error.code == 'invalid_reset_token') {
        _proof.clear();
      }
      setState(() => _error = error);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => AccountForm(
    title: _reset ? '重置密码' : '修改密码',
    busy: _busy,
    children: [
      if (_reset)
        TextField(
          controller: _email,
          enabled: !_busy,
          keyboardType: TextInputType.emailAddress,
          textInputAction: TextInputAction.next,
          autocorrect: false,
          enableSuggestions: false,
          decoration: const InputDecoration(labelText: '邮箱'),
        )
      else
        Text(
          widget.auth.session?.email ?? '',
          style: Theme.of(context).textTheme.titleMedium,
        ),
      const SizedBox(height: 20),
      SecretField(
        _proof,
        _reset ? '一次性重置口令' : '当前密码',
        hint: _reset ? '请向站点管理员领取口令。' : null,
        autofill: _reset ? null : AutofillHints.password,
        enabled: !_busy,
      ),
      const SizedBox(height: 16),
      SecretField(
        _password,
        '新密码',
        hint: '12–128 个字符',
        autofill: AutofillHints.newPassword,
        enabled: !_busy,
      ),
      const SizedBox(height: 16),
      SecretField(
        _repeat,
        '确认新密码',
        enabled: !_busy,
        onDone: _submit,
        autofill: AutofillHints.newPassword,
      ),
      const SizedBox(height: 20),
      const Text('保存后，其他设备需要重新登录。', style: TextStyle(color: AppColors.muted)),
      AccountError(_error),
      const SizedBox(height: 18),
      ElevatedButton(
        onPressed: _busy ? null : _submit,
        child: Text(
          _busy
              ? '正在保存…'
              : _reset
              ? '重置并登录'
              : '保存新密码',
        ),
      ),
    ],
  );
}
