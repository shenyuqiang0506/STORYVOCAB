import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {isTargetWord} from '../shared/cloze.mjs';
import {buildWordIndex, goalList, listProgress, planWordAddition, randomWords, recommendWords, validGoal} from '../shared/study-plan.mjs';

const data = JSON.parse(readFileSync(new URL('../shared/exam-words.json', import.meta.url)));
const index = buildWordIndex(data.groups);

test('flash mistakes must fit together, counting only unique new target words', () => {
    const selected = new Set(index.pools.get('cet4').slice(0, 29));
    const [existing, first, second] = index.pools.get('cet4').slice(28, 31);
    const picked = [existing.toUpperCase(), first, first.toUpperCase(), second];
    assert.deepEqual(planWordAddition(selected, picked), {available: 1, required: 2});
    assert.equal(selected.size, 29);
    assert.ok(!selected.has(first));
    selected.delete([...selected][0]);
    assert.deepEqual(planWordAddition(selected, picked), {words: [first, second]});
    selected.add(first).add(second);
    assert.deepEqual(planWordAddition(selected, picked), {words: []});
    assert.deepEqual(planWordAddition(selected, ['anotherword']), {available: 0, required: 1});
});

test('target word selection preserves spelling and rejects invalid groups without partial additions', () => {
    const selected = new Set(["don't"]);
    assert.deepEqual(planWordAddition(selected, ['Don’t', 'Recall', 'recall']), {words: ['Recall']});
    assert.deepEqual(planWordAddition(selected, ['Recall', 'two words']), {invalid: 'two words'});
    assert.deepEqual(planWordAddition(selected, ['a'.repeat(61)]), {invalid: 'a'.repeat(61)});
    assert.deepEqual(planWordAddition(selected, index.pools.get('cet4').slice(0, 31)), {available: 29, required: 31});
    assert.deepEqual([...selected], ["don't"]);
});

test('exam vocabulary has a pinned source, unique eligible headwords and independent tags', () => {
    assert.match(data.source, /skywind3000\/ECDICT\/tree\/[0-9a-f]{40}$/);
    assert.equal(data.license, readFileSync(new URL('../api/dictionary/LICENSE', import.meta.url), 'utf8'));
    assert.equal(index.byWord.size, 6158);
    for (const [id, words] of index.pools) {
        assert.equal(words.length, {cet4: 3846, cet6: 5406, ky: 4801}[id]);
        assert.equal(new Set(words).size, words.length);
        assert.ok(words.every(word => isTargetWord(word) && word.length <= 60));
    }
    assert.deepEqual(index.byWord.get('art'), ['cet4', 'ky']);
    assert.deepEqual(index.byWord.get('recall'), ['cet4', 'cet6', 'ky']);
    assert.deepEqual(index.byWord.get('constraint'), ['cet6']);
    assert.equal(index.byWord.get('b.c.'), undefined);
});

test('exam progress distinguishes practised and stable words, including zero and repeated case variants', () => {
    const mastery = [{word: 'Recall', level: 'mastered'}, {word: 'recall', level: 'mastered'},
        {word: 'art', level: 'learning'}, {word: 'constraint', level: 'mastered'}];
    assert.deepEqual(listProgress(index, 'cet4', mastery), {total: 3846, practiced: 2, mastered: 1});
    assert.deepEqual(listProgress(index, 'ky', []), {total: 4801, practiced: 0, mastered: 0});
});

test('random draws respect exclusions, the selection limit, and do not reorder the source', () => {
    const original = index.pools.get('cet6').slice();
    const selected = new Set(original.slice(0, 28));
    const recent = new Set(original.slice(28, 37));
    const draw = () => randomWords(index, 'cet6', selected, recent, () => 0);
    assert.deepEqual(draw(), original.slice(37, 39));
    selected.clear();
    const ten = draw();
    assert.equal(new Set(ten).size, 10);
    assert.ok(ten.every(word => !recent.has(word)));
    assert.deepEqual(index.pools.get('cet6'), original);
    assert.equal(randomWords(index, 'cet6', new Set(original.slice(0, 30)), recent).length, 0);
});

test('recommendations prioritize unpractised feedback, include due words and never invent missing data', () => {
    const today = [
        {spelling: 'recall', first_response: 'FORGET'}, {spelling: 'Art', first_response: 'VAGUE'},
        {spelling: 'address', first_response: 'FORGET'}, {spelling: 'hypothesis', first_response: 'FORGET'}
    ];
    const mastery = [{word: 'ability', is_due: true}, {word: 'abandon', level: 'struggling'},
        {word: 'art', level: 'learning'}, {word: 'academic', level: 'mastered'}];
    const recent = new Set(['recall']);
    const selected = new Set(['abandon']);
    assert.deepEqual(recommendWords(index, 'cet4', today, mastery, recent, selected, false),
        ['address', 'art', 'ability', 'recall']);
    assert.deepEqual(recommendWords(index, 'cet4', today, mastery, recent, selected, true),
        ['address', 'art', 'ability']);
    assert.deepEqual(recommendWords(index, 'cet4', [], [], recent, selected, false), []);
});

test('goals validate dates and topics and preserve separate postgraduate options', () => {
    assert.equal(goalList('考研英语一').id, 'ky');
    assert.equal(goalList('考研英语二').id, 'ky');
    assert.equal(goalList('日常英语'), undefined);
    const goal = {exam: '英语六级', date: '2028-02-29', topics: ['自然', '教育']};
    assert.ok(validGoal(goal));
    for (const invalid of [{date: '2027-02-29'}, {exam: '未知'}, {topics: ['教育', '教育']},
        {topics: ['科技', '经济', '健康', '自然']}, {topics: ['考试']}, {topics: '经济'}]) {
        assert.equal(validGoal({...goal, ...invalid}), false);
    }
});
