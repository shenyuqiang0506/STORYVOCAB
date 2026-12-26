import {wholePaper} from './fixtures/whole-paper.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {parsePaper, splitExamDocument, studentSections, paperSolutions} from '../shared/exam-paper.mjs';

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

test('inline keys and explanations accidentally pasted into a passage or option block review', () => {
    for (const key of ['答案：B', '【解析】理由', 'Answer: [B]', '参考译文：译文']) {
        const parsed = parsePaper(paper+'\n'+key, '21C 22B');
        assert.match(parsed.issues.join(' '), /第 22 题.*包含答案/);
    }
    assert.match(parsePaper('正确答案：C\n'+paper,'21C 22B').issues.join(' '), /原文中疑似包含答案/);
});

test('incomplete or duplicated questions cannot be approved', () => {
    assert.ok(parsePaper('reading only', '').issues.length);
    for (const broken of [paper.replace('22．', '21．'), paper.replace('D. All day', ''),
        paper.replace('C. Two hours', 'D. Two hours'), paper.replace('A library opens on Sunday.', '')]) {
        assert.ok(parsePaper(broken, '21C 22B').issues.length);
    }
    assert.equal(parsePaper(paper, '').answered, 0);
});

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

test('student sheet keeps original order and question numbers without keys or translations', () => {
    const {sections} = parsePaper(wholePaper());
    const selected = studentSections(sections, [8,6,1]);
    assert.deepEqual(selected.map(s=>s.kind), ['reading','translation','writing']);
    assert.deepEqual(selected.map(s=>s.questions[0].number), [21,46,52]);
    assert.equal(selected[0].questions[0].options.D, 'd');
    assert.doesNotMatch(JSON.stringify(selected), /译文|answer|explanation|sourceLine|试题答案/);
    assert.equal(sections[6].questions[0].answer, '译文46。');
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

test('publication separates translation rights, exact evidence and plain editorial notes', () => {
    const parsed = parsePaper(paper.replace('opens on Sunday.', 'opens on Sunday，too.'),
        '21C | 逐字，保留。 | 依据：opens on Sunday，too. | A：排除 | C: 符合\n22B | 依据: 不存在的句子');
    assert.deepEqual(parsed.issues,[]);
    assert.deepEqual(paperSolutions(parsed.sections,[0],false,true),{});
    const notes = paperSolutions(parsed.sections,[0,1],true,false);
    assert.deepEqual(notes[21],{explanation:'逐字，保留。',evidence:'opens on Sunday，too.',options:{A:'排除',C:'符合'}});
    assert.equal(notes[22].evidence,undefined);
    assert.match(notes[22].explanation,/不存在的句子/);
    const full = parsePaper(wholePaper()).sections;
    assert.deepEqual(paperSolutions(full,[6],true,false),{});
    assert.equal(paperSolutions(full,[6],false,true)[46].translation,'译文46。');
});
