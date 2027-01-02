import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {promisify} from 'node:util';
import { blankHint, closeSpelling, spellingIssue, inferVocabularyForms, missingWords, scoreAnswers, segmentText } from '../shared/cloze.mjs';
import { clientIp, normalizeIp } from '../api/client-ip.mjs';
import { registerEmailAuth } from '../api/email-auth.mjs';
import { HttpError, isServerFault } from '../api/errors.mjs';
import { findMasteryForWord, invalidateUserReviews, reviewSchedule, userReviews } from '../api/reviews.mjs';
import { extractStorySentencesForWord, importStory, generateStory, generationAvailability, ownStory, translateReadingParagraph, wordContexts } from '../api/stories.mjs';
import { configureMaimemo, readToday } from '../api/maimemo.mjs';
import { studyDate } from '../api/study.mjs';
import { findWord, pickDistractors } from '../api/dictionary.mjs';

const vocabulary = [{ word: 'art' }, { word: "don't" }];

test('close spelling is a one-edit hint, including declared forms, without granting credit', () => {
  const entry = {word: 'run', forms: ['running']};
  for (const word of ['RUnn', 'ru', 'sun', 'runing', 'urn']) {
    assert.equal(closeSpelling(word, entry), true);
    assert.equal(scoreAnswers([entry], {1: word}).correct_count, 0);
  }
  for (const word of ['', '  ', 'Run', 'Running', 'other']) assert.equal(closeSpelling(word, entry), false);
});

test('blank hints describe the actual spelling without revealing the word or its variants', () => {
  const entry = {word:'receive', forms:['received'], meaning:'接收，收到（receive / RECEIVED）'};
  assert.deepEqual(blankHint('Received',entry),{meaning:'接收，收到（~ / ~）',initial:'R',letters:8});
  assert.deepEqual(blankHint('receive',entry),{meaning:'接收，收到（~ / ~）',initial:'r',letters:7});
  assert.deepEqual(blankHint('well-being',{word:'well-being'}),{meaning:'',initial:'w',letters:9});
  assert.deepEqual(blankHint('don’t',{word:"don't",meaning:"  don't  "}),{meaning:'',initial:'d',letters:4});
  assert.deepEqual(blankHint('I',{word:'I',meaning:'我'}),{meaning:'我',initial:'',letters:1});
  assert.equal(blankHint('run',{word:'run',meaning:'进行（~ a test），running time'}).meaning,'进行（~ a test），running time');
});

test('a single spelling slip is explained without changing the exact grade', () => {
  const entry = {word:'receive',forms:['received']};
  for (const [answer,kind,at,expected] of [
    ['  RECIEVE ', 'transposed', 3, 'receive'], ['erceive','transposed',0,'receive'],
    ['receiev','transposed',5,'receive'], ['recieved','transposed',3,'received'],
    ['reeive','missing',2,'receive'], ['receiv','missing',6,'receive'],
    ['xreceive','extra',0,'receive'], ['receivee','extra',7,'receive'], ['receiva','replaced',6,'receive']
  ]) {
    assert.deepEqual(spellingIssue(answer,entry),{kind,at,expected},answer);
    assert.equal(closeSpelling(answer,entry),true);
    assert.equal(scoreAnswers([entry],{1:answer}).correct_count,0);
  }
  for (const answer of ['', ' ', 'receive', 'RECEIVED', 'receevi', 'recivee', 'recieev', 'remove']) {
    assert.equal(spellingIssue(answer,entry),null,answer);
  }
  assert.equal(spellingIssue("Don’T",{word:"don't"}),null);
  assert.equal(spellingIssue("do'nt",{word:"don't"}),null);
  assert.equal(spellingIssue('on-ed',{word:'one-d'}),null);
  assert.equal(spellingIssue('read',{word:'read',forms:['reads']}),null);
  assert.equal(spellingIssue('ab',{word:'ba',forms:['ab']}),null);
  assert.equal(spellingIssue('adopt',{word:'adapt'}).kind,'replaced');
  assert.equal(scoreAnswers([{word:'adapt'},{word:'adopt'}],{1:'adopt',2:'adapt'}).correct_count,0);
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
  assert.equal(deep.prompt_version, 'postgraduate-reading-v7');
  assert.match(calls[1].messages[0].content, /350–420/);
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
  for (const [style, expected] of [['四级英语阅读', /CET-4.*220–280/], ['六级英语阅读', /CET-6.*280–350/]]) {
    await generateStory({...exam, style, topics: ['教育']}, request);
    const messages = calls.at(-1).messages;
    assert.match(messages[0].content, expected);
    assert.deepEqual(JSON.parse(messages[1].content).preferred_topics, ['教育']);
  }
  await assert.rejects(generateStory({...exam, topics: ['unapproved']}, request), {code: 'invalid_input'});
  assert.equal(calls.length, 4);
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
  assert.equal(findWord("author's")?.word, 'author');
  assert.equal(findWord('author’s')?.word, 'author');
  assert.equal(findWord('zzznotaword'), null);
});

