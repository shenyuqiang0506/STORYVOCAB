import test from 'node:test';
import assert from 'node:assert/strict';
import {parsePaper,studentSections,paperSolutions} from '../shared/exam-paper.mjs';
import {wholePaper} from './fixtures/whole-paper.mjs';

const blanks = Array.from({length:20},(_,i)=>'verb 【'+(i+1)+'】').join(' ');
const rows = Array.from({length:20},(_,i)=>(i+1)+'. [A] out [B] in [C] on [D] off').join('\n');
const options = [...'ABCDEFG'].map(k=>'['+k+'] Option '+k+'.').join('\n');
const five = Array.from({length:5},(_,i)=>'('+(41+i)+') Person '+(i+1)).join('\n');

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
