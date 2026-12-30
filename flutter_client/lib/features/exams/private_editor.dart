import 'dart:convert';

import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import '../../app/theme.dart';
import '../learning/learning_scope.dart';
import 'exam_models.dart';
import 'exam_widgets.dart';
import 'exam_files.dart';

class PrivateEditor extends StatelessWidget {
  const PrivateEditor({super.key, this.paper});
  final Paper? paper;
  @override
  Widget build(BuildContext context) {
    final api = LearningScope.of(context).api.exams;
    return Scaffold(
      appBar: AppBar(title: Text(paper == null ? '导入私密卷' : '编辑私密卷')),
      body: SafeArea(
        child: paper == null
            ? const _Fields()
            : ExamLoad<Map>(
                load: () => api.original(paper!),
                builder: (data, _) => _Fields(original: data),
              ),
      ),
    );
  }
}

class _Fields extends StatefulWidget {
  const _Fields({this.original});
  final Map? original;
  @override
  State<_Fields> createState() => _FieldsState();
}

class _FieldsState extends State<_Fields> {
  late final _fields = {
    for (final name in ['title', 'year', 'edition', 'source', 'answers'])
      name: TextEditingController(
        text:
            widget.original?[name]?.toString() ??
            (name == 'year' ? '${DateTime.now().year}' : ''),
      ),
  };
  late String _exam = widget.original?['exam'] ?? 'cet4';
  late final _images = List<Map>.from(widget.original?['images'] ?? []);
  late final _names = <String, String>{
    for (final k in ['filename', 'answer_filename'])
      k: widget.original?[k] ?? '',
  };
  bool _busy = false, _changed = false, _preview = false;
  String? _error;
  final _scroll = ScrollController();

  @override
  void dispose() {
    for (final c in _fields.values) {
      c.dispose();
    }
    _scroll.dispose();
    super.dispose();
  }

  void _edit() {
    if (!_changed || _error != null) {
      setState(() {
        _changed = true;
        _error = null;
      });
    }
  }

  Future<void> _file(String field, {int? number}) async {
    if (_busy) return;
    final image = number != null;
    if (!image &&
        _fields[field]!.text.isNotEmpty &&
        !await examConfirm(context, '替换当前内容？', '读取成功后会替换此栏文字。', '选择文件')) {
      return;
    }
    if (!mounted) return;
    setState(() => _busy = true);
    try {
      final data = await examFiles.invokeMapMethod<String, dynamic>(
        image ? 'image' : 'text',
      );
      if (data == null || !mounted) return;
      final String name = data['name'];
      if (image) {
        final bytes = data['bytes'] as Uint8List;
        final total = _images.fold<int>(
          bytes.length,
          (n, item) =>
              n + base64Decode((item['data'] as String).split(',').last).length,
        );
        if (total > 6 * 1024 * 1024 || bytes.length > 4 * 1024 * 1024) {
          throw const FormatException('单张最多 4 MB，每卷合计最多 6 MB。');
        }
        final mime = name.toLowerCase().endsWith('.png') ? 'png' : 'jpeg';
        _images.add({
          'number': number,
          'filename': name,
          'data': 'data:image/$mime;base64,${base64Encode(bytes)}',
        });
      } else {
        final String text = data['text'];
        if (text.trim().isEmpty) {
          throw const FormatException('没有读到文字，扫描件请先转为文本。');
        }
        if (text.length > (field == 'answers' ? 12000 : 60000)) {
          throw const FormatException('文字过长，请分篇导入。');
        }
        _fields[field]!.text = text;
        _names[field == 'answers' ? 'answer_filename' : 'filename'] = name;
        if (field == 'source' && _fields['title']!.text.isEmpty) {
          _fields['title']!.text = name.replaceFirst(RegExp(r'\.[^.]+$'), '');
        }
      }
      _edit();
    } catch (e) {
      if (mounted) {
        notifyLearner(
          context,
          e is PlatformException
              ? e.message ?? '读取失败'
              : e is FormatException
              ? e.message
              : '文件无法读取，请重新选择。',
        );
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _image() async {
    String input = '';
    final number = await showDialog<int>(
      context: context,
      builder: (dialog) => AlertDialog(
        title: const Text('附图题号'),
        content: TextField(
          autofocus: true,
          keyboardType: TextInputType.number,
          onChanged: (v) => input = v,
          decoration: const InputDecoration(hintText: '原卷题号'),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(dialog),
            child: const Text('取消'),
          ),
          TextButton(
            onPressed: () => Navigator.pop(dialog, int.tryParse(input) ?? 0),
            child: const Text('选择图片'),
          ),
        ],
      ),
    );
    if (!mounted || number == null) return;
    if (number < 1 || _images.any((i) => i['number'] == number)) {
      notifyLearner(context, '请填写未附图的有效题号。');
      return;
    }
    await _file('image', number: number);
  }

  void _togglePreview() {
    final year = int.tryParse(_fields['year']!.text.trim());
    if (!_preview &&
        (_fields['title']!.text.trim().isEmpty ||
            _fields['source']!.text.trim().isEmpty ||
            year == null ||
            year < 1900 ||
            year > 2100)) {
      notifyLearner(context, '请填写卷名、年份（1900–2100）和题面。');
      return;
    }
    FocusScope.of(context).unfocus();
    _scroll.jumpTo(0);
    setState(() {
      _preview = !_preview;
      _error = null;
    });
  }

  Future<void> _save({bool ready = false, bool delete = false}) async {
    if (_busy) return;
    final original = widget.original;
    if (delete) {
      if (!await examConfirm(
        context,
        '删除私密卷？',
        '本卷所有版本的作答、复练和关联词汇都将被删除。',
        '确认删除',
      )) {
        return;
      }
    } else if (original?['ready'] == true &&
        !await examConfirm(
          context,
          '保存修改？',
          '改动题面、题图、考试类型、答案或转为草稿后，旧版练习与成绩将不可用。',
          '保存修改',
        )) {
      return;
    }
    if (!mounted) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final api = LearningScope.of(context).api.exams;
      if (delete) {
        await api.deletePrivate(original!);
      } else {
        await api.savePrivate(
          {
            for (final e in _fields.entries) e.key: e.value.text.trim(),
            'exam': _exam,
            ..._names,
            'images': _images,
          },
          ready: ready,
          original: original,
        );
      }
      if (mounted) {
        notifyLearner(
          context,
          delete
              ? '已删除私密卷'
              : ready
              ? '已保存，可开始练习'
              : '已保存私密草稿',
        );
        Navigator.pop(context);
      }
    } catch (e) {
      if (mounted) {
        setState(() {
          _busy = false;
          _error = learningError(e);
        });
        notifyLearner(context, _error!);
      }
    }
  }

  Widget _input(String key, String label, int limit, {bool article = false}) =>
      Padding(
        padding: const EdgeInsets.only(bottom: 14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            if (article)
              Align(
                alignment: Alignment.centerRight,
                child: TextButton.icon(
                  onPressed: () => _file(key),
                  icon: const Icon(Icons.file_open_outlined),
                  label: Text(key == 'answers' ? '读取答案文件' : '读取题面文件'),
                ),
              ),
            TextField(
              controller: _fields[key],
              onChanged: (_) => _edit(),
              decoration: InputDecoration(
                labelText: label,
                alignLabelWithHint: true,
              ),
              keyboardType: key == 'year'
                  ? TextInputType.number
                  : article
                  ? TextInputType.multiline
                  : TextInputType.text,
              minLines: article ? 5 : 1,
              maxLines: article ? 12 : 1,
              maxLength: limit,
            ),
          ],
        ),
      );