test('manual paste infers regular inflections and possessives without attaching ambiguous forms', () => {
  const paragraphs = [{en: "She recalled the author’s central hypotheses while axes lay nearby."}];
  const inferred = inferVocabularyForms(paragraphs, [
    {word: 'recall'}, {word: 'author'}, {word: 'hypothesis'}, {word: 'axis'}, {word: 'axe'}
  ]);
  assert.deepEqual(inferred[0].forms, ['recalled']);
  assert.deepEqual(inferred[1].forms, ['author’s']);
  assert.deepEqual(inferred[2].forms, ['hypotheses']);
  assert.equal(inferred[3].forms, undefined);
  assert.equal(inferred[4].forms, undefined);

  const story = importStory({
    en_paragraphs: ["Critics recalled the author's stance on competing hypotheses."],
    vocabulary: [{word: 'recall'}, {word: 'author'}, {word: 'hypothesis'}]
  });
  assert.deepEqual(story.vocabulary, [
    {word: 'recall', forms: ['recalled']},
    {word: 'author', forms: ["author's"]},
    {word: 'hypothesis', forms: ['hypotheses']},
  ]);
  assert.equal(scoreAnswers(story.vocabulary, {1: 'recall', 2: 'author', 3: 'hypotheses'}).correct_count, 3);
  assert.equal(scoreAnswers(story.vocabulary, {1: 'recalled', 2: "author's", 3: 'hypothesis'}).correct_count, 3);
});

test('clientIp honors TRUST_PROXY_IP over HTTP and normalizes IPv6 and IPv4-mapped addresses', t => {
  const prev = process.env.TRUST_PROXY_IP;
  t.after(() => {
    if (prev === undefined) delete process.env.TRUST_PROXY_IP;
    else process.env.TRUST_PROXY_IP = prev;
  });
  const reqFor = (realIp, socketIp = '172.18.0.5') => ({
    ip: socketIp,
    get: header => header.toLowerCase() === 'x-real-ip' ? realIp : undefined
  });

  process.env.TRUST_PROXY_IP = 'true';
  const httpOrigin = new URL('http://127.0.0.1:15173');
  assert.equal(clientIp(reqFor('203.0.113.8'), httpOrigin), '203.0.113.8');
  assert.equal(clientIp(reqFor('::ffff:203.0.113.8'), httpOrigin), '203.0.113.8');
  assert.equal(clientIp(reqFor('2001:0db8:0000:0000::0001'), httpOrigin), '2001:db8::1');
  assert.equal(normalizeIp('2001:db8:0::1'), '2001:db8::1');

  delete process.env.TRUST_PROXY_IP;
  assert.equal(clientIp(reqFor('203.0.113.8', '::ffff:127.0.0.1'), httpOrigin), '127.0.0.1');
  assert.equal(clientIp(reqFor('::ffff:198.51.100.4'), new URL('https://vocab.example.test')), '198.51.100.4');
});

test('compose templates propagate AI limits and the gateway leaves admin login to TOTP', {
  skip: !existsSync(new URL('../.env.example', import.meta.url))
}, () => {
  for (const file of ['.env.example', 'compose.yaml', 'compose.preview.yaml']) {
    const content = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
    assert.doesNotMatch(content, /ADMIN_ALLOWED_IPS/);
    for (const key of ['DAILY_GLOBAL_TOKEN_LIMIT', 'AI_PAUSED']) {
      assert.match(content, new RegExp(`\\b${key}\\b`), `${file} should reference ${key}`);
    }
  }
  const publicCompose = readFileSync(new URL('../compose.public.yaml', import.meta.url), 'utf8');
  assert.doesNotMatch(publicCompose, /ADMIN_ALLOWED_IPS/);
  const gateway = readFileSync(new URL('../deploy/Caddyfile', import.meta.url), 'utf8');
  assert.doesNotMatch(gateway, /ADMIN_ALLOWED_IPS|blocked_admin/);
  assert.match(gateway, /header_up X-Real-IP \{remote_host\}/);
});

