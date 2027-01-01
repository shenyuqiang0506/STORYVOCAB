part of 'story.dart';

class ReadingWord {
  ReadingWord(this.key, this.sentence, this.position, this.target);
  final String key;
  final int sentence, position;
  final bool target;
  final forms = <String>{};
  final marks = <String>{};
  int frequency = 0;
}

class ReadingIndex {
  ReadingIndex(Story story) {
    final cloze = Cloze(story.vocabulary);
    int sentence = 0;
    final locations = <String, int>{};
    for (final lines in story.reading.lines) {
      for (final line in lines) {
        sentence++;
        for (final match in Cloze.tokens.allMatches(line.en)) {
          locations.putIfAbsent(normalizeWord(match[0]!), () => sentence);
        }
      }
    }
    for (final paragraph in story.paragraphs) {
      for (final match in _tokens(paragraph)) {
        total++;
        final surface = normalizeWord(match[0]!);
        final group = cloze.groupFor(surface);
        final key = group == null
            ? surface
            : normalizeWord(story.vocabulary[group - 1].word);
        final entry = words.putIfAbsent(
          key,
          () => ReadingWord(key, locations[surface] ?? 0, total, group != null),
        );
        entry.frequency++;
        entry.forms.add(surface);
        entry.marks.addAll(story.reading.marks[surface] ?? {});
        entry.marks.addAll(story.reading.marks[key] ?? {});
      }
    }
  }
  final words = <String, ReadingWord>{};
  int total = 0;

  final savedHere = <String>{};
  void addSaved(Iterable<(String, int)> origins) {
    for (final item in origins) {
      savedHere.add(item.$1);
      words[item.$1]?.marks.add('saved');
    }
  }
}

Iterable<RegExpMatch> _tokens(Paragraph paragraph) => Cloze.tokens
    .allMatches(paragraph.segments.map((s) => s.text).join())
    .where((m) => isSelectableWord(m[0]!));

extension ReadingPractice on Story {
  // shared/cloze.mjs counts selectable tokens across the original paragraphs.
  Story withBlanks(List<int> positions) {
    if (positions.isEmpty || positions.length > maxTargetWords) malformed();
    final blanks = <StoryWord>[];
    final targets = <StoryWord>[];
    final result = <Paragraph>[];
    final seen = <String>{};
    final cloze = Cloze(vocabulary);
    int position = 0;
    for (final paragraph in paragraphs) {
      final text = paragraph.segments.map((s) => s.text).join();
      int cursor = 0;
      final segments = <Segment>[];
      for (final match in _tokens(paragraph)) {
        position++;
        if (blanks.length >= positions.length ||
            position != positions[blanks.length]) {
          continue;
        }
        final surface = match[0]!;
        final group = cloze.groupFor(surface);
        final target = group == null ? null : vocabulary[group - 1];
        if (!seen.add(normalizeWord(target?.word ?? surface))) malformed();
        if (cursor < match.start) {
          segments.add((
            text: text.substring(cursor, match.start),
            group: null,
          ));
        }
        blanks.add(StoryWord(surface, meaning: target?.meaning ?? ''));
        targets.add(target ?? blanks.last);
        segments.add((text: surface, group: blanks.length));
        cursor = match.end;
      }
      if (cursor < text.length) {
        segments.add((text: text.substring(cursor), group: null));
      }
      result.add((segments: segments, translation: paragraph.translation));
    }
    if (blanks.length != positions.length) malformed();
    return Story._(
      summary,
      reading,
      result,
      blanks,
      extraZh,
      tags,
      List.unmodifiable(positions),
      targets,
    );
  }
}
