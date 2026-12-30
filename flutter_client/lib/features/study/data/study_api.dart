import '../../../core/network/api_client.dart';
import 'study_models.dart';
import 'today.dart';

abstract class StudyApi {
  Future<StudySnapshot> fetchToday();

  Future<StudySnapshot> syncToday();
  Future<MemoProgress> progress();
  Future<List<DifficultWord>> difficult();
  Future<ReviewSummary> reviews();
}

class HttpStudyApi implements StudyApi {
  HttpStudyApi(this._client);

  final ApiClient _client;

  @override
  Future<MemoProgress> progress() async =>
      MemoProgress.fromJson(await _client.get('/study/progress'));
  @override
  Future<List<DifficultWord>> difficult() async =>
      DifficultWord.parse(await _client.get('/study/recent-difficult'));
  @override
  Future<ReviewSummary> reviews() async =>
      ReviewSummary.fromJson(await _client.get('/reviews'));

  @override
  Future<StudySnapshot> fetchToday() async {
    final data = await _client.get('/study/today');
    return StudySnapshot.fromJson(data);
  }

  @override
  Future<StudySnapshot> syncToday() async {
    final data = await _client.post('/study/sync');
    return StudySnapshot.fromJson(data);
  }
}