test('health checks ignore expected maintenance and upstream model errors while alerting on real faults', async t => {
  for (const code of ['ai_paused', 'model_not_configured', 'deep_thinking_unavailable', 'model_invalid_story', 'model_timeout']) {
    assert.equal(isServerFault(new HttpError(503, code, 'expected')), false);
  }
  assert.equal(isServerFault(new HttpError(503, 'token_key_required', 'fault')), true);
  assert.equal(isServerFault(new HttpError(503, 'admin_totp_unavailable', 'fault')), true);
  assert.equal(isServerFault(new Error('MongoNetworkError')), true);

  const scriptPath = new URL('../deploy/check-health.sh', import.meta.url).pathname;
  if (!existsSync(scriptPath)) return;

  const dir = mkdtempSync(join(tmpdir(), 'storyvocab-health-'));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  const binDir = join(dir, 'bin');
  const stateDir = join(dir, 'state');
  const logFile = join(dir, 'docker.log');
  mkdirSync(binDir, {recursive: true});
  writeFileSync(join(binDir, 'curl'), '#!/bin/sh\nprintf \'{"status":"ok","mongo":"ok"}\\n\'\n');
  writeFileSync(join(binDir, 'docker'), `#!/bin/sh\ncat "${logFile}"\n`);
  chmodSync(join(binDir, 'curl'), 0o755);
  chmodSync(join(binDir, 'docker'), 0o755);

  const runCheck = () => promisify(execFile)('/bin/sh', [
    scriptPath,
    'http://127.0.0.1:3000/api/health',
    stateDir,
    'storyvocab-api'
  ], {env: {...process.env, PATH: `${binDir}:${process.env.PATH}`}});

  writeFileSync(logFile, [
    'StoryVocab API listening on :3000',
    'Request failed: ai_paused',
    'Request failed: model_not_configured',
    'Request failed: model_invalid_story',
  ].join('\n') + '\n');
  await runCheck();
  assert.equal(readFileSync(join(stateDir, 'health'), 'utf8').trim(), 'ok');

  writeFileSync(logFile, 'Request failed: MongoServerSelectionError\n');
  await assert.rejects(runCheck(), err => {
    assert.match(err.stderr, /ALERT StoryVocab health state: api_errors/);
    return true;
  });
});

test('userReviews avoids generations lookup when practice_sessions store words and batches legacy rows', async () => {
  let generationQueries = 0;
  const mockDb = (rows, stories = []) => ({
    collection(name) {
      if (name === 'practice_sessions') {
        return {
          find: () => ({
            sort: () => ({toArray: async () => rows})
          })
        };
      }
      if (name === 'generations') {
        generationQueries++;
        return {
          find: () => ({toArray: async () => stories})
        };
      }
      throw new Error(`unexpected collection ${name}`);
    }
  });

  const yesterday = new Date(Date.now() - 86_400_000);
  const denormalized = await userReviews(mockDb([
    {checked_at: yesterday, words: ['art', 'recall'], answer_items: [{group_id: 1, correct: false}, {group_id: 2, correct: true}]}
  ]), 'alice');
  assert.deepEqual(denormalized.due, ['art']);
  assert.equal(generationQueries, 0);

  const legacy = await userReviews(mockDb([
    {generation_id: 'g1', checked_at: yesterday, answer_items: [{group_id: 2, correct: false}]},
    {generation_id: 'deleted', checked_at: yesterday, answer_items: [{group_id: 1, correct: false}]},
  ], [{_id: 'g1', input_words: ['art', 'recall']}]), 'alice');
  assert.deepEqual(legacy.due, ['recall']);
  assert.equal(generationQueries, 1);

  let sessionQueries = 0;
  let liveRows = [{checked_at: yesterday, words: ['art'], answer_items: [{group_id: 1, correct: false}]}];
  const cachedDb = {
    collection(name) {
      assert.equal(name, 'practice_sessions');
      sessionQueries++;
      return {find: () => ({sort: () => ({toArray: async () => liveRows})})};
    }
  };
  assert.deepEqual((await userReviews(cachedDb, 'alice')).due, ['art']);
  assert.deepEqual((await userReviews(cachedDb, 'alice')).due, ['art']);
  assert.equal(sessionQueries, 1);

  liveRows = [{checked_at: yesterday, words: ['recall'], answer_items: [{group_id: 1, correct: false}]}];
  assert.deepEqual((await userReviews(cachedDb, 'alice')).due, ['art']);
  assert.equal(sessionQueries, 1);

  invalidateUserReviews(cachedDb, 'alice');
  assert.deepEqual((await userReviews(cachedDb, 'alice')).due, ['recall']);
  assert.equal(sessionQueries, 2);
});

