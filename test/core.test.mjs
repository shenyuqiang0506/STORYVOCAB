import assert from 'node:assert/strict';
import test from 'node:test';
import { closeSpelling, missingWords, scoreAnswers, segmentText } from '../shared/cloze.mjs';
import {reviewSchedule} from '../api/reviews.mjs';
import { importStory, generateStory, generationAvailability, ownStory, translateReadingParagraph } from '../api/stories.mjs';
import { configureMaimemo, readToday } from '../api/maimemo.mjs';
import { studyDate } from '../api/study.mjs';
import { findWord } from '../api/dictionary.mjs';

const vocabulary = [{ word: 'art' }, { word: "don't" }];

test('close spelling is a one-edit hint, including declared forms, without granting credit', () => {
  const entry = {word: 'run', forms: ['running']};
  for (const word of ['RUnn', 'ru', 'sun', 'runing']) {
    assert.equal(closeSpelling(word, entry), true);
    assert.equal(scoreAnswers([entry], {1: word}).correct_count, 0);
  }
  for (const word of ['', '  ', 'Run', 'Running', 'urn', 'other']) assert.equal(closeSpelling(word, entry), false);
});

test('review dates use Beijing midnight, require due answers and restart on a mistake', async () => {
  const attempts = [];
  const answer = (day, correct, word = 'Art') => attempts.push({
    checked_at: new Date(Date.UTC(2026, 0, day, 15, 59)), words: [word], answer_items: [{group_id: 1, correct}]
  });
  const after = day => reviewSchedule(attempts, new Date(Date.UTC(2026, 0, day, 16)));
  answer(1, false);
  answer(1, true);
  assert.deepEqual((await after(1)).due, ['Art']);
  answer(2, true, 'art');
  answer(3, true);
  assert.equal((await after(3)).next_date, '2026-01-05');
  assert.deepEqual((await after(4)).due, ['art']);
  answer(5, true);
  assert.equal((await after(5)).next_date, '2026-01-12');
  answer(12, true);
  assert.equal((await after(12)).pending, 0);
  answer(13, false);
  answer(14, true);
  answer(15, false);
  assert.deepEqual((await after(15)).due, ['Art']);
});

test('matching and scoring share word groups and preserve original spelling', () => {
  const en = '“Art” and partial art-house: don’t forget Art [here].';
  const segments = segmentText(en, vocabulary);
  assert.equal(segments.map(({ text }) => text).join(''), en);
  assert.deepEqual(segments.flatMap(({ text, group_id }) => group_id ? [[text, group_id]] : []), [['Art', 1], ['don’t', 2], ['Art', 1]]);
  assert.equal(scoreAnswers(vocabulary, { 1: '  ART ', 2: 'don’t' }).correct_count, 2);
  assert.equal(scoreAnswers(vocabulary, { 1: 'partial' }).correct_count, 0);
});

test('import checks coverage and preserves unmatched Chinese paragraphs', () => {
  const story = importStory({ en_paragraphs: ['Art.', 'Don’t.'], zh_paragraphs: ['艺术。', '', '附注。'], vocabulary });
  assert.equal(story.paragraphs[1].zh, undefined);
  assert.deepEqual(story.extra_zh, ['附注。']);
  assert.throws(() => importStory({ en_paragraphs: ['Partial; don’t.'], vocabulary }), /缺少目标词 art/);
});

test('declared inflections share one blank and only forms used in the text become answers', () => {
  const vocabulary = [{word: 'run', forms: ['ran', 'RAN', 'running', 'runs']}, {word: 'race', forms: ['races']}];
  const story = importStory({en_paragraphs: ['I ran two races.', 'Running is fun.'], vocabulary});
  assert.deepEqual(story.vocabulary[0], {word: 'run', forms: ['ran', 'running']});
  assert.deepEqual(segmentText('RAN, races, running!', story.vocabulary).filter(s => s.group_id).map(s => s.group_id), [1, 2, 1]);
  assert.deepEqual(missingWords([{en: 'outran racing ran-away'}], vocabulary), ['run', 'race']);
  assert.equal(scoreAnswers(story.vocabulary, {1: ' run ', 2: 'race'}).correct_count, 2);
  assert.equal(scoreAnswers(story.vocabulary, {1: 'RUNNING', 2: 'Races'}).correct_count, 2);
  assert.equal(scoreAnswers(story.vocabulary, {1: 'runs', 2: ''}).correct_count, 0);
  assert.throws(() => importStory({en_paragraphs: ['Run a race.'], vocabulary: [
    {word: 'run', forms: ['ran away']}, {word: 'race'}
  ]}), /词形/);
});

