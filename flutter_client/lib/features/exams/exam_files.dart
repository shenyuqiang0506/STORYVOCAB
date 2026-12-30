import 'dart:async';

import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import '../learning/learning_scope.dart';

const examFiles = MethodChannel('storyvocab/exam_files');

class ListeningAudio extends StatefulWidget {
  const ListeningAudio({super.key});
  @override
  State<ListeningAudio> createState() => _ListeningAudioState();
}

class _ListeningAudioState extends State<ListeningAudio> {
  Timer? _tick;
  bool _busy = false, _playing = false;
  int _duration = 0, _position = 0;

  Future<void> _call(String method, [int? ms]) async {
    if (_busy) return;
    _busy = true;
    try {
      final data = await examFiles.invokeMapMethod<String, dynamic>(method, ms);
      if (!mounted || data == null) return;
      setState(() {
        _duration = data['duration'];
        _position = data['position'];
        _playing = data['playing'];
      });
      if (_playing) {
        _tick ??= Timer.periodic(
          const Duration(seconds: 1),
          (_) => _call('status'),
        );
      } else {
        _tick?.cancel();
        _tick = null;
      }
    } catch (_) {
      _tick?.cancel();
      _tick = null;
      if (mounted) {
        setState(() {
          _playing = false;
          _duration = 0;
        });
        notifyLearner(context, '音频无法播放，请重新选择本机文件。');
      }
    } finally {
      _busy = false;
    }
  }

  @override
  void dispose() {
    _tick?.cancel();
    examFiles.invokeMethod<void>('stop').catchError((_) {});
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => Row(
    children: [
      if (_duration > 0) ...[
        IconButton(
          onPressed: () => _call(_playing ? 'pause' : 'play'),
          tooltip: _playing ? '暂停' : '播放',
          icon: Icon(_playing ? Icons.pause : Icons.play_arrow),
        ),
        Expanded(
          child: Slider(
            value: _position.clamp(0, _duration).toDouble(),
            max: _duration.toDouble(),
            onChanged: (v) => setState(() => _position = v.round()),
            onChangeEnd: (v) => _call('seek', v.round()),
          ),
        ),
        Text(
          '${_position ~/ 60000}:${(_position ~/ 1000 % 60).toString().padLeft(2, '0')}',
        ),
      ],
      TextButton.icon(
        onPressed: () => _call('audio'),
        icon: const Icon(Icons.headphones),
        label: Text(_duration == 0 ? '选择本机听力音频' : '更换'),
      ),
    ],
  );
}
