import test from 'node:test';
import assert from 'node:assert/strict';
import {parsePaper,splitExamDocument,studentSections,paperSolutions} from '../shared/exam-paper.mjs';
import {wholePaper} from './fixtures/whole-paper.mjs';

const blanks = Array.from({length:20},(_,i)=>'verb 【'+(i+1)+'】').join(' ');
const rows = Array.from({length:20},(_,i)=>(i+1)+'. [A] out [B] in [C] on [D] off').join('\n');
const options = [...'ABCDEFG'].map(k=>'['+k+'] Option '+k+'.').join('\n');
const five = Array.from({length:5},(_,i)=>'('+(41+i)+') Person '+(i+1)).join('\n');

const englishTwo = [
    wholePaper().split('## Part B')[0].replace('（一）','（二）'),
    '## Part B 多项对应',five,options,
    '## Section III Translation','46. Directions:','Translate the following text into Chinese.',
    'The shop opens at dawn.','<!-- page 8 -->','The baker is ready.',
    '## Section IV Writing','Part A','47. Directions: Write an email.','1) Invite a friend.','2) Give the date.',
    'Part B','48. Directions:','Describe the chart.','图示：Sales rose from 20 to 45.',
    '## 英语（二）试题答案','1-20 ABCDABCDABCDABCDABCD','21-40 DCBA DCBA DCBA DCBA DCBA','41-45 ADCGE',
    '## Section III Translation','46. 参考译文：小店在黎明时开门。','面包师已经准备好了。'
].join('\n');

test('English II separates one full translation and two writing prompts from objective sections and keys',()=>{
    const {exam,source,answers} = splitExamDocument(englishTwo);
    assert.equal(exam,'postgraduate2');
    const draft = parsePaper(source,answers);
    assert.deepEqual(draft.issues,[]);
    assert.deepEqual(parsePaper(englishTwo),draft);
    assert.equal(draft.count,48);
    assert.equal(draft.answered,46);
    const selected = studentSections(draft.sections,[6,7,8]);
    assert.deepEqual(selected.map(s=>[s.kind,s.questions[0].number]),[['translation',46],['writing',47],['writing',48]]);
    assert.match(selected[0].passage,/The shop opens at dawn\.\nThe baker is ready\./);
    assert.match(selected[1].passage,/Write an email\.\n1\) Invite a friend\.\n2\) Give the date\./);
    assert.doesNotMatch(selected[1].passage,/chart/);
    assert.match(selected[2].passage,/Sales rose/);
    assert.doesNotMatch(JSON.stringify(selected),/小店|面包师|answer"|explanation"/);
    assert.deepEqual(paperSolutions(draft.sections,[6],true,false),{});
    assert.deepEqual(paperSolutions(draft.sections,[7,8],true,true),{});
    assert.deepEqual(paperSolutions(draft.sections,[6,7,8],false,true),
        {46:{translation:'小店在黎明时开门。\n面包师已经准备好了。'}});
    for (const section of draft.sections.slice(6)) {
        assert.ok(source.split('\n')[section.sourceLine].startsWith(String(section.questions[0].number)));
    }
});

test('English II accepts separate keys, OCR headings, numbered prompts and clearly labelled unnumbered sections',()=>{
    const {source,answers} = splitExamDocument(englishTwo);
    const plain = source.replace('英语（二）','').replace('Section III','Section Ⅲ').replace('Section IV','Section Ⅳ');
    assert.equal(splitExamDocument(plain).exam,'postgraduate2');
    const variants = [
        [plain.replace('46. ','').replace('47. ','').replace('48. ',''),answers.replace('46. ','')],
        [plain.replace('46. Directions:','（46）').replace('47.','47．'),answers.replace('46. 参考译文：','46．\n')],
        [plain.replace('46.','４６．').replace('47.','４７．').replace('48.','４８．'),answers.replace('46.','４６．')],
        [source.replace('## Section III Translation','').replace('## Section IV Writing',''),answers.replace('## Section III Translation\n46. 参考译文：','46. ')],
    ];
    for (const [paper,key] of variants) {
        const parsed = parsePaper(paper,key);
        assert.deepEqual(parsed.issues,[]);
        assert.equal(parsed.sections[6].questions[0].answer,'小店在黎明时开门。\n面包师已经准备好了。');
    }
    const noDiagram = source.split('\n图示：')[0];
    assert.match(parsePaper(noDiagram,answers, [47]).issues.join(),/第 48 题需要配图/);
    assert.deepEqual(parsePaper(noDiagram,answers,[48]).issues,[]);
    const combined = englishTwo.replace('英语（二）试题答案','英语（二）参考答案').replace('46. 参考译文：','46. 译文中的');
    assert.equal(parsePaper(combined).sections[6].questions[0].answer,'译文中的小店在黎明时开门。\n面包师已经准备好了。');
});

