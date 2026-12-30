import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import '../../core/network/base_url.dart';
import '../learning/learning_scope.dart';

enum AccountLink {
  tokens('https://open.maimemo.com/open/api/v1/tokens/openapi'),
  account('$serviceOrigin/account'),
  legacy('$serviceOrigin/login');

  const AccountLink(this.url);
  final String url;
}

abstract final class MobileTools {
  static const channel = MethodChannel('storyvocab/mobile');

  static Future<bool> openAccountLink(AccountLink link) async {
    try {
      return await channel.invokeMethod<bool>('openAccountLink', link.url) ==
          true;
    } catch (_) {
      return false;
    }
  }

  static Future<void> speak(
    BuildContext context,
    String text, {
    bool slow = false,
  }) async {
    try {
      await channel.invokeMethod<void>('speak', {'text': text, 'slow': slow});
    } catch (_) {
      if (context.mounted) notifyLearner(context, '无法朗读，请检查系统的英语语音包。');
    }
  }

  static Future<void> stop() async {
    try {
      await channel.invokeMethod<void>('stop');
    } catch (_) {
      // No speech engine on this platform.
    }
  }

  static Future<Map<String, String>?> takeIncoming() async {
    try {
      return await channel.invokeMapMethod<String, String>('takeIncoming');
    } catch (_) {
      return null;
    }
  }

  static Future<String?> scan({required bool camera}) =>
      channel.invokeMethod<String>(camera ? 'scan' : 'photo');

  static Future<int?> reminder() => channel.invokeMethod<int>('reminder');
  static Future<void> schedule(int? minutes) =>
      channel.invokeMethod<void>('setReminder', minutes ?? -1);
}

class SpeakButton extends StatelessWidget {
  const SpeakButton(this.text, {super.key});
  final String text;
  @override
  Widget build(BuildContext context) => IconButton(
    tooltip: '发音',
    onPressed: () => MobileTools.speak(context, text),
    icon: const Icon(Icons.volume_up_outlined),
  );
}
