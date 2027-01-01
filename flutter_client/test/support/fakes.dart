import 'package:shared_preferences/shared_preferences.dart';
import 'package:storyvocab_flutter/core/models/generation_request.dart';
import 'package:storyvocab_flutter/core/models/practice_draft.dart';
import 'package:storyvocab_flutter/features/story/story.dart';
import 'package:storyvocab_flutter/features/practice/practice.dart';
import 'package:storyvocab_flutter/app/app.dart';
import 'package:storyvocab_flutter/features/learning/learning_api.dart';
import 'package:storyvocab_flutter/features/mobile/offline_library.dart';
import 'package:storyvocab_flutter/core/models/session.dart';
import 'package:storyvocab_flutter/core/models/study_goal.dart';
import 'package:storyvocab_flutter/core/models/vocabulary.dart';
import 'package:storyvocab_flutter/core/network/api_client.dart';
import 'package:storyvocab_flutter/core/network/api_exception.dart';
import 'package:storyvocab_flutter/core/storage/credential_store.dart';
import 'package:storyvocab_flutter/core/storage/study_draft_store.dart';
import 'package:storyvocab_flutter/features/auth/auth_controller.dart';
import 'package:storyvocab_flutter/features/auth/data/auth_api.dart';
import 'package:storyvocab_flutter/features/generation/generation_api.dart';
import 'package:storyvocab_flutter/features/story/story_api.dart';
import 'package:storyvocab_flutter/features/study/data/study_api.dart';
import 'package:storyvocab_flutter/features/study/data/today.dart';
import 'package:storyvocab_flutter/features/study/data/study_models.dart';

Session publicSession({
  String registrationMode = 'open',
  String? announcement,
}) {
  return Session(
    authMode: 'fixture',
    registrationMode: registrationMode,
    announcement: announcement,
    generation: const GenerationInfo(
      mode: 'compatible',
      deepThinkingModel: 'deepseek-v4-pro',
    ),
  );
}

Session authenticatedSession({
  String email = 'reader@example.com',
  String mode = 'email',
  String tag = 'tag-test',
  String authMode = 'fixture',
}) {
  return Session(
    mode: mode,
    email: email,
    sessionTag: tag,
    authMode: authMode,
    registrationMode: 'open',
    generation: const GenerationInfo(
      mode: 'compatible',
      deepThinkingModel: 'deepseek-v4-pro',
    ),
  );
}

class FakeAuthApi implements AuthApi {
  FakeAuthApi({Session? session}) : session = session ?? publicSession();

  Session session;
  ApiException? fetchError;
  ApiException? loginError;
  ApiException? registerError;
  ApiException? logoutError;
  bool loggedIn = false;
  String authenticatedEmail = 'reader@example.com';
  String sessionMode = 'email';
  String authMode = 'fixture';

  int fetchCount = 0;
  int loginCount = 0;
  int registerCount = 0;
  int logoutCount = 0;
  String? lastEmail;
  String? lastPassword;
  String? lastInviteCode;
  bool keptHistory = false;
  int changes = 0;
  int clears = 0;
  int connections = 0;
  int disconnections = 0;
  int resets = 0;
  ApiException? accountError;

  void _checkAccount() {
    if (accountError case final error?) throw error;
  }

  @override
  Future<void> recoverLegacy(String token) async {
    _checkAccount();
    loggedIn = false;
    session = const Session(mode: 'token', sessionTag: 'legacy');
  }

  @override
  Future<void> resetPassword(
    String email,
    String resetToken,
    String newPassword,
  ) async {
    _checkAccount();
    resets++;
    authenticatedEmail = email;
    loggedIn = true;
  }

  @override
  Future<void> changePassword(
    String currentPassword,
    String newPassword,
  ) async {
    _checkAccount();
    changes++;
  }

  @override
  Future<void> connectMaimemo(String token) async {
    _checkAccount();
    connections++;
    sessionMode = 'token';
  }

  @override
  Future<void> disconnectMaimemo() async {
    _checkAccount();
    disconnections++;
    sessionMode = 'email';
  }

