import assert from 'node:assert/strict';
import test from 'node:test';
import {parsePaper, splitExamDocument} from '../shared/exam-paper.mjs';

const paper = `Text 1
A library opens on Sunday.
21. When does it open?
[A] Monday [B] Tuesday
[C] Sunday [D] Friday
Passage Two
The wait lasted an hour.
22． How long did they wait?
A. Ten
minutes
B. One hour
C. Two hours
D. All day`;

test('paper separates passages, joins wrapped options and matches answers by number', () => {
    const draft = parsePaper(paper, '22B 21C');
    assert.deepEqual(draft.issues, []);
    assert.equal(draft.sections.length, 2);
    assert.equal(draft.sections[0].questions[0].answer, 'C');
    assert.equal(draft.sections[1].questions[0].options.A, 'Ten minutes');
    assert.equal(draft.sections[1].questions[0].answer, 'B');
    assert.equal(draft.answered, 2);
    assert.equal(parsePaper(paper, '21. C | Sunday is named in the passage.\n22[B]')
        .sections[0].questions[0].explanation, 'Sunday is named in the passage.');
});

test('paper flags missing, conflicting and orphaned keys without shifting subsequent answers', () => {
    const draft = parsePaper(paper.replace('22．', '23．'), '21C 21B 22A 23D');
    assert.equal(draft.sections[0].questions[0].answer, undefined);
    assert.equal(draft.sections[1].questions[0].answer, 'D');
    const errors = draft.issues.join(' ');
    assert.match(errors, /重复.*21|21.*重复/);
    assert.match(errors, /22.*题|题.*22/);
    assert.match(errors, /没有对应/);
    assert.match(parsePaper(paper, 'ABCD').issues.join(' '), /格式/);
});

test('incomplete or duplicated questions cannot be approved', () => {
    assert.ok(parsePaper('reading only', '').issues.length);
    for (const broken of [paper.replace('22．', '21．'), paper.replace('D. All day', ''),
        paper.replace('C. Two hours', 'D. Two hours'), paper.replace('A library opens on Sunday.', '')]) {
        assert.ok(parsePaper(broken, '21C 22B').issues.length);
    }
    assert.equal(parsePaper(paper, '').answered, 0);
});

function wholePaper() {
    const list = (start, length, format) => Array.from({length}, (_, i) => format(start + i)).join('\n');
    const cells = list(1, 20, n => '<tr><td>' + n + '.</td><td>[A] a</td><td>[B] b</td><td>[C] c</td><td>[D] d</td></tr>');
    return [
        '# 2020年全国硕士研究生招生考试', '英语（一）', '1. Cover note',
        '## Section I Use of English', '## Directions:', 'Choose.',
        list(1, 20, n => 'Word $ \\underline{' + n + '} $'), '<table>' + cells + '</table>',
        '## Section II Reading Comprehension', '## Part A', '## Directions:', 'Choose.',
        list(1, 4, i => '## Text ' + i + '\nA short passage.\n---\n<!-- page 5 -->\n' +
            list(16 + i * 5, 5, n => n + '. Question?\n[A] a [B] b [C] c [D] d')),
        '## Part B', 'For questions 41-45, fill the numbered boxes. Paragraph E has been correctly placed.',
        '排序框：41 → E → 42 → 43 → 44 → 45', ...[...'ABCDEFG'].map(letter => '[' + letter + '] Paragraph.'),
        '## Part C', list(46, 5, n => '(' + n + ') <u>Translate this.</u>'),
        '## Part A', '## 51. Directions:', 'Write a notice.',
        '## Part B', '## 52. Directions:', 'Describe the drawing.\n1) Describe.\n2) Comment.', '图示：A bird.',
        '# 2020 年全国硕士研究生入学统一考试', '', '英语（一）试题答案', '## Section I Use of English',
        '1-20 ABCDABCDABCDABCDABCD', '## Section II Reading Comprehension', '## Part A',
        '21-40 DCBA DCBA DCBA DCBA DCBA', '## Part B', '41-45 AFGBC', '## Part C',
        list(46, 5, n => n + '. 译文' + n + '。')
    ].join('\r\n');
}

test('Markdown imports a whole English I paper with a separate answer page and no writing keys', () => {
    const raw = wholePaper();
    const {source, answers, year, exam} = splitExamDocument(raw);
    assert.equal(year, '2020');
    assert.equal(exam, 'postgraduate1');
    assert.ok(!source.includes('试题答案') && answers.includes('试题答案'));
    const parsed = parsePaper(source, answers);
    assert.deepEqual(parsed.issues, []);
    assert.deepEqual(parsePaper(raw, ''), parsed);
    assert.equal(parsed.count, 52);
    assert.equal(parsed.answered, 50);
    assert.deepEqual(parsed.sections.map(s => s.questions.length), [20, 5, 5, 5, 5, 5, 5, 1, 1]);
    assert.match(parsed.sections[0].passage, /【20】/);
    assert.equal(parsed.sections[0].questions[0].options.B, 'b');
    assert.equal(parsed.sections[1].questions[0].answer, 'D');
    assert.equal(parsed.sections[5].questions[2].answer, 'G');
    assert.equal(parsed.sections[6].questions[0].answer, '译文46。');
    assert.match(parsed.sections.at(-1).passage, /2\) Comment/);
});

test('missing visuals and ambiguous OCR do not silently pass review', () => {
    const raw = wholePaper().replace(/排序框：.+|图示：.+|<\/?u>/g, '').replace('$ \\underline{11} $', '11');
    const result = parsePaper(raw, '');
    assert.equal(result.count, 52);
    for (const word of ['排序框', '图示', '划线', '11']) assert.ok(result.issues.some(s => s.includes(word)), word);
    assert.ok(parsePaper(raw.replaceAll('（一）', '（二）'), '').issues.some(s => s.includes('英语二')));
    assert.ok(parsePaper(wholePaper().replace('41-45 AFGBC', '41-45 AFGBA'), '').issues.length);
});

test('an original illustration replaces only the matching question’s missing illustration notice', () => {
    const raw = wholePaper().replace('图示：A bird.', '');
    assert.deepEqual(parsePaper(raw, '', [52]).issues, []);
    assert.match(parsePaper(raw, '', [51]).issues.join(' '), /第 52 题需要配图/);
    assert.match(parsePaper(raw, '', [53]).issues.join(' '), /第 53 题.*原图/);
});

test('range keys cannot shift later answers or use invalid choices', () => {
    const result = parsePaper('## ' + paper, '21-22 AC');
    assert.deepEqual(result.issues, []);
    assert.equal(result.sections[0].questions[0].answer, 'A');
    for (const raw of ['21-22 C', '21-22 CDE', '21-22 CE', '21-22 CD\n22C']) {
        assert.ok(parsePaper(paper, raw).issues.length);
    }
});
