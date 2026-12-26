import test from 'node:test';
import assert from 'node:assert/strict';
import {cetSamples} from '../api/cet-samples.mjs';
import {parsePaper,studentSections,paperSolutions,splitExamDocument} from '../shared/exam-paper.mjs';

const letters = [...'ABCDEFGHIJKLMNO'];
const bank = ['Section A 选词填空','A bus 【26】 the town. __27__ 【28】 【29】 【30】 【31】 【32】 【33】 【34】 【35】.',
    'Word Bank',letters.map((l,i)=>l+') '+['runs','built','posts','quiet','unlike','offer','case','area','fast','below','set','night','send','fewer','joins'][i]).join(' ')].join('\n');
const matching = ['Section B 长篇阅读','From the city','[A] Small towns have buses.', 'And parks.',
    ...letters.slice(1,12).map(l=>l+') Paragraph '+l+'.'),
    ...letters.slice(0,10).map((l,i)=>(36+i)+'. Statement '+l+'.')].join('\n');
const bankKeys = '26O | 动词 | O: 正确\n27-35 ABCDEFGHI';
const longKeys = '36A | 依据: Small towns have buses. | A: 同义改写\n37-45 LABDEFGHI';

test('CET reading sections retain the word bank and numbered statements, with answers gated',()=>{
    const parsed = parsePaper(bank+'\n'+matching,bankKeys+'\n'+longKeys);
    assert.deepEqual(parsed.issues,[]);
    assert.equal(parsed.answered,20);
    const sections = studentSections(parsed.sections,[0,1]);
    assert.deepEqual(sections.map(s=>s.kind),['bank','longMatch']);
    assert.equal(sections[0].choices.O,'joins');
    assert.equal(Object.keys(sections[0].choices).length,15);
    assert.match(sections[0].passage,/【27】/);
    assert.equal(sections[1].questions[9].number,45);
    assert.equal(sections[1].questions[9].stem,'Statement J.');
    assert.match(sections[1].passage,/\[A\] Small towns have buses.\s+And parks./);
    assert.equal(Object.keys(sections[1].choices).length,12);
    assert.doesNotMatch(JSON.stringify(sections),/answer|explanation|同义改写|依据|动词/);
    const notes = paperSolutions(parsed.sections,[0,1],true,false);
    assert.equal(notes[26].options.O,'正确');
    assert.equal(notes[36].evidence,'Small towns have buses.');
});

test('CET rejects repeated word keys, damaged banks, invalid labels and incomplete passages',()=>{
    for (const [source,keys] of [
        [bank.replace('O) joins',''),bankKeys],[bank.replace('O) joins','O) built'),bankKeys],
        [bank.replace('【26】','【27】'),bankKeys],[bank,bankKeys.replace('26O','26A')],
        [bank,bankKeys.replace('26O','26Z')],[matching,longKeys.replace('36A','36P')],
        [matching.replace('B) Paragraph','A) Paragraph'),longKeys],
        [matching.replace('45. Statement J.',''),longKeys],[matching+'\n答案：36A',longKeys]
    ]) assert.ok(parsePaper(source,keys).issues.length,source);
    assert.deepEqual(parsePaper(bank,bankKeys).issues,[]);
    assert.ok(parsePaper(bank.replace('【26】','【026】'),bankKeys).issues.length);
    assert.ok(parsePaper(matching.replace('[A]','[a]'),longKeys).issues.length);
    assert.deepEqual(parsePaper(matching,longKeys).issues,[]);
});

test('each original CET set has ten explanations and each match cites the source passage',()=>{
    for (const {source,answers,kind} of cetSamples) {
        const parsed = parsePaper(source,answers);
        assert.deepEqual(parsed.issues,[]);
        assert.equal(parsed.answered,10);
        const notes = Object.values(paperSolutions(parsed.sections,[0],true,false));
        assert.equal(notes.length,10);
        assert.ok(notes.every(n=>n.explanation && (kind==='bank'||n.evidence)));
    }
});

test('CET cover, attached key and a following reading section stay separate',()=>{
    const reading = 'Section C\nPassage One\nSome text.\n46. Question?\n[A] one [B] two [C] three [D] four';
    const text = ['2024年全国大学英语六级考试',bank,matching,reading,'参考答案',bankKeys,longKeys,'46D'].join('\n');
    const doc = splitExamDocument(text);
    assert.equal(doc.exam,'cet6');
    assert.equal(doc.year,'2024');
    const parsed = parsePaper(text);
    assert.deepEqual(parsed.issues,[]);
    assert.equal(parsed.answered,21);
    assert.deepEqual(studentSections(parsed.sections,[0,1,2]).map(s=>s.kind),['bank','longMatch','reading']);
});

test('a general multiple-choice passage titled Section A keeps its original format',()=>{
    const parsed = parsePaper('Section A\nA report.\n1. What?\n[A] one [B] two [C] three [D] four','1B');
    assert.deepEqual(parsed.issues,[]);
    assert.equal(studentSections(parsed.sections,[0])[0].kind,'reading');
});
