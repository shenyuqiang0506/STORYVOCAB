import 'package:material_ui/material_ui.dart';

import '../../core/models/vocabulary.dart';
import '../../core/network/api_exception.dart';
import '../exams/exam_preferences.dart';
import 'learning_api.dart';
import '../mobile/offline_library.dart';

typedef ReturnWords = void Function(
  List<VocabularyEntry> words, {
  String? exam,
});

class LearningScope extends InheritedWidget {
  LearningScope({
    ExamPreferences? examPreferences,
    super.key,
    required this.api,
    this.library,
    this.returnWords,
    required this.canWrite,
    this.canQuery = false,
    this.canTranslate = false,
    required super.child,
  }) : examPreferences = examPreferences ?? ExamPreferences();
  final ExamPreferences examPreferences;
  final LearningApi api;
  final ReturnWords? returnWords;
  final OfflineLibrary? library;
  final bool canWrite, canQuery;
  final bool canTranslate;
  static LearningScope of(BuildContext context) =>
      context.dependOnInheritedWidgetOfExactType<LearningScope>()!;
  static LearningScope? maybeOf(BuildContext context) =>
      context.dependOnInheritedWidgetOfExactType<LearningScope>();
  @override
  bool updateShouldNotify(LearningScope oldWidget) =>
      oldWidget.returnWords != returnWords ||
      oldWidget.examPreferences != examPreferences ||
      oldWidget.canQuery != canQuery ||
      oldWidget.canWrite != canWrite ||
      oldWidget.canTranslate != canTranslate ||
      oldWidget.library != library ||
      oldWidget.api != api;
}

String learningError(Object error) =>
    error is ApiException ? error.message : '暂时无法加载，请重试。';

void notifyLearner(BuildContext context, String message) {
  ScaffoldMessenger.of(context)
    ..hideCurrentSnackBar()
    ..showSnackBar(SnackBar(content: Text(message)));
}

class LoadProblem extends StatelessWidget {
  const LoadProblem(this.error, this.retry, {super.key});
  final Object error;
  final VoidCallback retry;
  @override
  Widget build(BuildContext context) => Center(
    child: SingleChildScrollView(
      padding: const EdgeInsets.all(24),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Text(learningError(error)),
          const SizedBox(height: 12),
          TextButton(onPressed: retry, child: const Text('重试')),
        ],
      ),
    ),
  );
}
