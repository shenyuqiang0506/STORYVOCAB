import 'package:flutter_test/flutter_test.dart';
import 'package:storyvocab_flutter/core/utils/word_utils.dart';

void main() {
  test('normalizeWord 统一大小写、空白与弯撇号', () {
    expect(normalizeWord('  Don’t '), "don't");
    expect(normalizeWord('ART'), 'art');
  });

  test('目标词只接受英文单词、词内连字符与撇号', () {
    expect(isTargetWord('art'), isTrue);
    expect(isTargetWord("don't"), isTrue);
    expect(isTargetWord('don’t'), isTrue);
    expect(isTargetWord('well-known'), isTrue);
    expect(isTargetWord('art recall'), isFalse);
    expect(isTargetWord('art1'), isFalse);
    expect(isTargetWord(''), isFalse);
    expect(isTargetWord('中文'), isFalse);
    expect(isSelectableWord('a' * 60), isTrue);
    expect(isSelectableWord('a' * 61), isFalse);
  });

  test('手动输入按空白与中英文逗号拆分', () {
    expect(splitManualWords('art, recall，quiet   story'), [
      'art',
      'recall',
      'quiet',
      'story',
    ]);
    expect(splitManualWords('   '), isEmpty);
  });

  test('段落按空行拆分并去掉首尾空白与空段', () {
    expect(splitParagraphs('  first line\n\nsecond line \n \n third  '), [
      'first line',
      'second line',
      'third',
    ]);
    expect(splitParagraphs('single paragraph'), ['single paragraph']);
    expect(splitParagraphs('   '), isEmpty);
  });
}
