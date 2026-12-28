import '../../../core/network/api_client.dart';
import 'study_models.dart';

abstract class StudyApi {
  Future<StudySnapshot> fetchToday();

  Future<StudySnapshot> syncToday();
}

class HttpStudyApi implements StudyApi {
  HttpStudyApi(this._client);

  final ApiClient _client;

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
