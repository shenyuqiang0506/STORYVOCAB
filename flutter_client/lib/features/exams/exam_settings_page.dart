import 'package:material_ui/material_ui.dart';

import '../../app/theme.dart';
import '../learning/learning_scope.dart';

class ExamSettingsPage extends StatelessWidget {
  const ExamSettingsPage({super.key});

  static Future<void> open(BuildContext context) => Navigator.push<void>(
    context,
    MaterialPageRoute(builder: (_) => const ExamSettingsPage()),
  );

  @override
  Widget build(BuildContext context) {
    final preferences = LearningScope.of(context).examPreferences;
    Future<void> save(Future<bool> result) async {
      if (!await result && context.mounted) {
        notifyLearner(context, '本次已生效，未能保存到本机。');
      }
    }

    return Scaffold(
      appBar: AppBar(title: const Text('答题设置')),
      body: SafeArea(
        child: ListenableBuilder(
          listenable: preferences,
          builder: (context, _) => ListView(
            padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 12),
            children: [
              SwitchListTile.adaptive(
                secondary: const Icon(Icons.splitscreen_outlined),
                title: const Text('上下分栏答题'),
                subtitle: const Text('上方看原文，下方选答案'),
                activeTrackColor: AppColors.green,
                value: preferences.split,
                onChanged: (value) => save(preferences.setSplit(value)),
              ),
              const Divider(indent: 56, endIndent: 16),
              SwitchListTile.adaptive(
                secondary: const Icon(Icons.border_color_outlined),
                title: const Text('回填并高亮所选词'),
                subtitle: const Text('适用于完形填空和选词填空'),
                activeTrackColor: AppColors.green,
                value: preferences.fill,
                onChanged: (value) => save(preferences.setFill(value)),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
