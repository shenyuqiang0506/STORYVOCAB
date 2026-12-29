import 'package:material_ui/material_ui.dart';

import '../../app/theme.dart';
import '../../core/utils/word_utils.dart';
import 'study_desk_controller.dart';

Future<void> showBatchSelection(
  BuildContext context,
  StudyDeskController desk,
) async {
  if (ModalRoute.isCurrentOf(context) != true) return;
  final batch = await showModalBottomSheet<ReviewBatch>(
    context: context,
    backgroundColor: AppColors.paper,
    useSafeArea: true,
    isScrollControlled: true,
    showDragHandle: true,
    shape: const RoundedRectangleBorder(
      borderRadius: BorderRadius.vertical(top: Radius.circular(12)),
    ),
    builder: (sheet) => SafeArea(
      top: false,
      child: SingleChildScrollView(
        padding: const EdgeInsets.fromLTRB(24, 0, 24, 16),
        child: ListenableBuilder(
          listenable: desk,
          builder: (context, _) {
            final remaining = maxTargetWords - desk.selectedCount;
            return Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              mainAxisSize: MainAxisSize.min,
              children: [
                Text('批量选词', style: Theme.of(context).textTheme.titleLarge),
                const SizedBox(height: 8),
                if (desk.recentKeys.isNotEmpty)
                  CheckboxListTile(
                    controlAffinity: ListTileControlAffinity.leading,
                    contentPadding: EdgeInsets.zero,
                    value: desk.skipRecent,
                    onChanged: (value) => desk.setSkipRecent(value ?? false),
                    title: const Text('跳过近 7 天已选用的词'),
                  ),
                for (final batch in ReviewBatch.values) ...[
                  const Divider(),
                  _BatchRow(
                    batch: batch,
                    available: remaining,
                    count: desk.batchAdditions(batch).length,
                  ),
                ],
              ],
            );
          },
        ),
      ),
    ),
  );
  if (batch == null || !context.mounted) return;
  final words = desk.batchAdditions(batch);
  final additions = words.take(maxTargetWords - desk.selectedCount).toList();
  if (additions.isEmpty || !desk.addWords(additions)) return;
  final note = additions.length < words.length
      ? '已选满 $maxTargetWords 个，保留了原有选词。'
      : '已添加 ${additions.length} 个词';
  ScaffoldMessenger.of(context)
    ..hideCurrentSnackBar()
    ..showSnackBar(
      SnackBar(content: Text(note), duration: const Duration(seconds: 2)),
    );
}

class _BatchRow extends StatelessWidget {
  const _BatchRow({
    required this.batch,
    required this.available,
    required this.count,
  });
  final ReviewBatch batch;
  final int available;
  final int count;

  @override
  Widget build(BuildContext context) {
    final amount = count.clamp(0, available);
    return ListTile(
      contentPadding: EdgeInsets.zero,
      enabled: amount > 0,
      title: Text(batch.label),
      subtitle: count > available ? Text('还可选 $available 个') : null,
      trailing: Text(
        amount == 0 ? '无可选词' : '+ $amount',
        style: TextStyle(
          color: amount == 0 ? AppColors.muted : AppColors.green,
          fontWeight: FontWeight.w600,
        ),
      ),
      onTap: () {
        if (ModalRoute.isCurrentOf(context) == true) {
          Navigator.pop(context, batch);
        }
      },
    );
  }
}
