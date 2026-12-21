import assert from 'node:assert/strict';
import test from 'node:test';
import {atom, issues, plosResults, readFeed} from '../api/reading/feeds.mjs';
import {picks, readingMarks, readingMaterial, readingSources} from '../api/reading/library.mjs';
import {readingTokens, readingBlanks} from '../shared/cloze.mjs';
import {importStory} from '../api/stories.mjs';

test('reading blanks preserve original punctuation and reject duplicate headwords across paragraphs', () => {
    const story = {vocabulary:[{word:'try',forms:['tried']}],paragraphs:[
        {en:'They tried. 42 times!'}, {en:'Try again, don’t stop.'}
    ]};
    const tokens = readingTokens(story);
    assert.deepEqual(tokens.map(p => p.map(t => t.text).join('')),story.paragraphs.map(p => p.en));
    assert.deepEqual(readingBlanks(tokens,[2,6]).map(t => [t.text,t.word]),[['tried','try'],['don’t',"don't"]]);
    for (const invalid of [[2,4],[6,1],[2,2],['1'],[9],null]) assert.equal(readingBlanks(tokens,invalid),null);
});

test('OWID uses text and first-party alternate links only, skips jobs and deduplicates', () => {
    const item = (title, href) => '<entry><title><![CDATA[' + title + ']]></title><link href="' + href +
        '" rel="alternate"/><published>2026-12-07T00:00:00Z</published><author><name>A &amp; B</name></author>' +
        '<summary><![CDATA[<img src="tracking">]]></summary></entry>';
    const ok = item('AI & society', 'https://ourworldindata.org/ai');
    const feed = '<feed xmlns="http://www.w3.org/2005/Atom">' + ok + ok +
        item('We’re hiring a manager', 'https://ourworldindata.org/jobs') +
        item('Redirect', 'https://ourworldindata.org.example.org/lookalike') + '</feed>';
    assert.deepEqual(atom(feed), [{title: 'AI & society', by: 'A & B', date: '2026-12-07', url: 'https://ourworldindata.org/ai'}]);
    assert.throws(() => atom('<!DOCTYPE feed>' + feed));
    assert.throws(() => atom(feed.slice(0, -10)));
});

test('GitHub records available EPUB issues, excluding binary links and incomplete trees', () => {
    const tree = ['01_economist/te_', '02_new_yorker/', '04_atlantic/', '05_wired/'].flatMap(dir =>
        ['2026.11.02/a.epub', '2026.11.02/b.epub', '2026.12.02/file.pdf', '2026.02.30/file.epub']
            .map(suffix => ({path: dir + suffix, type: 'blob'})));
    const groups = issues({tree});
    assert.equal(groups.length, 4);
    for (const group of groups) assert.deepEqual(group.dates, ['2026-11-02']);
    assert.throws(() => issues({tree, truncated: true}));
    assert.throws(() => issues({tree: []}));
});

test('PLOS allows only journal DOIs and falls back on unusable network responses', async () => {
    const doc = {id: '10.1371/journal.pbio.3003801', title: 'Reading', publication_date: '2026-06-03'};
    const results = plosResults({response: {docs: [doc, {...doc, id: 'https://example.org'}]}});
    assert.deepEqual(results.map(d => d.url), ['https://doi.org/' + doc.id]);
    await assert.rejects(readFeed('plos', async () => new Response('blocked', {status: 403})), /403/);
    await assert.rejects(readFeed('owid', async () => new Response('a'.repeat(2000001))), /large/);
});

