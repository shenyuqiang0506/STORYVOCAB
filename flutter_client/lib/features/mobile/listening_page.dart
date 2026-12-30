import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../../app/theme.dart';
import '../../core/utils/word_utils.dart';
import '../story/story.dart';
import 'mobile_tools.dart';

String _spokenWords(String text) =>
    Cloze.tokens.allMatches(normalizeWord(text)).map((m) => m[0]!).join(' ');

class ListeningPage extends StatefulWidget {
  const ListeningPage({
    super.key,
    required this.sentences,
    required this.words,
  });
  final List<String> sentences, words;

  @override
  State<ListeningPage> createState() => _ListeningPageState();
}

class _ListeningPageState extends State<ListeningPage> {
  final _answer = TextEditingController();
  int _index = 0;
  bool _words = false, _checked = false, _dictate = false;
  List<String> get _items => _words ? widget.words : widget.sentences;
  String get _text => _items[_index];

  void _reset(int index, {bool? words, bool? dictate}) {
    unawaited(MobileTools.stop());
    FocusScope.of(context).unfocus();
    _answer.clear();
    setState(() {
      _checked = false;
      _index = index;
      _words = words ?? _words;
      _dictate = dictate ?? _dictate;
    });
  }

  @override
  void dispose() {
    unawaited(MobileTools.stop());
    _answer.dispose();
    super.dispose();
  }

  void _check() {
    FocusScope.of(context).unfocus();
    setState(() => _checked = true);
  }

  @override
  Widget build(BuildContext context) {
    final correct = _spokenWords(_text) == _spokenWords(_answer.text);
    return Scaffold(
      appBar: AppBar(title: const Text('发音与听写')),
      body: SafeArea(
        child: Column(
          children: [
            Expanded(
              child: SingleChildScrollView(
                keyboardDismissBehavior:
                    ScrollViewKeyboardDismissBehavior.onDrag,
                padding: const EdgeInsets.fromLTRB(24, 12, 24, 30),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    SegmentedButton<bool>(
                      showSelectedIcon: false,
                      segments: const [
                        ButtonSegment(
                          value: false,
                          icon: Icon(Icons.headphones),
                          label: Text('跟读'),
                        ),
                        ButtonSegment(
                          value: true,
                          icon: Icon(Icons.edit_outlined),
                          label: Text('听写'),
                        ),
                      ],
                      selected: {_dictate},
                      onSelectionChanged: (s) =>
                          _reset(_index, dictate: s.first),
                    ),
                    const SizedBox(height: 22),
                    if (widget.words.isNotEmpty)
                      Wrap(
                        spacing: 10,
                        children: [
                          for (final words in [false, true])
                            ChoiceChip(
                              showCheckmark: false,
                              selected: words == _words,
                              label: Text(words ? '目标词' : '原句'),
                              onSelected: (_) => _reset(0, words: words),
                            ),
                        ],
                      ),
                    const SizedBox(height: 28),
                    LinearProgressIndicator(
                      value: (_index + 1) / _items.length,
                    ),
                    Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        IconButton(
                          tooltip: '上一条',
                          onPressed: _index == 0
                              ? null
                              : () => _reset(_index - 1),
                          icon: const Icon(Icons.chevron_left),
                        ),
                        Text('${_index + 1} / ${_items.length}'),
                        IconButton(
                          tooltip: '下一条',
                          onPressed: _index + 1 == _items.length
                              ? null
                              : () => _reset(_index + 1),
                          icon: const Icon(Icons.chevron_right),
                        ),
                      ],
                    ),
                    const SizedBox(height: 20),
                    Wrap(
                      alignment: WrapAlignment.center,
                      crossAxisAlignment: WrapCrossAlignment.center,
                      spacing: 14,
                      children: [
                        IconButton.filled(
                          tooltip: '播放',
                          onPressed: () => MobileTools.speak(context, _text),
                          icon: const Icon(Icons.play_arrow_rounded, size: 42),
                        ),
                        TextButton.icon(
                          onPressed: () =>
                              MobileTools.speak(context, _text, slow: true),
                          icon: const Icon(Icons.slow_motion_video),
                          label: const Text('慢速'),
                        ),
                        IconButton(
                          tooltip: '停止',
                          onPressed: MobileTools.stop,
                          icon: const Icon(Icons.stop_outlined),
                        ),
                      ],
                    ),
                    const SizedBox(height: 28),
                    if (_dictate) ...[
                      TextField(
                        controller: _answer,
                        minLines: _words ? 1 : 3,
                        maxLines: 8,
                        textInputAction: TextInputAction.done,
                        onSubmitted: (_) => _check(),
                        autocorrect: false,
                        enableSuggestions: false,
                        onChanged: (_) {
                          if (_checked) setState(() => _checked = false);
                        },
                        decoration: const InputDecoration(
                          labelText: '写下听到的英文',
                          alignLabelWithHint: true,
                        ),
                      ),
                      const SizedBox(height: 18),
                      if (_checked)
                        Text(
                          correct ? '听写正确' : '对照原文再听一次',
                          style: TextStyle(
                            color: correct ? AppColors.green : AppColors.red,
                          ),
                        ),
                      const SizedBox(height: 14),
                    ],
                    if (!_dictate || _checked)
                      SelectableText(
                        _text,
                        style: readingStyle.copyWith(
                          fontSize: _words ? 32 : 23,
                          height: 1.6,
                        ),
                      ),
                  ],
                ),
              ),
            ),
            if (_dictate && !_checked)
              Padding(
                padding: const EdgeInsets.fromLTRB(24, 8, 24, 16),
                child: ElevatedButton(
                  onPressed: _check,
                  child: const Text('核对'),
                ),
              ),
          ],
        ),
      ),
    );
  }
}