  @override
  Widget build(BuildContext context) => PopScope(
    canPop: !_busy && !_preview && !_changed,
    onPopInvokedWithResult: (popped, _) async {
      if (popped || _busy) return;
      if (_preview) {
        _togglePreview();
        return;
      }
      if (await examConfirm(context, '退出编辑？', '未保存的修改会丢失。', '退出') &&
          context.mounted) {
        Navigator.pop(context);
      }
    },
    child: AbsorbPointer(
      absorbing: _busy,
      child: SingleChildScrollView(
        controller: _scroll,
        padding: const EdgeInsets.fromLTRB(20, 6, 20, 30),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            if (!_preview) ...[
              ExamChoices(
                exams,
                _exam,
                (v) => setState(() {
                  _exam = v;
                  _changed = true;
                }),
              ),
              const SizedBox(height: 20),
              _input('title', '试卷名称', 120),
              Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  SizedBox(width: 112, child: _input('year', '年份', 4)),
                  const SizedBox(width: 12),
                  Expanded(child: _input('edition', '场次与卷别', 60)),
                ],
              ),
              const Text('可粘贴或读取 TXT、Markdown 和文字版 PDF。'),
              _input('source', '原文与题目', 60000, article: true),
              _input('answers', '参考答案与解析（卷末已有可留空）', 12000, article: true),
              TextButton.icon(
                onPressed: _image,
                icon: const Icon(Icons.add_photo_alternate_outlined),
                label: const Text('按题号附图'),
              ),
            ] else ...[
              Text(
                _fields['title']!.text,
                style: Theme.of(context).textTheme.headlineMedium,
              ),
              Text(
                '${exams[_exam]} · ${_fields['year']!.text} 年  ${_fields['edition']!.text}',
              ),
              const Divider(height: 32),
              SelectableText(
                _fields['source']!.text,
                style: readingStyle.copyWith(fontSize: 17),
              ),
              if (_fields['answers']!.text.trim().isNotEmpty) ...[
                const Divider(height: 32),
                Text('参考答案与解析', style: Theme.of(context).textTheme.titleMedium),
                SelectableText(_fields['answers']!.text),
              ],
            ],
            for (final item in _images) ...[
              ListTile(
                title: Text('第 ${item['number']} 题'),
                subtitle: Text(item['filename']),
                trailing: _preview
                    ? null
                    : IconButton(
                        icon: const Icon(Icons.close),
                        onPressed: () => setState(() {
                          _images.remove(item);
                          _changed = true;
                        }),
                      ),
              ),
              ExamImage(item['data']),
            ],
            const SizedBox(height: 20),
            if (_busy) const LinearProgressIndicator(),
            if (_error != null)
              Text(_error!, style: const TextStyle(color: AppColors.red)),
            if (_preview) ...[
              ElevatedButton(
                onPressed: () => _save(ready: true),
                child: const Text('保存为可练习试卷'),
              ),
              TextButton(onPressed: () => _save(), child: const Text('保存草稿')),
              TextButton(onPressed: _togglePreview, child: const Text('返回编辑')),
            ] else ...[
              ElevatedButton(
                onPressed: _togglePreview,
                child: const Text('预览私密卷'),
              ),
              if (widget.original != null)
                TextButton(
                  onPressed: () => _save(delete: true),
                  child: const Text(
                    '删除私密卷',
                    style: TextStyle(color: AppColors.red),
                  ),
                ),
            ],
          ],
        ),
      ),
    ),
  );
}