test('curated stories retain attribution, match weak words only once and favour unread items', () => {
    const weak = [{spelling: 'Writing', first_response: 'FORGET'}, {spelling: 'writing', first_response: 'VAGUE'}];
    const list = picks(weak, [], [], '2026-12-18');
    assert.ok(list.some(item => item.provider === 'owid'));
    assert.ok(list.some(item => item.provider === 'plos'));
    assert.equal(new Set(list.map(item => item.id)).size, list.length);
    assert.doesNotMatch(JSON.stringify(list), /https?:\/\//);
    assert.deepEqual(list[0].matches, ['writing']);
    assert.equal(picks(weak, [], [{reading_id: list[0].id, _id: 'saved'}]).at(-1).storyId, 'saved');
    assert.equal(picks([], ['教育'])[0].topic, '教育');
    for (const item of list) {
        const material = readingMaterial(item.id, item.matches);
        assert.ok(material.source.authors.length);
        assert.equal(material.source.license, 'https://creativecommons.org/licenses/by/4.0/');
        assert.ok(material.en_paragraphs.length && material.guide && material.source.original_title);
        if (item.provider === 'owid') {
            assert.equal(material.source.publication, 'Our World in Data');
            assert.match(material.source.url, /^https:\/\/ourworldindata\.org\//);
        } else {
            assert.equal(item.provider, 'plos');
            assert.match(material.source.url, /^https:\/\/doi\.org\/10\.1371\/journal\./);
        }
        assert.ok(importStory(material).vocabulary.length >= 5);
    }
    assert.throws(() => readingMaterial('unknown', []), {status: 404});
});

test('simultaneous refreshes share work, skip fresh feeds and retain last successful snapshot on error', async () => {
    const rows = new Map([['github', {_id: 'github', items: ['saved'], date: '2026-01-01'}]]);
    const collection = {
        find: () => ({toArray: async () => [...rows.values()]}),
        updateOne: async ({_id}, {$set}) => rows.set(_id, {...rows.get(_id), _id, ...$set})
    };
    const calls = [];
    const sync = readingSources({collection: () => collection}, async name => {
        calls.push(name);
        if (name === 'github') throw Error('rate limited');
        return [name];
    });
    await Promise.all([sync.refresh(), sync.refresh()]);
    await sync.refresh();
    assert.deepEqual(calls, ['github', 'plos', 'owid']);
    const result = await sync.catalog();
    assert.equal(result.github.stale, true);
    assert.deepEqual(result.github.items, ['saved']);
    assert.deepEqual(result.owid.items, ['owid']);
});


test('the article collector checks identity, licence and byline, and never renders remote markup', async () => {
    const {collectArticle} = await import('../api/reading/collect.mjs');
    const words = 'Families study the changing climate and protect local forests. '.repeat(14);
    const plos = {title: 'Forests', url: 'https://doi.org/10.1371/journal.pbio.123', date: '2026-01-02', by: 'PLOS Biology'};
    const license = 'https://creativecommons.org/licenses/by/4.0/';
    const xml = `<article><front><article-meta><article-id pub-id-type="doi">10.1371/journal.pbio.123</article-id>
        <contrib-group><contrib contrib-type="author"><name><given-names>A</given-names><surname>Bell</surname></name></contrib></contrib-group>
        <permissions><copyright-year>2026</copyright-year><copyright-holder>Bell</copyright-holder>
        <license xlink:href="${license}"/></permissions></article-meta></front><body><p>${words}</p></body></article>`;
    const download = (body) => async (_, options) => {
        assert.equal(options.redirect, body.startsWith('<article>') ? 'manual' : 'error');
        return new Response(body);
    };
    const result = await collectArticle('plos', plos, download(xml));
    const location = 'https://plos-corpus-prod.storage.googleapis.com/10.1371/journal.pbio.123/1/pbio.123.xml?signature=example';
    const redirect = async (url, options) => {
        if (url.startsWith('https://journals.plos.org/')) {
            assert.equal(options.redirect, 'manual');
            return Response.redirect(location, 302);
        }
        assert.equal(url, location);
        assert.equal(options.redirect, 'error');
        return new Response(xml);
    };
    assert.deepEqual(await collectArticle('plos', plos, redirect), result);
    for (const refused of [location.replace('prod.', 'other.'), location.replace('123', '321')]) {
        let count = 0;
        await assert.rejects(collectArticle('plos', plos, async () => {
            count++;
            return Response.redirect(refused, 302);
        }));
        assert.equal(count, 1);
    }
    assert.deepEqual(result.source.authors, ['A Bell']);
    assert.equal(result.en_paragraphs[0], words.trim());
    await assert.rejects(collectArticle('plos', plos, download(xml.replace('123','456'))));
    await assert.rejects(collectArticle('plos', plos, download(xml.replace(license,'unknown'))));
    const owid = {title: 'Study', url: 'https://ourworldindata.org/study', by: 'A Bell', date: '2026-01-02'};
    const html = `<link rel="canonical" href="${owid.url}"><article>
        <p class="article-block__text">${words}<script>not text</script><sup>3</sup></p>
        <code class="wp-code-snippet__code">A Bell (2026) - “Study”</code>
        <p>Articles produced by Our World in Data are completely open access under the <a href="${license}">licence</a></p></article>`;
    const article = await collectArticle('owid', owid, download(html));
    assert.deepEqual(article.en_paragraphs, [words.trim()]);
    await assert.rejects(collectArticle('owid', owid, download(html.replace('A Bell','unknown'))));
    await assert.rejects(collectArticle('owid', owid, download(html.replace(license, 'unknown'))));
    let called = false;
    await assert.rejects(collectArticle('owid', {...owid, url: 'https://ourworldindata.org.evil.test/'}, () => {called = true;}));
    assert.equal(called, false);
});

test('reader highlights match original forms and retain overlapping due, saved and exam categories', () => {
    const story = {paragraphs:[{en:'Art helps readers remember stories.'}]};
    const words = [{spelling:'art',first_response:'FORGET'},{spelling:'story',first_response:'VAGUE'}];
    const marks = readingMarks(story,words,[{word:'art',is_due:true}],['art'],'英语四级');
    assert.deepEqual(marks.art,['forget','due','saved','exam']);
    assert.ok(marks.stories.includes('vague'));
    assert.ok(!marks.story);
    assert.ok(!readingMarks(story,[],[],[]).art.includes('saved'));
});

test('reading recommendations group inflections, retain full coverage and adapt to review history and goals', () => {
    const article = (id, words, level = '四级') => ({id, words, level, topic:'科技', source:{}, vocabulary:[],
        word_count:words.length});
    const articles = [article('simple', ['light','sky']), article('hard', ['climate','pollution'], '考研'),
        article('weak', ['paths','path','gardens','clouds','rain','shade','fog','birds','frogs','rainbow'])];
    const weak = ['path','garden','cloud','rain','shade','fog','bird','missing'].map((spelling,i) =>
        ({spelling,first_response:i < 3 ? 'FORGET' : 'VAGUE'}));
    weak.push({spelling:'Path',first_response:'VAGUE'});
    const rank = (items, profile) => picks(items, [], [], '2026-12-20', articles, profile);
    const first = rank(weak)[0];
    assert.equal(first.id, 'weak');
    assert.equal(first.matches.length, 7);
    assert.deepEqual(first.hits.forget, ['path','garden','cloud']);
    assert.equal(first.hits.vague.length, 4);
    assert.equal(first.weak_total, 8);
    assert.equal(first.minutes, 1);
    assert.ok(first.unknown_percent >= 70);
    assert.equal(rank([], {exam:'考研英语一'})[0].id,'hard');
    const history = rank([], {mastery:[{word:'frog',is_due:true,wrong_count:2}, {word:'shade',wrong_count:1},
        {word:'sky',wrong_count:1,level:'mastered'}]});
    assert.equal(history[0].id, 'weak');
    assert.deepEqual(history[0].hits.due, ['frog']);
    assert.deepEqual(history[0].hits.wrong, ['shade']);
    assert.deepEqual(history.find(x => x.id === 'simple').matches, []);
});

test('reading cards show the original spelling for each match and never overload a cloze exercise', () => {
    const words = ['gardens','trees','axes','rain','fog','pond','birds','paths','summer','light','sky','shade',
        'water','road','houses','river','grass','city','bees','air','plants','fields','street','sun','farms','seed',
        'winter','nature','leaf','people','books','bridge','flower','college','work','study','library'];
    const article = {id:'many', source:{}, topic:'科技', words, word_count:words.length,
        en_paragraphs:[words.join(' ') + '.'], vocabulary:[{word:'trees'}, {word:'sky'}]};
    const entries = ['garden','tree','axe','axis',...words.slice(3)].map(spelling=>({spelling,first_response:'FORGET'}));
    const [item] = picks(entries,[],[],'2026-12-20',[article]);
    assert.equal(item.matches.length,words.length - 1);
    assert.equal(item.hit_forms.garden, 'gardens');
    assert.equal(item.hit_forms.tree, 'trees');
    const story = importStory(readingMaterial(article.id,item.matches,article));
    assert.equal(story.vocabulary.length,30);
    assert.deepEqual(story.vocabulary.find(v=>v.word==='garden').forms,['gardens']);
    assert.equal(story.vocabulary.some(v=>v.word==='tree'),false);
});
