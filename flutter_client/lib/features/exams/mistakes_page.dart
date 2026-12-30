import 'package:material_ui/material_ui.dart';

import '../learning/learning_scope.dart';
import 'exam_models.dart';
import 'exam_widgets.dart';
import 'paper_page.dart';

class MistakesPage extends StatefulWidget {
  const MistakesPage({super.key, this.only});
  final Paper? only;
  @override
  State<MistakesPage> createState() => _MistakesPageState();
}

class _MistakesPageState extends State<MistakesPage> {
  String _state = 'pending';
  PaperFilter _filter = noFilters;
  final _selected = <int>{};
  Mistakes? _group;
  bool _busy = false;
  int _refresh = 0;

  void _clear() {
    _selected.clear();
    _group = null;
  }

  Future<void> _open(Mistakes group, {int? mistake, bool drill = false}) async {
    if (_busy) return;
    setState(() => _busy = true);
    try {
      if (drill && !group.active) {
        await LearningScope.of(context).api.exams.start(
          group.paper,
          previous: group.run,
          numbers: _selected.toList(),
        );
      }
      if (!mounted) return;
      await Navigator.push(
        context,
        MaterialPageRoute(
          builder: (_) =>
              PaperPage(paper: group.paper, drill: drill, mistake: mistake),
        ),
      );
      if (mounted) {
        setState(() {
          _clear();
          _refresh++;
        });
      }
    } catch (e) {
      if (mounted) notifyLearner(context, learningError(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final api = LearningScope.of(context).api.exams;
    final only = widget.only;
    return Scaffold(
      appBar: AppBar(
        title: const Text('错题本'),
        actions: [
          if (only == null)
            IconButton(
              tooltip: '筛选考试',
              onPressed: _busy
                  ? null
                  : () async {
                      final value = await filterPapers(
                        context,
                        _filter,
                        personal: true,
                      );
                      if (value != null && mounted) {
                        setState(() {
                          _filter = value;
                          _clear();
                        });
                      }
                    },
              icon: const Icon(Icons.tune),
            ),
          IconButton(
            tooltip: '刷新错题',
            onPressed: _busy
                ? null
                : () => setState(() {
                    _refresh++;
                    _clear();
                  }),
            icon: const Icon(Icons.refresh),
          ),
        ],
      ),
      body: SafeArea(
        child: ExamLoad<List<Mistakes>>(
          key: ValueKey(_refresh),
          load: api.mistakes,
          builder: (groups, _) {
            final visible = [
              for (final group in groups)
                if ((only == null ||
                        (group.paper.id == only.id &&
                            group.paper.revision == only.revision)) &&
                    (_filter.exam.isEmpty || group.paper.exam == _filter.exam))
                  (
                    group: group,
                    items: group.questions
                        .where(
                          (q) =>
                              _state == 'all' ||
                              q.resolved == (_state == 'resolved'),
                        )
                        .toList(),
                  ),
            ]..removeWhere((v) => v.items.isEmpty);
            return Column(
              children: [
                Expanded(
                  child: ListView(
                    padding: const EdgeInsets.fromLTRB(20, 8, 20, 26),
                    children: [
                      ExamChoices(
                        const {
                          'pending': '待订正',
                          'resolved': '已订正',
                          'all': '全部',
                        },
                        _state,
                        (v) => setState(() {
                          _state = v;
                          _clear();
                        }),
                      ),
                      if (_filter != noFilters) Text(filterLabel(_filter)),
                      if (visible.isEmpty)
                        const Padding(
                          padding: EdgeInsets.symmetric(vertical: 56),
                          child: Center(child: Text('这里暂时没有错题')),
                        ),
                      for (final row in visible) _section(row.group, row.items),
                    ],
                  ),
                ),
                if (_selected.isNotEmpty)
                  Padding(
                    padding: const EdgeInsets.all(16),
                    child: ElevatedButton(
                      onPressed: _busy
                          ? null
                          : () => _open(_group!, drill: true),
                      child: Text('复练 ${_selected.length} 题'),
                    ),
                  ),
              ],
            );
          },
        ),
      ),
    );
  }

  Widget _section(Mistakes group, List<Miss> items) {
    final blocked = group.active || group.training;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        const SizedBox(height: 24),
        Text(group.paper.title, style: Theme.of(context).textTheme.titleLarge),
        Text(
          [if (group.paper.private) '私密卷', group.paper.caption].join(' · '),
          style: Theme.of(context).textTheme.bodySmall,
        ),
        if (blocked)
          OutlinedButton(
            onPressed: _busy ? null : () => _open(group, drill: group.active),
            child: Text(group.active ? '继续复练' : '继续作答'),
          )
        else
          for (final q in items) ...[
            Row(
              children: [
                Checkbox(
                  semanticLabel: '复练第 ${q.number} 题',
                  value: _group == group && _selected.contains(q.number),
                  onChanged: _busy
                      ? null
                      : (select) {
                          if (_group != null &&
                              _group != group &&
                              _selected.isNotEmpty) {
                            notifyLearner(context, '每轮只能复练同一份试卷的错题。');
                            return;
                          }
                          setState(() {
                            _group = group;
                            if (select == true) {
                              _selected.add(q.number);
                            } else {
                              _selected.remove(q.number);
                            }
                          });
                        },
                ),
                Expanded(
                  child: ListTile(
                    contentPadding: EdgeInsets.zero,
                    title: Text(
                      '${q.number}. ${q.stem.isEmpty ? q.title : q.stem}',
                      maxLines: 3,
                      overflow: TextOverflow.ellipsis,
                    ),
                    subtitle: Text(
                      '错选 ${q.wrong} 次 · ${q.resolved ? '已订正' : '待订正'}',
                    ),
                    trailing: const Icon(Icons.chevron_right),
                    onTap: _busy ? null : () => _open(group, mistake: q.number),
                  ),
                ),
              ],
            ),
            const Divider(),
          ],
      ],
    );
  }
}