test('four-tier word mastery upgrades across the 1-3-7 review ladder and downgrades on new mistakes', async () => {
  const attempts = [];
  const record = (day, correct, word = 'recall') => attempts.push({
    checked_at: new Date(Date.UTC(2026, 2, day, 12, 0)),
    words: [word],
    answer_items: [{group_id: 1, correct}]
  });
  const at = day => reviewSchedule(attempts, new Date(Date.UTC(2026, 2, day, 12, 0)));

  record(1, true, 'art');
  assert.equal((await at(1)).mastery.find(m => m.key === 'art')?.level, 'familiar');
  record(2, true, 'art');
  assert.equal((await at(2)).mastery.find(m => m.key === 'art')?.level, 'mastered');

  record(1, false, 'recall');
  assert.equal((await at(1)).mastery.find(m => m.key === 'recall')?.level, 'learning');
  record(1, false, 'recall');
  assert.equal((await at(1)).mastery.find(m => m.key === 'recall')?.level, 'struggling');

  // Due on day 2 (+1d), day 5 (+3d), day 12 (+7d)
  record(2, true, 'recall');
  assert.equal((await at(2)).mastery.find(m => m.key === 'recall')?.level, 'learning');
  record(5, true, 'recall');
  assert.equal((await at(5)).mastery.find(m => m.key === 'recall')?.level, 'familiar');
  record(12, true, 'recall');
  const graduated = await at(12);
  assert.equal(graduated.mastery.find(m => m.key === 'recall')?.level, 'mastered');
  assert.equal(findMasteryForWord(graduated, 'Recalled')?.level, 'mastered');

  // Missing a previously mastered word immediately downgrades it
  record(13, false, 'recall');
  assert.equal((await at(13)).mastery.find(m => m.key === 'recall')?.level, 'struggling');
});

test('local distractor picker and multi-context aggregation operate with zero model calls', async () => {
  const distractors = pickDistractors('recalled', 3, {
    exclude: ['recall', 'recalls', 'recalling'],
    candidatePool: ['recorded', 'revealed', 'replaced', 'recall', 'art']
  });
  assert.equal(distractors.length, 3);
  assert.equal(new Set(distractors.map(w => w.toLowerCase())).size, 3);
  for (const choice of distractors) {
    assert.ok(!['recall', 'recalled', 'recalls', 'recalling'].includes(choice.toLowerCase()));
  }

  const docs = [
    {
      _id: '507f1f77bcf86cd799439022',
      source: 'ai',
      created_at: new Date('2026-12-15T10:00:00Z'),
      story: {
        title: 'Climate Policy',
        paragraphs: [{
          en: 'Leaders **addressed** the crisis.',
          zh: '领导人应对了这场危机。',
          sentences: [{en: 'Leaders **addressed** the crisis.', zh: '领导人**应对**了这场危机。'}]
        }],
        vocabulary: [{word: 'address', meaning: '应对、处理', forms: ['addressed']}]
      }
    },
    {
      _id: '507f1f77bcf86cd799439011',
      source: 'import',
      created_at: new Date('2026-12-14T10:00:00Z'),
      story: {
        title: 'Old Letter',
        paragraphs: [{en: 'Write the return address clearly.', zh: '请写清回信地址。'}],
        vocabulary: [{word: 'address', meaning: '地址'}]
      }
    }
  ];
  assert.equal(extractStorySentencesForWord(docs[0], 'addressed')[0].surface, 'addressed');
  const mockDb = {
    collection: () => ({
      find: () => ({
        sort: () => ({
          limit: () => ({toArray: async () => docs})
        })
      })
    })
  };
  const contexts = await wordContexts(mockDb, 'alice', 'addressed', 'address');
  assert.deepEqual(contexts.distinct_meanings, ['应对、处理', '地址']);
  assert.equal(contexts.items.length, 2);
  assert.equal(contexts.items[0].zh, '领导人应对了这场危机。');
  assert.deepEqual(contexts.items[0].segments.find(s => s.hit), {text: 'addressed', hit: true});
});

