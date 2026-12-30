import 'dart:convert';
import 'dart:io';

import 'package:storyvocab_flutter/features/exams/exam_models.dart';

Future<void> main() async {
  var papers = 0, questions = 0, graded = 0;
  final subjects = <String>{};
  await for (final line
      in stdin.transform(utf8.decoder).transform(const LineSplitter())) {
    final sheet = Sheet(jsonDecode(line));
    if (sheet.questions.length != sheet.paper.size) {
      throw StateError(sheet.paper.title);
    }
    for (final item in sheet.questions) {
      final q = item.question, section = sheet.sections[item.section];
      final key = sheet.attempt!.score!.keys['${q.number}'];
      if (!section.written &&
          (!section.options(q).containsKey(key) ||
              section.order.contains(key))) {
        throw StateError('${sheet.paper.title} / ${q.number}');
      }
      if (section.kind == 'translation' &&
          sheet.attempt!.solutions['${q.number}']?['translation'] == null) {
        throw StateError('Missing reference in ${sheet.paper.title}');
      }
    }
    subjects.add(sheet.paper.exam);
    papers++;
    questions += sheet.questions.length;
    graded += sheet.attempt!.score!.total;
  }
  if (!subjects.containsAll(exams.keys) || papers < 16) {
    throw StateError('Incomplete input');
  }
  stdout.writeln(
    'Checked $papers papers, $questions questions and $graded objective keys.',
  );
}
