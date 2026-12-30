import 'package:material_ui/material_ui.dart';

import '../../app/theme.dart';
import '../../core/network/api_exception.dart';

class AccountForm extends StatelessWidget {
  const AccountForm({
    super.key,
    required this.title,
    required this.busy,
    required this.children,
  });

  final String title;
  final bool busy;
  final List<Widget> children;

  @override
  Widget build(BuildContext context) => PopScope(
    canPop: !busy,
    child: Scaffold(
      appBar: AppBar(title: Text(title)),
      body: SafeArea(
        child: Align(
          alignment: Alignment.topCenter,
          child: SingleChildScrollView(
            padding: const EdgeInsets.fromLTRB(24, 18, 24, 32),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 460),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: children,
              ),
            ),
          ),
        ),
      ),
    ),
  );
}

class AccountError extends StatelessWidget {
  const AccountError(this.error, {super.key});

  final Object? error;

  @override
  Widget build(BuildContext context) {
    final value = error;
    if (value == null) return const SizedBox.shrink();
    return Padding(
      padding: const EdgeInsets.only(top: 12),
      child: Semantics(
        liveRegion: true,
        child: Text(
          value is ApiException ? value.message : '操作未完成，请稍后再试。',
          style: const TextStyle(color: AppColors.red),
        ),
      ),
    );
  }
}

class SecretField extends StatelessWidget {
  const SecretField(
    this.controller,
    this.label, {
    super.key,
    this.hint,
    this.onDone,
    this.enabled = true,
    this.autofill,
  });

  final TextEditingController controller;
  final String label;
  final String? hint;
  final VoidCallback? onDone;
  final bool enabled;
  final String? autofill;

  @override
  Widget build(BuildContext context) => TextField(
    controller: controller,
    enabled: enabled,
    obscureText: true,
    autocorrect: false,
    enableSuggestions: false,
    enableIMEPersonalizedLearning: false,
    autofillHints: autofill == null ? null : [autofill!],
    textInputAction: onDone == null
        ? TextInputAction.next
        : TextInputAction.done,
    onSubmitted: onDone == null ? null : (_) => onDone!(),
    decoration: InputDecoration(
      labelText: label,
      helperText: hint,
      helperMaxLines: 3,
    ),
  );
}

String? validateEmail(String email) {
  if (email.isEmpty) return '请输入邮箱。';
  if (email.length > 254 ||
      !RegExp(r'^[^@\s]+@[^@\s]+\.[^@\s]+$').hasMatch(email)) {
    return '请输入有效的邮箱地址。';
  }
  return null;
}
