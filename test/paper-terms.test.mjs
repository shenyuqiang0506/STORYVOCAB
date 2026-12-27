import test from 'node:test';
import assert from 'node:assert/strict';
import {paperTerms} from '../api/paper-terms.mjs';
import {segmentText} from '../shared/cloze.mjs';

const question = (number,stem,options={})=>({number,stem,options});

test('paper terms group inflections and retain a usable surface without counting notes or copied translation prompts',()=>{
    const passage = 'The libraries changed. Libraries are changing. A teacher’s students were running.';
    const group = {kind:'translation',passage,questions:[question(46,'The libraries changed.')]};
    const rows = paperTerms({sheet:[group],solutions:{46:{translation:'confidential',explanation:'explanation'}}});
    assert.equal(rows.get('library').count,2);
    assert.equal(rows.get('library').source.surface,'libraries');
    assert.deepEqual([...rows.get('change').forms],['changed','changing']);
    assert.ok(rows.has('teacher') && rows.has('student') && rows.has('run'));
    for (const word of ['the','were','are','confidential','explanation','teach','chang']) assert.equal(rows.has(word),false);
});

test('bank and cloze count each option once and use the submitted form to restore a blank for practice',()=>{
    const paper = {sheet:[
        {kind:'bank',passage:'Smart 【26】 save water. Drivers 【27】 nearby.',choices:{A:'gardens',B:'park',C:'campus'},
            questions:[question(26,'Smart 【26】 save water.'),question(27,'Drivers 【27】 nearby.')]},
        {kind:'cloze',passage:'Scientists 【1】 leaves.',questions:[question(1,'第 1 空',{A:'collect',B:'share',C:'grow'})]}
    ]};
    const errors = new Map([[26,{number:26,key:'A',selected:'C',resolved:false}],
        [1,{number:1,key:'A',selected:'B',selections:new Set(['B','C']),resolved:true}]]);
    const rows = paperTerms(paper,errors,{26:'A',27:'B',1:'A'});
    assert.equal(rows.get('smart').count,1);
    assert.equal(rows.get('garden').count,1);
    assert.equal(rows.get('garden').source.en,'Smart gardens save water.');
    assert.equal(rows.get('park').source.en,'Drivers park nearby.');
    assert.equal(rows.get('campus').wrong.get(26),false);
    assert.equal(rows.get('park').wrong.size,0);
    assert.equal(rows.get('collect').source.en,'Scientists collect leaves.');
    assert.equal(rows.get('grow').wrong.get(1),true);
    assert.equal(rows.get('leaf').wrong.get(1),true);
});

test('matching and long reading associate only the relevant prompts, paragraphs and choices',()=>{
    const paper={sheet:[
        {kind:'matching',passage:'(41) Solar power\n[A] Clean energy\n[B] Fresh water\n[C] Practical examples',
            choices:{A:'Clean energy',B:'Fresh water',C:'Practical examples'},questions:[question(41,'Solar power')]},
        {kind:'longMatch',passage:'[A] Research takes time.\n[B] Children play.\n[C] Music matters.',
            choices:{A:'A',B:'B',C:'C'},questions:[question(36,'Knowledge requires patience.')]}
    ]};
    const errors = new Map([36,41].map(number=>[number,{number,key:'A',selected:'B',resolved:false}]));
    const rows = paperTerms(paper,errors);
    for(const word of ['energy','water','solar','research','child','knowledge']) {
        assert.equal(rows.get(word).count,1);
        assert.equal(rows.get(word).wrong.size,1);
    }
    assert.equal(rows.get('practical').wrong.size,0);
    assert.equal(rows.get('music').wrong.size,0);
});

test('bounded source excerpts remain usable for flash blanks and ignore unsupported mixed tokens',()=>{
    const passage = 'A café sample42. '+('Long passages '.repeat(80))+'volunteers '+('read books '.repeat(90))+'.';
    const rows = paperTerms({sheet:[{kind:'reading',passage,questions:[]}]});
    assert.ok(!rows.has('caf') && !rows.has('sample'));
    const {surface,en} = rows.get('volunteer').source;
    assert.ok(en.length<340);
    assert.ok(segmentText(en,[{word:surface}]).some(s=>s.group_id===1));
});
