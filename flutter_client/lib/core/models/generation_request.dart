import 'dart:convert';
import 'dart:math';

import '../utils/word_utils.dart';

const levels = ['初级', '中级', '高级'];
const storyStyles = ['生活故事', '旅行见闻', '校园故事', '四级英语阅读', '六级英语阅读', '考研英语阅读'];

class GenerationRequest {
  GenerationRequest({
    required List<String> words,
    this.level = '中级',
    this.style = '生活故事',
    this.deepThinking = false,
    List<String> topics = const [],
    String? id,
  }) : words = List.unmodifiable(words),
       topics = List.unmodifiable(topics),
       id = id ?? _newId();

  final String id;
  final List<String> words;
  final String level;
  final String style;
  final bool deepThinking;
  final List<String> topics;

  static String _newId() {
    final random = Random.secure();
    return List.generate(
      16,
      (_) => random.nextInt(256).toRadixString(16).padLeft(2, '0'),
    ).join();
  }

  // 与 api/stories.mjs 的指纹保持一致，词序和主题顺序都参与比较。
  Map<String, dynamic> get input => {
    'words': words,
    'level': level,
    'style': style,
    'deep_thinking': deepThinking,
    if (topics.isNotEmpty) 'topics': topics,
  };

  bool sameInput(GenerationRequest other) =>
      jsonEncode(input) == jsonEncode(other.input);

  Map<String, dynamic> toJson() => {
    'request_id': id,
    'background': true,
    ...input,
  };

  factory GenerationRequest.fromJson(Map data) {
    final id = data['request_id'] as String;
    final words = List<String>.from(data['words'] as List);
    if (!RegExp(r'^[a-zA-Z0-9-]{8,80}$').hasMatch(id) ||
        words.length < 2 ||
        words.length > maxTargetWords ||
        !words.every(isSelectableWord) ||
        !levels.contains(data['level']) ||
        !storyStyles.contains(data['style'])) {
      throw const FormatException('生成草稿无效');
    }
    return GenerationRequest(
      id: id,
      words: words,
      level: data['level'] as String,
      style: data['style'] as String,
      deepThinking: data['deep_thinking'] as bool,
      topics: List<String>.from(data['topics'] as List? ?? const []),
    );
  }
}
