// Pipe the student views into exam_fixtures.dart. No account or database is needed.
import {cetSamples} from '../../api/cet-samples.mjs';
import {cetWholeExample} from '../../api/cet-whole-example.mjs';
import {postgraduateSamples, englishTwoExample} from '../../api/postgraduate-samples.mjs';
import {parsePaper, studentSections, paperSolutions} from '../../shared/exam-paper.mjs';

const samples = [
  ...cetSamples, ...postgraduateSamples,
  cetWholeExample('cet4'), cetWholeExample('cet6'), englishTwoExample(),
];
for (const [i, sample] of samples.entries()) {
  const {source, answers, exam, title, kind, minutes} = sample;
  const {sections, issues, count} = parsePaper(source, answers, [], exam);
  if (issues.length) throw new Error(title + ' ' + issues.join(' '));
  const indices = sections.map((_, index) => index);
  const keys = Object.fromEntries(sections.flatMap(s =>
    ['translation','writing'].includes(s.kind) ? [] : s.questions.map(q => [q.number, q.answer])));
  const total = Object.keys(keys).length;
  console.log(JSON.stringify({
    _id: String(i), revision: 1, title, exam, kind, minutes, year: 2026, published_count: count,
    sections: studentSections(sections, indices), images: [],
    attempt: {
      id: 'fixture', run: 1, version: 1, responses: {}, section: 0, deadline: null,
      server_time: '2026-01-01T00:00:00Z', submitted_at: '2026-01-01T00:00:00Z',
      score: {total, correct: 0, wrong: 0, blank: total, keys},
      solutions: paperSolutions(sections, indices, true, true),
    },
  }));
}
