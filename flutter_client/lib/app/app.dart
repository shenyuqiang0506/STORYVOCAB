import 'package:material_ui/material_ui.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../core/storage/study_draft_store.dart';
import '../features/auth/auth_controller.dart';
import '../features/auth/login_page.dart';
import '../features/auth/startup_error_page.dart';
import '../features/exams/exam_preferences.dart';
import '../features/generation/generation_api.dart';
import '../features/story/story_api.dart';
import '../features/study/data/study_api.dart';
import '../features/study/study_desk_page.dart';
import '../features/learning/learning_api.dart';
import '../features/learning/learning_scope.dart';
import 'theme.dart';
import 'wordmark.dart';

class StoryVocabApp extends StatefulWidget {
  const StoryVocabApp({
    super.key,
    required this.controller,
    required this.learning,
    required this.studyApi,
    required this.storyApi,
    required this.generationApi,
    required this.drafts,
    this.preferences,
  });

  final AuthController controller;
  final LearningApi learning;
  final StudyApi studyApi;
  final StoryApi storyApi;
  final GenerationApi generationApi;
  final StudyDraftStore drafts;
  final SharedPreferences? preferences;

  @override
  State<StoryVocabApp> createState() => _StoryVocabAppState();
}

class _StoryVocabAppState extends State<StoryVocabApp> {
  String? _owner;
  var _deskKey = GlobalKey<StudyDeskPageState>();

  late final _examPreferences = ExamPreferences(widget.preferences);

  @override
  void dispose() {
    _examPreferences.dispose();
    super.dispose();
  }

  @override
  void initState() {
    super.initState();
    widget.controller.init();
  }

  @override
  Widget build(BuildContext context) {
    return ListenableBuilder(
      listenable: widget.controller,
      builder: (context, _) {
        final controller = widget.controller;
        final session = controller.session;
        if (_owner != session?.email) {
          _owner = session?.email;
          _deskKey = GlobalKey<StudyDeskPageState>();
        }
        // 旧页面回调只能写入创建该页面时的学习台。
        final deskKey = _deskKey;
        return MaterialApp(
          key: ValueKey(session?.email),
          title: '词境',
          debugShowCheckedModeBanner: false,
          theme: AppTheme.light(),
          builder: (context, child) => LearningScope(
            api: widget.learning,
            returnWords: controller.isAuthenticated
                ? (words, {exam}) =>
                      deskKey.currentState?.receiveWords(words, exam: exam)
                : null,
            examPreferences: _examPreferences,
            library: controller.library,
            canTranslate:
                session != null &&
                session.generation.mode == 'compatible' &&
                !session.generation.paused,
            canQuery: session?.connected == true,
            canWrite:
                session != null &&
                !session.envToken &&
                const {'token', 'oidc'}.contains(session.mode),
            child: child!,
          ),
          home: switch (controller.status) {
            AuthStatus.starting => const _SplashPage(),
            AuthStatus.startupError => StartupErrorPage(controller: controller),
            AuthStatus.unauthenticated => LoginPage(controller: controller),
            AuthStatus.authenticated => StudyDeskPage(
              key: deskKey,
              auth: controller,
              studyApi: widget.studyApi,
              preferences: widget.preferences,
              storyApi: widget.storyApi,
              generationApi: widget.generationApi,
              drafts: widget.drafts,
            ),
          },
        );
      },
    );
  }
}

class _SplashPage extends StatelessWidget {
  const _SplashPage();

  @override
  Widget build(BuildContext context) {
    return const Scaffold(
      body: Center(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Wordmark(fontSize: 38),
            SizedBox(height: 28),
            SizedBox(
              width: 20,
              height: 20,
              child: CircularProgressIndicator(strokeWidth: 2),
            ),
          ],
        ),
      ),
    );
  }
}
