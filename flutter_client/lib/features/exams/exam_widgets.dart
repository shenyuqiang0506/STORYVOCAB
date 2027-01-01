import 'dart:convert';

import 'package:material_ui/material_ui.dart';

import '../../app/theme.dart';
import '../learning/learning_scope.dart';
import 'exam_models.dart';

class ExamLoad<T> extends StatefulWidget {
  const ExamLoad({
    super.key,
    required this.load,
    required this.builder,
    this.onError,
  });
  final Widget Function(Object error, VoidCallback reload)? onError;
  final Future<T> Function() load;
  final Widget Function(T value, VoidCallback reload) builder;
  @override
  State<ExamLoad<T>> createState() => _ExamLoadState<T>();
}

class _ExamLoadState<T> extends State<ExamLoad<T>> {
  Future<T>? _future;
  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _future ??= widget.load();
  }

  void _reload() {
    if (!mounted) return;
    setState(() {
      _future = widget.load();
    });
  }

  @override
  Widget build(BuildContext context) => FutureBuilder<T>(
    future: _future,
    builder: (context, state) {
      if (state.connectionState != ConnectionState.done) {
        return const Center(child: CircularProgressIndicator());
      }
      if (state.hasError) {
        return widget.onError?.call(state.error!, _reload) ??
            LoadProblem(state.error!, _reload);
      }
      return widget.builder(state.requireData, _reload);
    },
  );
}

class ExamChoices extends StatelessWidget {
  const ExamChoices(this.items, this.selected, this.onSelect, {super.key});
  final Map<String, String> items;
  final String selected;
  final ValueChanged<String> onSelect;
  @override
  Widget build(BuildContext context) => Wrap(
    spacing: 6,
    runSpacing: 4,
    children: [
      for (final e in items.entries)
        ChoiceChip(
          label: Text(e.value),
          selected: selected == e.key,
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
          selectedColor: AppColors.tint,
          onSelected: (_) => onSelect(e.key),
        ),
    ],
  );
}

Future<bool> examConfirm(
  BuildContext context,
  String title,
  String body,
  String action,
) async =>
    await showDialog<bool>(
      context: context,
      builder: (dialog) => AlertDialog(
        title: Text(title),
        content: Text(body),
        scrollable: true,
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(dialog),
            child: const Text('取消'),
          ),
          TextButton(
            onPressed: () => Navigator.pop(dialog, true),
            child: Text(action),
          ),
        ],
      ),
    ) ??
    false;

typedef PaperFilter = ({String exam, int? year, String kind, String query});
const noFilters = (exam: '', year: null, kind: '', query: '');

Future<PaperFilter?> filterPapers(
  BuildContext context,
  PaperFilter filter, {
  List<int>? years,
  bool private = false,
  bool search = false,
  bool personal = false,
}) {
  var (exam: exam, year: year, kind: kind, query: query) = filter;
  return showModalBottomSheet<PaperFilter>(
    context: context,
    isScrollControlled: true,
    useSafeArea: true,
    showDragHandle: true,
    builder: (context) => StatefulBuilder(
      builder: (context, set) => SingleChildScrollView(
        padding: EdgeInsets.fromLTRB(
          20,
          0,
          20,
          MediaQuery.viewInsetsOf(context).bottom + 24,
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              children: [
                Expanded(
                  child: Text(
                    '筛选',
                    style: Theme.of(context).textTheme.titleLarge,
                  ),
                ),
                TextButton(
                  onPressed: () => Navigator.pop(context, noFilters),
                  child: const Text('清除筛选'),
                ),
              ],
            ),
            if (search)
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 12),
                child: TextFormField(
                  initialValue: query,
                  decoration: const InputDecoration(
                    hintText: '试卷名称或卷别',
                    prefixIcon: Icon(Icons.search),
                  ),
                  maxLength: 100,
                  onChanged: (v) => query = v,
                ),
              ),
            ExamChoices(
              {'': '全部考试', ...exams, if (personal) 'personal': '个人短文'},
              exam,
              (v) => set(() => exam = v),
            ),
            if (years != null && (years.isNotEmpty || year != null)) ...[
              const Divider(height: 26),
              ExamChoices(
                {'': '全部年份', for (final y in years) '$y': '$y 年'},
                year?.toString() ?? '',
                (v) => set(() => year = int.tryParse(v)),
              ),
            ],
            if (private) ...[
              const Divider(height: 26),
              ExamChoices(
                const {'': '全部题型', ...kinds},
                kind,
                (v) => set(() => kind = v),
              ),
            ],
            const SizedBox(height: 22),
            ElevatedButton(
              onPressed: () => Navigator.pop(context, (
                exam: exam,
                year: year,
                kind: kind,
                query: query.trim(),
              )),
              child: const Text('应用筛选'),
            ),
          ],
        ),
      ),
    ),
  );
}

String filterLabel(PaperFilter value) => [
  if (value.exam.isNotEmpty) exams[value.exam] ?? '个人短文',
  if (value.year != null) '${value.year} 年',
  if (value.kind.isNotEmpty) kinds[value.kind],
  if (value.query.isNotEmpty) value.query,
].join(' · ');

class ExamImage extends StatelessWidget {
  const ExamImage(this.data, {super.key});
  final String data;
  @override
  Widget build(BuildContext context) {
    const invalid = Text('图片无法显示');
    try {
      final bytes = base64Decode(data.split(',').last);
      final image = Image.memory(
        bytes,
        fit: BoxFit.contain,
        errorBuilder: (_, _, _) => invalid,
      );
      return GestureDetector(
        onTap: () => showDialog<void>(
          context: context,
          builder: (context) => Dialog.fullscreen(
            child: SafeArea(
              child: Column(
                children: [
                  Align(alignment: Alignment.centerRight, child: CloseButton()),
                  Expanded(
                    child: InteractiveViewer(
                      maxScale: 5,
                      child: Center(child: image),
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxHeight: 250),
          child: image,
        ),
      );
    } on FormatException {
      return invalid;
    }
  }
}
