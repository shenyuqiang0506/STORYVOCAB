import 'package:material_ui/material_ui.dart';

import '../../core/utils/word_utils.dart';
import '../story/story.dart';

Set<String> articleWords(String text) => {
  for (final match in Cloze.tokens.allMatches(text))
    if (isSelectableWord(match[0]!)) normalizeWord(match[0]!),
};

class TargetPicker extends StatefulWidget {
  const TargetPicker({super.key, required this.words, required this.initial});
  final Set<String> words, initial;
  @override
  State<TargetPicker> createState() => _TargetPickerState();
}

class _TargetPickerState extends State<TargetPicker> {
  late final _selected = widget.initial.intersection(widget.words);
  String _query = '';

  @override
  Widget build(BuildContext context) {
    final visible = widget.words.where((w) => w.contains(_query)).toList();
    return Scaffold(
      appBar: AppBar(title: const Text('选择目标词')),
      body: SafeArea(
        child: Column(
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(20, 8, 20, 12),
              child: TextField(
                decoration: const InputDecoration(
                  hintText: '在原文中查找',
                  prefixIcon: Icon(Icons.search),
                ),
                onChanged: (v) => setState(() => _query = normalizeWord(v)),
              ),
            ),
            Expanded(
              child: ListView.builder(
                itemCount: visible.length,
                itemBuilder: (_, i) {
                  final word = visible[i];
                  final picked = _selected.contains(word);
                  return CheckboxListTile(
                    key: ValueKey('target-$word'),
                    title: Text(word),
                    value: picked,
                    onChanged: !picked && _selected.length >= maxTargetWords
                        ? null
                        : (_) => setState(() {
                            if (picked) {
                              _selected.remove(word);
                            } else {
                              _selected.add(word);
                            }
                          }),
                  );
                },
              ),
            ),
            Padding(
              padding: const EdgeInsets.all(20),
              child: ElevatedButton(
                onPressed: _selected.length < 2
                    ? null
                    : () => Navigator.pop(context, _selected),
                child: Text('确定  ${_selected.length} / $maxTargetWords'),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
