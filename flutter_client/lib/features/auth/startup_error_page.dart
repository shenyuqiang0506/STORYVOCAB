import 'package:material_ui/material_ui.dart';

import '../../app/theme.dart';
import '../../app/wordmark.dart';
import '../mobile/offline_page.dart';
import 'auth_controller.dart';

class StartupErrorPage extends StatelessWidget {
  const StartupErrorPage({super.key, required this.controller});

  final AuthController controller;

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.symmetric(horizontal: 24, vertical: 32),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 380),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  const Wordmark(fontSize: 36),
                  const SizedBox(height: 40),
                  const Text(
                    '暂时无法连接',
                    textAlign: TextAlign.center,
                    style: TextStyle(
                      fontSize: 20,
                      fontWeight: FontWeight.w600,
                      color: AppColors.ink,
                    ),
                  ),
                  const SizedBox(height: 10),
                  Text(
                    controller.startupError ?? '请检查网络后重试。',
                    textAlign: TextAlign.center,
                    style: const TextStyle(
                      fontSize: 14,
                      color: AppColors.muted,
                      height: 1.55,
                    ),
                  ),
                  const SizedBox(height: 28),
                  if (controller.library case final library?
                      when !library.online && library.list.isNotEmpty)
                    TextButton.icon(
                      icon: const Icon(Icons.offline_pin_outlined),
                      label: const Text('离线阅读'),
                      onPressed: () => Navigator.push<void>(
                        context,
                        MaterialPageRoute(builder: (_) => OfflinePage(library)),
                      ),
                    ),
                  ElevatedButton(
                    onPressed: () => controller.restore(),
                    child: const Text('重试'),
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
