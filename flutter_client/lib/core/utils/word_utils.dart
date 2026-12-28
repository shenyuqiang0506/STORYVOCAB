/// 与 `shared/cloze.mjs`、`shared/study-plan.mjs` 对齐的基础单词规则。
library;

const int maxTargetWords = 30;

final RegExp _targetPattern = RegExp(r"^[A-Za-z]+(?:[-'’][A-Za-z]+)*$");

String normalizeWord(String word) =>
    word.trim().toLowerCase().replaceAll('’', "'");

bool isTargetWord(String word) => _targetPattern.hasMatch(word);

bool isSelectableWord(String word) => word.length <= 60 && isTargetWord(word);

/// 把手动输入按空白、英文逗号或中文逗号拆成候选词。
List<String> splitManualWords(String raw) {
  final trimmed = raw.trim();
  if (trimmed.isEmpty) return const [];
  return trimmed
      .split(RegExp(r'[\s,，]+'))
      .where((word) => word.isNotEmpty)
      .toList(growable: false);
}

/// 与 Web 端一致：空行分段，去掉段首尾空白并忽略空段。
List<String> splitParagraphs(String value) {
  final trimmed = value.trim();
  if (trimmed.isEmpty) return const [];
  return trimmed
      .split(RegExp(r'\r?\n\s*\r?\n'))
      .map((paragraph) => paragraph.trim())
      .where((paragraph) => paragraph.isNotEmpty)
      .toList(growable: false);
}