test('self-service password change verifies scrypt hash, rotates session, and clears old sessions and reset tokens', async () => {
  const routes = new Map();
  const app = {post: (path, handler) => routes.set(path, handler)};
  const usersMap = new Map();
  let sessionsClearedFor = null;
  let resetTokensClearedFor = null;
  let activeSession = null;
  const setSessionCalls = [];

  const db = {
    collection(name) {
      if (name === 'users') {
        return {
          async insertOne(doc) { usersMap.set(doc._id, {...doc}); },
          async findOne(query) {
            for (const doc of usersMap.values()) {
              if ((query._id === undefined || doc._id === query._id) &&
                  (query.email === undefined || doc.email === query.email)) {
                return {...doc};
              }
            }
            return null;
          },
          async updateOne(query, update) {
            const doc = usersMap.get(query._id);
            if (!doc) return {matchedCount: 0, modifiedCount: 0};
            Object.assign(doc, update.$set);
            return {matchedCount: 1, modifiedCount: 1};
          }
        };
      }
      if (name === 'email_auth_rates') {
        return {
          async findOneAndUpdate() { return {count: 1}; }
        };
      }
      if (name === 'site_settings') {
        return {async findOne() { return null; }};
      }
      if (name === 'sessions') {
        return {async deleteMany(q) { sessionsClearedFor = q.user_id; }};
      }
      if (name === 'password_reset_tokens') {
        return {async deleteMany(q) { resetTokensClearedFor = q.user_id; }};
      }
      throw new Error(`unexpected collection ${name}`);
    }
  };

  registerEmailAuth(app, db, new URL('https://vocab.example.test'), {
    current: async () => activeSession,
    legacyHistory: async () => null,
    setSession: async (_req, _res, userId, mode) => {
      setSessionCalls.push({userId, mode});
      activeSession = {user_id: userId, email: 'learner@example.test', mode};
    },
    newAccountId: () => 'email:u1',
  });

  const invoke = async (path, body) => {
    let statusCode = 200;
    let payload = null;
    const req = {body, ip: '198.51.100.8', get: () => undefined};
    const res = {
      status(code) { statusCode = code; return res; },
      json(data) { payload = data; return res; },
    };
    await routes.get(path)(req, res);
    return {statusCode, payload};
  };

  const oldPassword = 'initial-password-123';
  const newPassword = 'updated-password-456';

  await assert.rejects(invoke('/api/account/password', {
    current_password: oldPassword, new_password: newPassword
  }), err => err instanceof HttpError && err.status === 401 && err.code === 'email_required');

  const reg = await invoke('/api/auth/email/register', {email: 'Learner@Example.test', password: oldPassword});
  assert.equal(reg.statusCode, 201);

  await assert.rejects(invoke('/api/account/password', {
    current_password: 'wrong-password-123', new_password: newPassword
  }), err => err instanceof HttpError && err.status === 401 && err.code === 'invalid_current_password');

  await assert.rejects(invoke('/api/account/password', {
    current_password: oldPassword, new_password: 'short'
  }), err => err instanceof HttpError && err.status === 400);

  await assert.rejects(invoke('/api/account/password', {
    current_password: oldPassword, new_password: oldPassword
  }), err => err instanceof HttpError && err.status === 400);

  const changed = await invoke('/api/account/password', {
    current_password: oldPassword, new_password: newPassword
  });
  assert.deepEqual(changed.payload, {ok: true});
  assert.equal(sessionsClearedFor, 'email:u1');
  assert.equal(resetTokensClearedFor, 'email:u1');
  assert.equal(setSessionCalls.length, 2);

  await assert.rejects(invoke('/api/auth/email/login', {
    email: 'learner@example.test', password: oldPassword
  }), err => err instanceof HttpError && err.status === 401 && err.code === 'email_credentials');

  const relogin = await invoke('/api/auth/email/login', {
    email: 'learner@example.test', password: newPassword
  });
  assert.deepEqual(relogin.payload, {ok: true});
});