  @override
  Future<GoalUpdate> saveGoal(StudyGoal? goal, int version) async {
    _checkAccount();
    if (version != session.goalVersion) {
      throw ApiException('版本冲突', code: 'goal_changed');
    }
    final result = GoalUpdate(goal, version + 1);
    session = session.withGoal(result);
    return result;
  }

  @override
  Future<void> clearHistory() async {
    _checkAccount();
    clears++;
  }

  @override
  Future<Session> fetchSession() async {
    fetchCount++;
    final error = fetchError;
    if (error != null) throw error;
    if (loggedIn) {
      return authenticatedSession(
        email: authenticatedEmail,
        mode: sessionMode,
        tag: changes > 0 ? 'changed-$changes' : 'tag-test',
        authMode: authMode,
      ).withGoal(GoalUpdate(session.goal, session.goalVersion));
    }
    return session;
  }

  @override
  Future<void> login({required String email, required String password}) async {
    loginCount++;
    lastEmail = email;
    lastPassword = password;
    final error = loginError;
    if (error != null) throw error;
    loggedIn = true;
    authenticatedEmail = email;
  }

  @override
  Future<void> register({
    required String email,
    required String password,
    String? inviteCode,
    bool keepHistory = false,
  }) async {
    keptHistory = keepHistory;
    if (session.legacyAccount && keepHistory) sessionMode = session.mode!;
    registerCount++;
    lastEmail = email;
    lastPassword = password;
    lastInviteCode = inviteCode;
    final error = registerError;
    if (error != null) throw error;
    loggedIn = true;
    authenticatedEmail = email;
  }

  @override
  Future<void> logout() async {
    logoutCount++;
    final error = logoutError;
    if (error != null) throw error;
    loggedIn = false;
  }
}

AuthController buildController({
  FakeAuthApi? api,
  MemoryCredentialStore? credentials,
  OfflineLibrary? library,
}) {
  final store = credentials ?? MemoryCredentialStore();
  final client = ApiClient(credentials: store);
  return AuthController(
    library: library,
    client: client,
    api: api ?? FakeAuthApi(),
    credentials: store,
  );
}

StudySnapshot disconnectedSnapshot() =>
    const StudySnapshot(studyDate: '2026-12-28', status: 'disconnected');

StudySnapshot connectedSnapshot({List<StudyItem>? items}) => StudySnapshot(
  studyDate: '2026-12-28',
  status: 'ready',
  items:
      items ??
      const [
        StudyItem(
          vocId: '1',
          spelling: 'art',
          order: 1,
          firstResponse: 'FORGET',
        ),
        StudyItem(
          vocId: '2',
          spelling: 'recall',
          order: 2,
          firstResponse: 'VAGUE',
        ),
        StudyItem(
          vocId: '3',
          spelling: 'quiet',
          order: 3,
          firstResponse: 'FAMILIAR',
        ),
      ],
);

class FakeStudyApi implements StudyApi {
  FakeStudyApi({StudySnapshot? snapshot})
    : snapshot = snapshot ?? disconnectedSnapshot();

  StudySnapshot snapshot;
  @override
  Future<MemoProgress> progress() async =>
      MemoProgress(snapshot.studyDate, 0, null, Duration.zero);
  @override
  Future<List<DifficultWord>> difficult() async => [];
  @override
  Future<ReviewSummary> reviews() async =>
      const ReviewSummary([0, 0, 0, 0], [], 0, null);
  ApiException? fetchError;
  ApiException? syncError;
  int fetchCount = 0;
  int syncCount = 0;

  @override
  Future<StudySnapshot> fetchToday() async {
    fetchCount++;
    final error = fetchError;
    if (error != null) throw error;
    return snapshot;
  }

  @override
  Future<StudySnapshot> syncToday() async {
    syncCount++;
    final error = syncError;
    if (error != null) throw error;
    return snapshot;
  }
}

class FakeStoryApi implements StoryApi {
  @override
  Future<List<PracticeRound>> rounds(Story story) async => [];
  @override
  Future<List<String>> mistakes(String id, String attempt) async => [];
  @override
  Future<void> deleteStory(String id) async {
    if (result?.summary.id == id) result = null;
  }

