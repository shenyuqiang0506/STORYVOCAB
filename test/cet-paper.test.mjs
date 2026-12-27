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

const rows = (start,count,stem='')=>Array.from({length:count},(_,i)=>
    (start+i)+'. '+stem+' A) Train B) Bus C) Boat D) Car').join('\n');
const listening = ['Part II Listening Comprehension (25 minutes)','Section A','Directions: Listen carefully.',
    'Questions 1 and 2 are based on the following news report.',rows(1,7),
    'Section B',rows(8,8,'How did he travel?'),'Section C',rows(16,10)].join('\n');
const source = ['# 2025年6月大学英语四级考试','## Part Ⅰ Writing (30 minutes)',
    'Directions: Write an essay on the value of walking.','Use examples from your experience.',
    listening,'## Part III Reading Comprehension (40 minutes)',bank,matching,'Section C',
    'Directions: Read the passages.','Passage One','A traveller arrives.',rows(46,5,'How did he travel?'),
    'Passage Two','A family leaves.',rows(51,5,'What did they choose?'),
    '## Part Ⅳ Translation (30 minutes)','Directions: Translate the following passage into English.',
    '江边有座小镇。','<!-- page 12 -->','离开小镇的人常常想念这里。'].join('\n');
const reference = 'A small town stands by the river.\nThose who leave often miss it.';
const answers = ['Part II Listening Comprehension','1-25 ABCD ABCD ABCD ABCD ABCD ABCD A',
    'Part III Reading Comprehension','Section A',bankKeys,'Section B',longKeys,'Section C',
    '46. A | 材料中的交通方式','47-55 BCDABCDAB','Part IV Translation','参考译文：'+reference].join('\n');

test('CET whole papers keep writing, listening, three reading sections and a separate English reference',()=>{
    for (const exam of ['cet4','cet6']) {
        const raw = source.replace('四级',exam==='cet4'?'四级':'六级')+'\n## 参考答案\n'+answers;
        const doc = splitExamDocument(raw);
        assert.equal(doc.exam,exam);
        const parsed = parsePaper(raw);
        assert.deepEqual(parsed.issues,[]);
        assert.deepEqual(parsePaper(doc.source,doc.answers,[],exam),parsed);
        assert.equal(parsed.count,57);
        assert.equal(parsed.answered,56);
        const sheet = studentSections(parsed.sections,[0,1,2,3,4,5,6]);
        assert.deepEqual(sheet.map(s=>s.kind),['writing','listening','bank','longMatch','reading','reading','translation']);
        assert.deepEqual(sheet.map(s=>s.questions.length),[1,25,10,10,5,5,1]);
        assert.deepEqual(sheet.map(s=>s.questions[0].number),[56,1,26,36,46,51,57]);
        assert.match(sheet[0].passage,/Use examples/);
        assert.doesNotMatch(sheet[0].passage,/Listen carefully/);
        assert.equal(sheet[1].questions[6].options.D,'Car');
        assert.equal(sheet[1].questions[7].stem,'How did he travel?');
        assert.doesNotMatch(sheet[5].questions[4].options.D,/小镇/);
        assert.match(sheet[6].passage,/江边有座小镇。\n离开小镇/);
        assert.ok(parsed.sections.every(s=>Number.isInteger(s.sourceLine)));
        assert.doesNotMatch(JSON.stringify(sheet),/Those who leave|材料中的交通方式|"answer"|"explanation"/);
        assert.deepEqual(paperSolutions(parsed.sections,[6],true,false),{});
        assert.deepEqual(paperSolutions(parsed.sections,[0,1,4],false,true),{});
        assert.deepEqual(paperSolutions(parsed.sections,[6],false,true),{57:{translation:reference}});
        assert.equal(paperSolutions(parsed.sections,[4],true,false)[46].explanation,'材料中的交通方式');
    }
});

