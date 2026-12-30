import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import '../../app/theme.dart';
import 'mobile_tools.dart';

class ReminderPage extends StatefulWidget {
  const ReminderPage({super.key});

  @override
  State<ReminderPage> createState() => _ReminderPageState();
}

class _ReminderPageState extends State<ReminderPage> {
  TimeOfDay _time = const TimeOfDay(hour: 20, minute: 0);
  bool _busy = true, _active = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final minutes = await MobileTools.reminder();
      if (minutes != null && minutes >= 0) {
        _time = TimeOfDay(hour: minutes ~/ 60, minute: minutes % 60);
        _active = true;
      }
    } catch (_) {
      _error = '暂时无法读取系统提醒。';
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _update(bool enable, TimeOfDay time) async {
    if (_busy) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await MobileTools.schedule(enable ? time.hour * 60 + time.minute : null);
      _time = time;
      _active = enable;
    } catch (e) {
      _error = e is PlatformException && e.code == 'denied'
          ? '请在系统设置中允许词境发送通知。'
          : '提醒设置失败，请重试。';
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _pick() async {
    final time = await showTimePicker(
      context: context,
      initialTime: _time,
      helpText: '提醒时间',
      cancelText: '取消',
      confirmText: '确定',
      builder: (context, child) => MediaQuery(
        data: MediaQuery.of(context).copyWith(alwaysUse24HourFormat: true),
        child: child!,
      ),
    );
    if (mounted && time != null) {
      if (_active) {
        await _update(true, time);
      } else {
        setState(() => _time = time);
      }
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: const Text('学习提醒')),
    body: SafeArea(
      child: ListView(
        padding: const EdgeInsets.all(22),
        children: [
          SwitchListTile.adaptive(
            contentPadding: EdgeInsets.zero,
            title: const Text('每天提醒我学习'),
            value: _active,
            onChanged: _busy ? null : (value) => _update(value, _time),
          ),
          const Divider(height: 24),
          ListTile(
            contentPadding: EdgeInsets.zero,
            onTap: _busy ? null : _pick,
            title: Text(
              '${_time.hour.toString().padLeft(2, '0')}:${_time.minute.toString().padLeft(2, '0')}',
              style: const TextStyle(fontSize: 46, fontWeight: FontWeight.w500),
            ),
            trailing: const Icon(Icons.schedule_outlined),
          ),
          if (_error != null)
            Text(_error!, style: const TextStyle(color: AppColors.red)),
        ],
      ),
    ),
  );
}
