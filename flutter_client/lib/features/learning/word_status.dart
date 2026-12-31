import '../../core/network/api_client.dart';
import 'learning_models.dart';

extension WordStatusQuery on ApiClient {
  Future<Map<String, String>> spellingStatuses(Set<String> spellings) async {
    final forms = spellings.toList()..sort();
    final states = <String, String>{};
    for (int start = 0; start < forms.length; start += 1000) {
      final batch = forms.skip(start).take(1000).toList();
      final result = await post(
        '/study/word-status',
        body: {'spellings': batch},
      );
      for (final item in rows(result['items'])) {
        states[requiredText(item['spelling'])] = field(item['status']);
      }
    }
    return states;
  }
}
