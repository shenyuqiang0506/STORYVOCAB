import 'package:material_ui/material_ui.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'app/app.dart';
import 'core/network/api_client.dart';
import 'core/storage/credential_store.dart';
import 'core/storage/study_draft_store.dart';
import 'features/auth/auth_controller.dart';
import 'features/mobile/offline_library.dart';
import 'features/learning/learning_api.dart';
import 'features/learning/exam_word_index.dart';
import 'features/auth/data/auth_api.dart';
import 'features/generation/generation_api.dart';
import 'features/story/story_api.dart';
import 'features/study/data/study_api.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  ExamWordIndex.registerLicense();
  final sharedPreferences = await SharedPreferences.getInstance();
  final credentials = SecureCredentialStore();
  await credentials.migrateLegacySession(sharedPreferences);
  final drafts = SharedPreferencesStudyDraftStore(sharedPreferences);
  final client = ApiClient(credentials: credentials);
  final stories = HttpStoryApi(client);
  final learning = LearningApi(client);
  final controller = AuthController(
    library: OfflineLibrary(
      readPosition: (id) async =>
          (await stories.fetchStory(id)).reading.position,
      writePosition: learning.savePosition,
    ),
    client: client,
    api: HttpAuthApi(client),
    credentials: credentials,
  );
  runApp(
    StoryVocabApp(
      controller: controller,
      learning: learning,
      studyApi: HttpStudyApi(client),
      storyApi: stories,
      generationApi: HttpGenerationApi(client),
      drafts: drafts,
      preferences: sharedPreferences,
    ),
  );
}