test('English II distinguishes the two reading Part B formats from the later Part B essay',()=>{
    for (const [instructions,mode] of [
        ['Match each person with the appropriate statement.','correspondence'],
        ['Choose the most suitable heading for each paragraph.','heading']
    ]) {
        const paper = englishTwo.replace('Part B 多项对应','Part B (10 points)\n'+instructions)
            .replace('Part B\n48.', 'Part B (15 points)\n48.');
        const parsed = parsePaper(paper);
        assert.deepEqual(parsed.issues,[]);
        assert.equal(parsed.sections[5].mode,mode);
        assert.equal(parsed.sections[5].questions[0].stem,mode==='heading'?'第 41 空':'Person 1');
        assert.equal(parsed.sections[8].questions[0].number,48);
    }
});

test('English II blocks incomplete, conflicting or leaking subjective content',()=>{
    const {source,answers} = splitExamDocument(englishTwo);
    for (const broken of [source.replace('（二）','（一）'),source.replace('47.','48.'),source.replace('46.','49.'),
        source.replace('The shop opens at dawn.','').replace('The baker is ready.',''),
        source.replace(/Part A\n47\.[\s\S]*?Part B/,'Part B'), source.split('48.')[0],
        source.replace('Part B\n48.', 'Part A\n48.'),source.replace('46.','46.\n46.'),
        source+'\n参考译文\n私有内容',source+'\n参考范文：An essay.',source+'\n【参考译文】隐私内容']) {
        assert.ok(parsePaper(broken,answers).issues.length,broken.slice(-300));
    }
    for (const keys of [answers.split('46.')[0],answers+'\n46. 重复',answers+'\n47. Essay',
        answers.replace(/46\. 参考译文：[\s\S]*/,'46. A'),answers+'\nSection IV Writing\nSample essay',
        answers+'\n【参考范文】An essay.',answers+'\n48. 范文']) {
        assert.ok(parsePaper(source,keys).issues.length,keys);
    }
    assert.ok(parsePaper(source,answers,[],'postgraduate1').issues.length);
});

test('postgraduate cloze can be reviewed on its own with four choices for each of 20 gaps',()=>{
    const paper = '英语（二）\n完形填空\n'+blanks+'\n'+rows;
    const keys = '1A | 动词短语\n2-20 BCDABCDABCDABCDABCD';
    const parsed = parsePaper(paper,keys);
    assert.deepEqual(parsed.issues,[]);
    assert.equal(parsed.answered,20);
    const [sheet] = studentSections(parsed.sections,[0]);
    assert.equal(sheet.kind,'cloze');
    assert.equal(sheet.questions[19].options.D,'off');
    assert.match(sheet.passage,/【20】/);
    assert.doesNotMatch(sheet.passage,/\[A\]/);
    assert.equal(paperSolutions(parsed.sections,[0],true,false)[1].explanation,'动词短语');
    for (const broken of [paper.replace('【1】','【2】'),paper.replace('20.','21.'),paper.replace(' [D] off','')]) {
        assert.ok(parsePaper(broken,keys).issues.length);
    }
});

test('new-type sets retain the prompts, choices and supplied positions without disclosing the key',()=>{
    for (const [name,mode] of [['段落填空','gap'],['小标题匹配','heading'],['多项对应','correspondence'],['段落排序','order']]) {
        const source = '新题型 · '+name+'\n'+(mode==='order'?'排序框：B 41 42 43 F 44 45':five)+'\n'+options;
        const parsed = parsePaper(source,'41-45 ADCGE');
        assert.deepEqual(parsed.issues,[]);
        const [sheet] = studentSections(parsed.sections,[0]);
        assert.equal(sheet.kind,'matching');
        assert.equal(sheet.mode,mode);
        assert.equal(sheet.choices.G,'Option G.');
        assert.doesNotMatch(JSON.stringify(sheet),/"answer"|explanation|ADCGE/);
        if (mode==='order') {
            assert.deepEqual(sheet.order,['B',41,42,43,'F',44,45]);
            for (const bad of ['BDCGE','ADCFE']) assert.ok(parsePaper(source,'41-45 '+bad).issues.length);
            assert.ok(parsePaper(source.replace('43 F','43 B'),'41-45 ADCGE').issues.length);
        } else assert.ok(parsePaper(source.replace('(42)','(41)'),'41-45 ADCGE').issues.length);
        if (mode==='correspondence') assert.equal(sheet.questions[1].stem,'Person 2');
        for (const bad of ['ADCGA','ADCZE']) assert.ok(parsePaper(source,'41-45 '+bad).issues.length);
        assert.ok(parsePaper(source.replace('[G]','[F]'),'41-45 ADCGE').issues.length);
    }
    const [order] = studentSections(parsePaper(wholePaper()).sections,[5]);
    assert.deepEqual(order.order,[41,'E',42,43,44,45]);
});