test('ambiguous inflections never count twice and an explicit headword owns its spelling', () => {
  const vocabulary = [{word: 'axis', forms: ['axes']}, {word: 'axe', forms: ['Axes']}];
  assert.deepEqual(missingWords([{en: 'Axes.'}], vocabulary), ['axis', 'axe']);
  assert.equal(scoreAnswers(vocabulary, {1: 'axes', 2: 'axes'}).correct_count, 0);
  const explicit = [...vocabulary, {word: 'axes'}];
  assert.equal(segmentText('Axes', explicit)[0].group_id, 3);
  assert.deepEqual(scoreAnswers(explicit, {1: 'axes', 2: 'axes', 3: 'axes'}).answer_items.map(a => a.correct),
    [false, false, true]);
});

test('saved AI exercises remove bold markers around blanks, sentences, and ordinary words', async () => {
  const en = 'The prevailing **Hypothesis** is debated when ease of access **collides** with deep processing.';
  const zh = '当便利性与深度处理发生**冲突**时，这个假设就会受到质疑。';
  const story = {
    paragraphs: [{ en, zh, sentences: [{ en, zh }] }],
    vocabulary: [{ word: 'hypothesis' }]
  };
  const id = '507f1f77bcf86cd799439011';
  const dbFor = source => ({ collection: () => ({ findOne: async () => ({ story, source }) }) });

  const saved = await ownStory(dbFor('ai'), 'test-user', id);
  const paragraph = saved.story.paragraphs[0];
  const visibleCloze = segmentText(paragraph.en, story.vocabulary)
    .map(({ text, group_id }) => group_id ? `[blank ${group_id}]` : text).join('');
  assert.equal(visibleCloze, 'The prevailing [blank 1] is debated when ease of access collides with deep processing.');
  assert.equal(paragraph.zh, '当便利性与深度处理发生冲突时，这个假设就会受到质疑。');
  assert.equal(paragraph.sentences[0].en, 'The prevailing Hypothesis is debated when ease of access collides with deep processing.');
  assert.equal(paragraph.sentences[0].zh, '当便利性与深度处理发生冲突时，这个假设就会受到质疑。');
  assert.equal((await ownStory(dbFor('import'), 'test-user', id)).story.paragraphs[0].en, en);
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

test('model output retries once when invalid, truncated, or missing a target', async () => {
  const configuration = { AI_MODE: 'compatible', AI_MODEL: 'local-test', AI_API_KEY: 'fixture', AI_BASE_URL: 'https://test.invalid/v1' };
  const original = Object.fromEntries(Object.keys(configuration).map(key => [key, process.env[key]]));
  Object.assign(process.env, configuration);
  const result = { title: 'A sketch', paragraphs: [{sentences: [
    {en: '**Art** helps me **recall** the scene.', zh: '**艺术**帮我回想那一幕。'},
    {en: 'A * stays.', zh: '保留星号。'}
  ]}],
    vocabulary: [{ word: 'art', meaning: '艺术' }, { word: 'recall', meaning: '回想' }] };
  const asResponse = (content, finish_reason = 'stop') => Response.json({ choices: [{ message: { content }, finish_reason }] });
  try {
    const responses = [asResponse('{', 'length'), asResponse(JSON.stringify(result))];
    const story = await generateStory({ words: ['recall', 'art'] }, async () => responses.shift());
    assert.deepEqual(story.story.vocabulary.map(item => item.word), ['recall', 'art']);
    assert.deepEqual(story.story.paragraphs, [{
      en: 'Art helps me recall the scene. A * stays.', zh: '艺术帮我回想那一幕。保留星号。',
      sentences: [
        {en: 'Art helps me recall the scene.', zh: '艺术帮我回想那一幕。'},
        {en: 'A * stays.', zh: '保留星号。'}
      ]
    }]);
    assert.equal(responses.length, 0);
    let attempts = 0;
    await assert.rejects(generateStory({ words: ['art', 'recall'] }, async () => {
      attempts++;
      return asResponse(attempts === 1 ? 'not json' :
        JSON.stringify({...result, paragraphs: [{sentences: [{en: 'Art.', zh: '艺术。'}]}]}));
    }), { code: 'model_invalid_story' });
    assert.equal(attempts, 2);
  } finally {
    for (const [key, value] of Object.entries(original)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test('exam reading can use the regular model or DeepSeek Pro with thinking', async t => {
  const configuration = { AI_MODE: 'compatible', AI_MODEL: 'deepseek-flash', AI_API_KEY: 'fixture', AI_BASE_URL: 'https://api.deepseek.com/v1' };
  const original = Object.fromEntries(Object.keys(configuration).map(key => [key, process.env[key]]));
  Object.assign(process.env, configuration);
  t.after(() => {
    for (const [key, value] of Object.entries(original)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  const result = { title: 'A sketch', paragraphs: [{sentences: [{en: 'Art helps me recall the scene.', zh: '艺术帮我回想那一幕。'}]}],
    vocabulary: [{ word: 'art', meaning: '艺术' }, { word: 'recall', meaning: '回想' }] };
  const calls = [];
  const request = async (url, { body }) => {
    calls.push({ url, ...JSON.parse(body) });
    return Response.json({ choices: [{ message: { content: JSON.stringify(result) } }] });
  };
  const exam = { words: ['art', 'recall'], level: '高级', style: '考研英语阅读' };
  const regular = await generateStory(exam, request);
  const deep = await generateStory({ ...exam, deep_thinking: true }, request);

  assert.equal(generationAvailability().deep_thinking_model, 'deepseek-v4-pro');
  assert.equal(regular.model, 'deepseek-flash');
  assert.equal(calls[0].model, 'deepseek-flash');
  assert.deepEqual(calls[0].thinking, { type: 'disabled' });
  assert.equal(deep.model, 'deepseek-v4-pro');
  assert.equal(deep.prompt_version, 'postgraduate-reading-v6');
  assert.equal(deep.deep_thinking, true);
  assert.equal(calls[1].url, 'https://api.deepseek.com/v1/chat/completions');
  assert.equal(calls[1].model, 'deepseek-v4-pro');
  assert.deepEqual(calls[1].thinking, { type: 'enabled' });
  assert.match(calls[1].messages[0].content, /postgraduate English entrance exam/);
  assert.match(calls[1].messages[0].content, /Pair each English sentence with its own Chinese translation/);
  assert.match(calls[1].messages[0].content, /Do not add Markdown/);

  process.env.AI_BASE_URL = 'https://api.deepseek.com.example.invalid/v1';
  assert.equal(generationAvailability().deep_thinking_model, null);
  await assert.rejects(generateStory({ ...exam, deep_thinking: true }, request), { code: 'deep_thinking_unavailable' });
  await assert.rejects(generateStory({ ...exam, deep_thinking: 'true' }, request), { code: 'invalid_input' });
  assert.equal(calls.length, 2);
});

test('exam generation retries undeclared forms and preserves valid forms from draft and supplement', async t => {
  const env = {AI_MODE: 'compatible', AI_MODEL: 'test-model', AI_API_KEY: 'fixture', AI_BASE_URL: 'https://test.invalid/v1'};
  const previous = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
  Object.assign(process.env, env);
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  const words = ('opponent militant dignity vegetation clay albeit reliance swarm alleviate mobilise culprit eternal humble feather accompany ' +
    'constraint nuance threshold adaptive emerge sustain insight deliberate infer preserve assess coherent subtle conscience initiative').split(' ');
  const vocabulary = words.map(word => ({word, meaning: '测试释义'}));
  const draft = {
    title: 'A test passage', vocabulary: vocabulary.map(item =>
      item.word === 'feather' ? {...item, forms: ['feathers', 'invalid form', null]} : item),
    paragraphs: [{sentences: [
      {en: 'Opponents and swarms.', zh: '测试译文。'},
      {en: words.filter(word => !['opponent', 'swarm'].includes(word)).join(', ').replace('feather', 'feathers') + '.', zh: '词表译文。'}
    ]}]
  };
  const requests = [];
  const story = await generateStory({words, style: '考研英语阅读'}, async (_url, {body}) => {
    const payload = JSON.parse(body);
    requests.push(payload);
    const answer = requests.length === 1 ? draft : {
      title: 'A supporting example',
      vocabulary: [{word: 'opponent', meaning: '对手', forms: ['opponents']}, {word: 'swarm', meaning: '群'}],
      paragraphs: [{sentences: [{en: 'The opponents could see a swarm.', zh: '修正后的测试译文。'}]}]
    };
    return Response.json({choices: [{message: {content: JSON.stringify(answer)}, finish_reason: 'stop'}]});
  });
  assert.equal(requests.length, 2);
  assert.equal(requests[0].max_tokens, 4096);
  const first = JSON.parse(requests[0].messages[1].content);
  const second = JSON.parse(requests[1].messages[1].content);
  assert.deepEqual(first.paragraph_targets.flat(), words);
  assert.deepEqual(second.words, ['opponent', 'swarm']);
  const {correction} = second;
  assert.deepEqual(correction.missing, ['opponent', 'swarm']);
  assert.deepEqual(correction.draft, draft);
  assert.deepEqual(story.story.vocabulary.map(({word}) => word), words);
  const {paragraphs} = story.story;
  assert.deepEqual(paragraphs[0].sentences, draft.paragraphs[0].sentences);
  const en_paragraphs = paragraphs.map(({en}) => en);
  assert.deepEqual(story.story.vocabulary[0].forms, ['opponents']);
  assert.deepEqual(story.story.vocabulary.find(item => item.word === 'feather').forms, ['feathers']);
  const imported = importStory({en_paragraphs, vocabulary: story.story.vocabulary});
  assert.equal(imported.vocabulary.length, 30);
  assert.equal(scoreAnswers(imported.vocabulary, {30: 'initiative'}).correct_count, 1);
  assert.throws(() => importStory({
    en_paragraphs: [...en_paragraphs, 'Another.'], vocabulary: [...vocabulary, {word: 'another'}]
  }), /2–30/);
});

test('legacy reading fills missing sentences by index and keeps existing sentence translations', async t => {
  const configuration = {AI_MODE: 'compatible', AI_MODEL: 'local-test', AI_API_KEY: 'fixture', AI_BASE_URL: 'https://test.invalid/v1'};
  for (const [key, value] of Object.entries(configuration)) {
    const previous = process.env[key];
    process.env[key] = value;
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
  }
  const paragraph = {
    en: 'Dr. Liu saw art. He remembered it. Next he painted.',
    zh: '刘博士看到了艺术，回想起来后开始画画。',
    sentences: [
      {en: 'Dr. Liu saw art. He remembered it.', zh: '刘博士看到了艺术，也记得它。'},
      {en: 'Next he painted.', zh: '接着他作画了。'}
    ]
  };
  const modelResponse = translations => Response.json({
    choices: [{message: {content: JSON.stringify({translations})}, finish_reason: 'stop'}]
  });
  let reservations = 0;
  const reserve = () => { reservations++; };
  const sentences = await translateReadingParagraph(paragraph, reserve, async (_url, {body}) => {
    const {messages} = JSON.parse(body);
    assert.match(messages[0].content, /Do not add Markdown/);
    assert.deepEqual(JSON.parse(messages[1].content), {
      context: paragraph.en, reference: paragraph.zh,
      sentences: [{index: 0, en: 'Dr. Liu saw art.'}, {index: 1, en: 'He remembered it.'}]
    });
    return modelResponse([{index: 1, zh: '他**记得**它。'}, {index: 0, zh: '刘博士看到了**艺术**。'}]);
  });
  assert.deepEqual(sentences, [
    {en: 'Dr. Liu saw art.', zh: '刘博士看到了艺术。'},
    {en: 'He remembered it.', zh: '他记得它。'},
    {en: 'Next he painted.', zh: '接着他作画了。'}
  ]);
  assert.deepEqual(await translateReadingParagraph({...paragraph, sentences}, reserve, () => assert.fail('Already translated')), sentences);
  assert.equal(reservations, 1);
  await assert.rejects(translateReadingParagraph(paragraph, reserve, async () =>
    modelResponse([{index: 0, zh: '刘博士看到了艺术。'}, {index: 0, zh: '重复项。'}])), {code: 'model_invalid_translation'});
});

test('the bundled dictionary resolves UK spellings and common inflected word forms', () => {
  const entry = findWord('Mobilise');
  assert.equal(entry.word, 'mobilise');
  assert.match(entry.meaning, /动员/);
  assert.equal(findWord('Mobilised')?.word, 'mobilise');
  assert.equal(findWord('Mobilising')?.word, 'mobilise');
  assert.equal(findWord('theories')?.word, 'theory');
  assert.equal(findWord('collides')?.word, 'collide');
  assert.equal(findWord('sidestepped')?.word, 'sidestep');
  assert.equal(findWord('sidestepping')?.word, 'sidestep');
  assert.equal(findWord('trendier')?.word, 'trendy');
  assert.equal(findWord('slimmest')?.word, 'slim');
  assert.equal(findWord('zzznotaword'), null);
});
