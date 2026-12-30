import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import '../../app/theme.dart';
import '../mobile/mobile_tools.dart';

const glassPrototype = bool.fromEnvironment('IOS_GLASS_NAV');

class StudyNavigation extends StatefulWidget {
  const StudyNavigation({
    super.key,
    required this.index,
    required this.select,
    required this.enabled,
    this.prototype = glassPrototype,
    this.onNativeChanged,
  });
  final int index;
  final ValueChanged<int> select;
  final bool enabled, prototype;
  final ValueChanged<bool>? onNativeChanged;
  @override
  State<StudyNavigation> createState() => _StudyNavigationState();
}

class _StudyNavigationState extends State<StudyNavigation> {
  static const _type = 'storyvocab/study-tabs';
  bool _native = false;
  Timer? _timeout;
  MethodChannel? _channel;

  @override
  void initState() {
    super.initState();
    if (widget.prototype &&
        !kIsWeb &&
        defaultTargetPlatform == TargetPlatform.iOS) {
      _check();
    }
  }

  Future<void> _check() async {
    try {
      final ready = await MobileTools.channel
          .invokeMethod<bool>('supportsStudyTabs')
          .timeout(const Duration(seconds: 2));
      if (!mounted || ready != true) return;
      setState(() => _native = true);
      _timeout = Timer(const Duration(seconds: 3), _fallback);
    } catch (_) {
      // 缺少原生通道时继续使用 Flutter 导航。
    }
  }

  void _fallback() {
    _timeout?.cancel();
    _channel?.setMethodCallHandler(null);
    _channel = null;
    if (mounted) {
      setState(() => _native = false);
      widget.onNativeChanged?.call(false);
    }
  }

  void _created(int id) {
    if (!mounted || !_native) return;
    final channel = MethodChannel('$_type/$id');
    _channel = channel;
    channel.setMethodCallHandler((call) async {
      if (!mounted || channel != _channel) return;
      if (call.method == 'fallback') {
        _fallback();
        return;
      }
      final index = call.arguments;
      if (call.method == 'selected' &&
          index is int &&
          index >= 0 &&
          index < 5 &&
          widget.enabled &&
          index != widget.index) {
        widget.select(index);
      }
    });
    _sync();
  }

  Future<void> _sync() async {
    final channel = _channel;
    if (channel == null) return;
    try {
      final ok = await channel
          .invokeMethod<bool>('select', widget.index)
          .timeout(const Duration(seconds: 2));
      if (channel != _channel) return;
      if (ok != true) {
        _fallback();
        return;
      }
      if (_timeout?.isActive == true) widget.onNativeChanged?.call(true);
      _timeout?.cancel();
    } catch (_) {
      if (channel == _channel) _fallback();
    }
  }

  @override
  void didUpdateWidget(StudyNavigation oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.index != oldWidget.index) _sync();
  }

  @override
  void dispose() {
    _timeout?.cancel();
    _channel?.setMethodCallHandler(null);
    _channel = null;
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    if (_native) {
      return SizedBox(
        height: 64 + MediaQuery.viewPaddingOf(context).bottom,
        child: IgnorePointer(
          ignoring: !widget.enabled,
          child: UiKitView(
            viewType: _type,
            creationParams: widget.index,
            creationParamsCodec: const StandardMessageCodec(),
            onPlatformViewCreated: _created,
          ),
        ),
      );
    }
    return NavigationBar(
      selectedIndex: widget.index,
      height: 64,
      backgroundColor: AppColors.paper,
      surfaceTintColor: Colors.transparent,
      elevation: 0,
      indicatorColor: AppColors.tint,
      indicatorShape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(8),
      ),
      animationDuration: MediaQuery.disableAnimationsOf(context)
          ? Duration.zero
          : const Duration(milliseconds: 180),
      onDestinationSelected: widget.select,
      destinations: const [
        NavigationDestination(
          icon: Icon(Icons.home_outlined),
          selectedIcon: Icon(Icons.home),
          label: '首页',
        ),
        NavigationDestination(
          icon: Icon(Icons.menu_book_outlined),
          selectedIcon: Icon(Icons.menu_book),
          label: '阅读',
        ),
        NavigationDestination(
          icon: Icon(Icons.bookmarks_outlined),
          selectedIcon: Icon(Icons.bookmarks),
          label: '词库',
        ),
        NavigationDestination(
          icon: Icon(Icons.assignment_outlined),
          selectedIcon: Icon(Icons.assignment),
          label: '考试',
        ),
        NavigationDestination(
          icon: Icon(Icons.person_outline),
          selectedIcon: Icon(Icons.person),
          label: '我的',
        ),
      ],
    );
  }
}