test('CET written practice preserves 26–55 without listening and accepts separate answer pages',()=>{
    const keys = answers.slice(answers.indexOf('Part III')).replace('Part IV Translation\n参考译文：','57. ');
    const written = source.replace(listening,'');
    for (const paper of [written,source.replace(listening,'Part II Listening Comprehension\n听力略')]) {
        const parsed = parsePaper(paper,keys);
        assert.deepEqual(parsed.issues,[]);
        assert.equal(parsed.count,32);
        assert.equal(parsed.sections[1].questions[0].number,26);
        assert.equal(parsed.sections.at(-1).questions[0].answer,reference);
    }
    const chart = written.replace('value of walking','chart below');
    assert.match(parsePaper(chart,keys).issues.join(),/配图/);
    assert.deepEqual(parsePaper(chart,keys,[56]).issues,[]);
    assert.deepEqual(parsePaper(chart.replace('Use examples','图示：A rose from 5 to 7.\nUse examples'),keys).issues,[]);
    assert.ok(parsePaper(written,answers).issues.length);
});

test('CET text extractions keep headings, numbered options and private answer pages separate',()=>{
    const pdf = source.replace('长篇阅读','⻓篇阅读').replace('小镇','⼩镇');
    assert.deepEqual(parsePaper(pdf,answers),parsePaper(source,answers));
    const raw = source.replace('大学英语四级考试','CET-6')
        .replace('Part Ⅰ Writing','Part Ⅰ\nWriting')
        .replace('1.  A)', '1.A)').replace('【26】','$\\underline{26}$')
        .replace('Part Ⅳ Translation','Part Ⅳ\nTranslation');
    const combined = raw+'\n## 2025年6月大学英语六级考试真题参考答案\nPart I Writing\nA private model essay.\n'+
        answers.replace('参考译文：','Reference Translation: ');
    const doc = splitExamDocument(combined);
    assert.equal(doc.exam,'cet6');
    assert.doesNotMatch(doc.source,/private model/);
    const parsed = parsePaper(combined);
    assert.deepEqual(parsed.issues,[]);
    assert.equal(parsed.sections[1].questions[0].options.A,'Train');
    assert.equal(parsed.sections.at(-1).questions[0].answer,reference);
    assert.doesNotMatch(JSON.stringify(parsed.sections),/private model/);
    const omitted = source.replace(listening,'Part II Listening Comprehension（略）');
    assert.deepEqual(parsePaper(omitted,answers.slice(answers.indexOf('Part III'))).issues,[]);
});

test('CET whole paper review rejects incomplete parts, answer leaks and non-English references',()=>{
    for (const broken of [
        source.replace('## Part Ⅰ Writing (30 minutes)',''),source.replace('Part Ⅳ Translation','Part III Reading Comprehension'),
        source.replace('Part Ⅳ Translation','Part IV Translation\nPart IV Translation'),source.split('江边')[0],
        source.replace('Section B 长篇阅读','Section A'),source.replace('51. What','52. What'),
        source.replace('25.  A)','25.  B)'),source.replace('Part II Listening Comprehension (25 minutes)',''),
        source.replace(listening,'Part II Listening Comprehension\nSection A\n1. [A] one'),
        source.replace('Use examples','参考范文：A private essay\nUse examples'),source+'\n参考译文：Private text.',
        source+'\nReference Translation: A hidden solution.',source.replace('Use examples','Sample essay: A private essay'),
    ]) assert.ok(parsePaper(broken,answers).issues.length,broken.slice(-200));
    for (const broken of [answers.split('Part IV')[0],answers.replace(reference,'这不是英文。'),
        answers.replace(reference,'B'),answers+'\n参考译文：Another version.',answers+'\n56. A sample essay.',
        answers+'\n解析：不能公开',answers+' | 解析：不能公开',answers+'\nPart I Writing\nPrivate draft']) {
        assert.ok(parsePaper(source,broken).issues.length,broken);
    }
    assert.ok(parsePaper(source,answers,[],'cet6').issues.length);
});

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
