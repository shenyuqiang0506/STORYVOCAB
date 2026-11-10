import assert from 'node:assert/strict';
import test from 'node:test';
import { scoreAnswers, segmentText, toMarkji } from '../shared/cloze.mjs';
import { importStory, generateStory } from '../api/stories.mjs';
import { configureMaimemo, maimemoRequest, readToday } from '../api/maimemo.mjs';
import { studyDate } from '../api/study.mjs';

const vocabulary = [{ word: 'art' }, { word: "don't" }];

test('matching, scoring, and Markji share word groups and preserve original spelling', () => {
  const en = '“Art” and partial art-house: don’t forget Art [here].';
  const segments = segmentText(en, vocabulary);
  assert.equal(segments.map(({ text }) => text).join(''), en);
  assert.deepEqual(segments.flatMap(({ text, group_id }) => group_id ? [[text, group_id]] : []), [['Art', 1], ['don’t', 2], ['Art', 1]]);
  assert.equal(scoreAnswers(vocabulary, { 1: '  ART ', 2: 'don’t' }).correct_count, 2);
  assert.equal(scoreAnswers(vocabulary, { 1: 'partial' }).correct_count, 0);
  assert.equal(toMarkji({ vocabulary, paragraphs: [{ en }] }), '“[F#1#Art]” and partial art-house: [F#2#don’t] forget [F#1#Art] \\[here\\].');
  assert.throws(() => toMarkji({ vocabulary, paragraphs: [{ en: 'Art\n---\ndon’t' }] }), /单独一行/);
  assert.throws(() => toMarkji({ vocabulary, paragraphs: [{ en: 'Art \\[ and don’t' }] }), /反斜杠/);
});

test('import checks coverage and preserves unmatched Chinese paragraphs', () => {
  const story = importStory({ en_paragraphs: ['Art.', 'Don’t.'], zh_paragraphs: ['艺术。', '', '附注。'], vocabulary });
  assert.equal(story.paragraphs[1].zh, undefined);
  assert.deepEqual(story.extra_zh, ['附注。']);
  assert.throws(() => importStory({ en_paragraphs: ['Partial; don’t.'], vocabulary }), /缺少目标词 art/);
});

test('Beijing midnight defines the snapshot day and absent feedback stays null', async () => {
  assert.equal(studyDate(new Date('2026-11-09T15:59:59Z')), '2026-11-09');
  assert.equal(studyDate(new Date('2026-11-09T16:00:00Z')), '2026-11-10');
  const { items } = await readToday(undefined, 'fixture');
  assert.equal(items[0].first_response, 'FORGET');
  assert.equal(items[1].first_response, 'VAGUE');
  assert.equal(items.find(item => item.spelling === 'sketch').first_response, null);
});

test('today sync reads the live data envelope and preserves the first response', async t => {
  configureMaimemo({ collection: () => ({ updateOne: async () => ({ matchedCount: 1 }) }) });
  t.mock.method(globalThis, 'fetch', async () => Response.json({ data: { today_items: [
    { voc_id: 'test-id', voc_spelling: 'art', order: 1, first_response: 'FORGET', is_new: false, is_finished: true },
  ] } }));
  const { items } = await readToday('test-token', 'token');
  assert.deepEqual(items, [
    { voc_id: 'test-id', spelling: 'art', order: 1, first_response: 'FORGET', is_new: false, is_finished: true },
  ]);
});

test('Markji requests accept both documented fields and the data envelope', async t => {
  configureMaimemo({ collection: () => ({ updateOne: async () => ({ matchedCount: 1 }) }) });
  const decks = { decks: [{ id: 'deck', name: 'Test deck' }] };
  const card = { card: { id: 'new-card' } };
  const requests = [Response.json(decks), Response.json({ data: card })];
  t.mock.method(globalThis, 'fetch', async () => requests.shift());

  assert.deepEqual(await maimemoRequest('test-token', '/api/v1/markji/decks'), decks);
  assert.deepEqual(await maimemoRequest('test-token', '/api/v1/markji/decks/deck/chapters/chapter/cards', {
    method: 'POST', write: true, body: { deck: 'deck', chapter: 'chapter', card: { content: '[F#1#art]', grammar_version: 1 } },
  }), card);
});

test('model output retries once when invalid, truncated, or missing a target', async () => {
  const configuration = { AI_MODE: 'compatible', AI_MODEL: 'local-test', AI_API_KEY: 'fixture', AI_BASE_URL: 'https://test.invalid/v1' };
  const original = Object.fromEntries(Object.keys(configuration).map(key => [key, process.env[key]]));
  Object.assign(process.env, configuration);
  const result = { title: 'A sketch', paragraphs: [{ en: 'Art helps me recall the scene.', zh: '艺术帮我回想那一幕。' }],
    vocabulary: [{ word: 'art', meaning: '艺术' }, { word: 'recall', meaning: '回想' }] };
  const asResponse = (content, finish_reason = 'stop') => Response.json({ choices: [{ message: { content }, finish_reason }] });
  try {
    const responses = [asResponse('{', 'length'), asResponse(JSON.stringify(result))];
    const story = await generateStory({ words: ['recall', 'art'] }, async () => responses.shift());
    assert.deepEqual(story.story.vocabulary.map(item => item.word), ['recall', 'art']);
    assert.equal(responses.length, 0);
    let attempts = 0;
    await assert.rejects(generateStory({ words: ['art', 'recall'] }, async () => {
      attempts++;
      return asResponse(attempts === 1 ? 'not json' : JSON.stringify({ ...result, paragraphs: [{ en: 'Art.', zh: '艺术。' }] }));
    }), { code: 'model_invalid_story' });
    assert.equal(attempts, 2);
  } finally {
    for (const [key, value] of Object.entries(original)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
