/// 目标词与释义，用于选词、导入表单与导入请求。
class VocabularyEntry {
  const VocabularyEntry({required this.word, this.meaning = ''});

  final String word;
  final String meaning;

  VocabularyEntry copyWith({String? word, String? meaning}) =>
      VocabularyEntry(word: word ?? this.word, meaning: meaning ?? this.meaning);

  Map<String, dynamic> toJson() => {
    'word': word,
    if (meaning.trim().isNotEmpty) 'meaning': meaning.trim(),
  };

  factory VocabularyEntry.fromJson(Map<String, dynamic> json) =>
      VocabularyEntry(
        word: json['word']?.toString() ?? '',
        meaning: json['meaning']?.toString() ?? '',
      );

  @override
  bool operator ==(Object other) =>
      other is VocabularyEntry && other.word == word && other.meaning == meaning;

  @override
  int get hashCode => Object.hash(word, meaning);

  @override
  String toString() => 'VocabularyEntry($word)';
}