  Story? result;
  ApiException? importError;
  int importCount = 0;
  String? lastTitle;
  List<String>? lastEn;
  List<String>? lastZh;
  List<VocabularyEntry>? lastVocabulary;

  @override
  Future<Story> importStory({
    required String title,
    required List<String> enParagraphs,
    required List<String> zhParagraphs,
    required List<VocabularyEntry> vocabulary,
  }) async {
    importCount++;
    lastTitle = title;
    lastEn = enParagraphs;
    lastZh = zhParagraphs;
    lastVocabulary = vocabulary;
    final error = importError;
    if (error != null) throw error;
    return result ??= Story.fromJson({
      'id': 'story-1',
      'source': 'import',
      'story': {
        'title': 'The Saturday Sketch',
        'paragraphs': [
          for (final (i, en) in enParagraphs.indexed)
            {'en': en, if (i < zhParagraphs.length) 'zh': zhParagraphs[i]},
        ],
        'vocabulary': vocabulary.map((v) => v.toJson()).toList(),
      },
    });
  }

  @override
  Future<StoryList> history(int page) async =>
      (items: [if (result != null) result!.summary], hasMore: false);

  @override
  Future<Story> fetchStory(String id) async => result!;

  final submissions = <PracticeDraft>[];
  ApiException? submitError;

  @override
  Future<PracticeResult> submit(Story story, PracticeDraft draft) async {
    submissions.add(draft);
    if (submitError case final error?) throw error;
    final rows = [
      for (final (index, word) in story.vocabulary.indexed)
        {
          'group_id': index + 1,
          'answer': draft.answers['${index + 1}'] ?? '',
          'correct': draft.answers['${index + 1}'] == word.word,
        },
    ];
    return PracticeResult.fromJson(
      {
        'attempt_id': draft.attemptId,
        'total_count': rows.length,
        'correct_count': rows.where((row) => row['correct'] == true).length,
        'answer_items': rows,
      },
      attemptId: draft.attemptId!,
      total: rows.length,
    );
  }
}

class FixtureClient extends ApiClient {
  FixtureClient(this.respond) : super(credentials: MemoryCredentialStore());
  final Future<Map<String, dynamic>> Function(String path, Object? body)
  respond;
  @override
  Future<Map<String, dynamic>> get(String path) => respond(path, null);
  @override
  Future<Map<String, dynamic>> post(String path, {Object? body}) =>
      respond(path, body);
}

StoryVocabApp buildApp({
  LearningApi? learning,
  SharedPreferences? preferences,
  required AuthController controller,
  FakeStudyApi? studyApi,
  StoryApi? storyApi,
  GenerationApi? generationApi,
  MemoryStudyDraftStore? drafts,
}) {
  return StoryVocabApp(
    preferences: preferences,
    controller: controller,
    learning:
        learning ??
        LearningApi(
          FixtureClient((path, _) async {
            if (path.endsWith('/reading-progress')) return {'ok': true};
            throw StateError('未配置模拟请求 $path');
          }),
        ),
    studyApi: studyApi ?? FakeStudyApi(),
    storyApi: storyApi ?? FakeStoryApi(),
    generationApi: generationApi ?? FakeGenerationApi(),
    drafts: drafts ?? MemoryStudyDraftStore(),
  );
}

class FakeGenerationApi implements GenerationApi {
  final starts = <GenerationRequest>[];
  final lookups = <String>[];
  final cancellations = <String>[];
  GenerationUpdate initial = const Generating('writing', 1);
  GenerationUpdate result = const Generated('story-1');
  ApiException? startError;
  ApiException? lookupError;
  bool canCancel = true;

  @override
  Future<GenerationUpdate> start(GenerationRequest request) async {
    starts.add(request);
    if (startError case final error?) throw error;
    return initial;
  }

  @override
  Future<GenerationUpdate> lookup(String id) async {
    lookups.add(id);
    if (lookupError case final error?) throw error;
    return result;
  }

  @override
  Future<bool> cancel(String id) async {
    cancellations.add(id);
    if (canCancel) result = const GenerationStopped('已取消生成', cancelled: true);
    return canCancel;
  }
}