test('both original postgraduate cloze sets have 20 solvable gaps with individual reasons',async ()=>{
    const {postgraduateSamples} = await import('../api/postgraduate-samples.mjs');
    for (const exam of ['postgraduate1','postgraduate2']) {
        const {source,answers} = postgraduateSamples.find(s=>s.exam===exam && s.kind==='cloze');
        const draft = parsePaper(source,answers);
        assert.deepEqual(draft.issues,[]);
        assert.equal(draft.answered,20);
        for (const q of draft.sections[0].questions) {
            assert.equal(new Set(Object.values(q.options)).size,4);
            assert.ok(q.options[q.answer] && q.explanation.length>12);
        }
    }
});

test('original matching sets cover the two exam formats and cite their actual text',async ()=>{
    const {postgraduateSamples} = await import('../api/postgraduate-samples.mjs');
    const modes = {postgraduate1:[],postgraduate2:[]};
    for (const set of postgraduateSamples.filter(s=>s.kind==='matching')) {
        const draft = parsePaper(set.source,set.answers);
        assert.deepEqual(draft.issues,[]);
        const [group] = draft.sections;
        modes[set.exam].push(group.mode);
        const notes = paperSolutions(draft.sections,[0],true,false);
        assert.equal(Object.keys(notes).length,5);
        for (const note of Object.values(notes)) assert.ok(note.explanation && note.evidence,set.title);
    }
    assert.deepEqual(modes,{postgraduate1:['gap','order','heading'],postgraduate2:['heading','correspondence']});
});

test('each postgraduate reading module spans Text 1–4 and pins all twenty explanations to their own passage',async ()=>{
    const {postgraduateSamples} = await import('../api/postgraduate-samples.mjs');
    for (const exam of ['postgraduate1','postgraduate2']) {
        const module = postgraduateSamples.find(s=>s.exam===exam && s.kind==='reading');
        assert.ok(module);
        const parsed = parsePaper(module.source,module.answers);
        assert.deepEqual(parsed.issues,[]);
        assert.equal(parsed.answered,20);
        assert.deepEqual(parsed.sections.map(s=>s.questions.length),[5,5,5,5]);
        const sheet = studentSections(parsed.sections,[0,1,2,3]);
        const notes = paperSolutions(parsed.sections,[0,1,2,3],true,false);
        assert.doesNotMatch(JSON.stringify(sheet),/"answer"|explanation|依据/);
        for (const section of sheet) for (const q of section.questions) {
            assert.equal(new Set(Object.values(q.options)).size,4);
            assert.ok(notes[q.number]?.explanation && notes[q.number].evidence,exam+' '+q.number);
            assert.ok(section.passage.includes(notes[q.number].evidence));
        }
    }
});

test('objective sections import together for either exam, without silently discarding a missing section',async ()=>{
    const {postgraduateSamples} = await import('../api/postgraduate-samples.mjs');
    for (const [exam,cover,variant] of [['postgraduate1','英语（一）','段落填空'],['postgraduate2','英语（二）','多项对应']]) {
        const sets = postgraduateSamples.filter(p=>p.exam===exam);
        const cloze = sets.find(s=>s.kind==='cloze');
        const reading = sets.find(s=>s.kind==='reading');
        const matching = sets.find(s=>s.source.startsWith('新题型 · '+variant));
        const text = [cover,cloze.source.replace('完形填空','Section I Use of English'),
            'Section II Reading Comprehension','Part A',reading.source,matching.source.replace('新题型 ·','Part B'),
            '参考答案',cloze.answers,reading.answers,matching.answers].join('\n');
        const draft = parsePaper(text);
        assert.deepEqual(draft.issues,[]);
        assert.equal(draft.answered,45);
        assert.deepEqual(draft.sections.map(s=>s.questions.length),[20,5,5,5,5,5]);
        const selected = studentSections(draft.sections,[2,5]);
        assert.equal(selected[0].questions[0].number,26);
        assert.equal(selected[1].questions[0].number,41);
        assert.equal(selected[1].mode,exam==='postgraduate1'?'gap':'correspondence');
        assert.ok(parsePaper(text.replace(reading.source,'').replace(reading.answers,'')).issues.length);
        assert.ok(parsePaper(text.replace('参考答案','Section III Translation\n46. Directions:\nTranslate.\n参考答案')).issues.length);
        const readingOnly = parsePaper(cover+'\nSection II Reading Comprehension\nPart A\n'+reading.source,reading.answers);
        assert.deepEqual(readingOnly.issues,[]);
    }
});
