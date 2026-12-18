import {SaxesParser} from 'saxes';

const magazines = {
    '01_economist': 'The Economist',
    '02_new_yorker': 'The New Yorker',
    '04_atlantic': 'The Atlantic',
    '05_wired': 'WIRED'
};
const repo = 'hehonghui/awesome-english-ebooks';
const search = new URLSearchParams({
    q: 'doc_type:full AND (article_type:Opinion OR article_type:Perspective OR article_type:Essay) AND title:(learning OR education OR "artificial intelligence" OR biodiversity OR "climate change" OR food OR cities OR "social media" OR wildlife OR pollution OR inequality)',
    fl: 'id,title,journal,publication_date', sort: 'publication_date desc', rows: '35', wt: 'json'
});
export const sources = {
    github: 'https://api.github.com/repos/' + repo + '/git/trees/master?recursive=1',
    plos: 'https://api.plos.org/search?' + search,
    owid: 'https://ourworldindata.org/atom.xml'
};

function dateOnly(value) {
    const day = String(value).slice(0, 10);
    return /^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(Date.parse(day)) &&
        new Date(day).toISOString().startsWith(day) ? day : null;
}

export function issues({tree, truncated}) {
    if (truncated || !Array.isArray(tree)) throw Error('Incomplete issue index');
    const groups = Object.keys(magazines).map(dir => {
        const dates = new Set();
        for (const file of tree) {
            const [folder, name, book, rest] = file.path.split('/');
            if (file.type !== 'blob' || folder !== dir || rest !== undefined || !book?.endsWith('.epub')) continue;
            if (dir === '01_economist' && !name.startsWith('te_')) continue;
            const stamp = dir === '01_economist' ? name.slice(3) : name;
            if (!/^\d{4}\.\d\d\.\d\d$/.test(stamp)) continue;
            const date = dateOnly(stamp.replaceAll('.', '-'));
            if (date) dates.add(date);
        }
        if (!dates.size) throw Error('Missing magazine');
        return {name: magazines[dir], dates: [...dates].sort().reverse().slice(0, 60),
            url: 'https://github.com/' + repo + '/tree/master/' + dir};
    });
    return groups;
}

function articles(items) {
    const unique = new Map();
    for (const {title, url, date, by} of items) {
        if (typeof title !== 'string' || !title.trim() || title.length > 320 || !dateOnly(date)) continue;
        if (/\b(hiring|vacancy|job opening|apply now|join our team)\b/i.test(title)) continue;
        unique.set(url, {title: title.trim(), url, date: dateOnly(date), by: String(by || '').slice(0, 160)});
    }
    const list = [...unique.values()].sort((a, b) => b.date.localeCompare(a.date));
    if (!list.length) throw Error('Empty feed');
    return list.slice(0, 10);
}

export function plosResults(data) {
    return articles(data.response.docs.filter(d => /^10\.1371\/journal\.[a-z]+\.\d+$/.test(d.id))
        .map(d => ({title: d.title, url: 'https://doi.org/' + d.id, date: d.publication_date, by: d.journal})));
}

// Never render HTML summaries or request URLs found in a feed.
export function atom(xml) {
    const items = [];
    const parser = new SaxesParser({xmlns: true});
    const path = [];
    let entry;
    parser.on('doctype', () => {throw Error('Unexpected DTD');});
    parser.on('opentag', tag => {
        path.push(tag.local);
        if (path.length > 32) throw Error('Nested feed');
        const key = path.join('/');
        if (key === 'feed/entry') entry = {title: '', published: '', updated: '', author: ''};
        if (key === 'feed/entry/link' && (!tag.attributes.rel || tag.attributes.rel.value === 'alternate')) {
            entry.url = tag.attributes.href?.value;
        }
        if (key === 'feed/entry/author/name' && entry.author) entry.author += ', ';
    });
    function append(value) {
        if (!entry) return;
        if (path.length === 3 && ['title', 'published', 'updated'].includes(path[2])) entry[path[2]] += value;
        if (path.join('/') === 'feed/entry/author/name') entry.author += value;
    }
    parser.on('text', append);
    parser.on('cdata', append);
    parser.on('closetag', () => {
        if (path.join('/') === 'feed/entry') {
            if (entry.url?.startsWith('https://ourworldindata.org/')) {
                items.push({...entry, by: entry.author, date: entry.published || entry.updated});
            }
            entry = null;
        }
        path.pop();
    });
    parser.write(xml).close();
    return articles(items);
}

export async function download(url, request, limit = 2_000_000, allowLocation) {
    const options = {signal: AbortSignal.timeout(16000), headers: {'User-Agent': 'StoryVocab/1.0 (Atom reader)'}};
    let response = await request(url, {...options, redirect: allowLocation ? 'manual' : 'error'});
    if (allowLocation && response.status === 302) {
        await response.body?.cancel();
        const target = new URL(response.headers.get('location'));
        if (!allowLocation(target)) throw Error('文件来源不匹配');
        response = await request(target.href, {...options, redirect: 'error'});
    }
    if (!response.ok) throw Error('HTTP ' + response.status);
    const chunks = [];
    let size = 0;
    for await (const chunk of response.body) {
        size += chunk.length;
        if (size > limit) throw Error('Feed too large');
        chunks.push(chunk);
    }
    return Buffer.concat(chunks).toString('utf8');
}

export async function readFeed(name, request = fetch) {
    const raw = await download(sources[name], request);
    if (name === 'owid') return atom(raw);
    return name === 'github' ? issues(JSON.parse(raw)) : plosResults(JSON.parse(raw));
}
