import {parse} from 'parse5';
import {SaxesParser} from 'saxes';
import {download} from './feeds.mjs';

const license = 'https://creativecommons.org/licenses/by/4.0/';
const journals = new Map(Object.entries({
    pbio: 'plosbiology', pmed: 'plosmedicine', pclm: 'climate', pdig: 'digitalhealth',
    pgph: 'globalpublichealth', pmen: 'mentalhealth', pone: 'plosone', pgen: 'plosgenetics',
    pwat: 'water', pcsy: 'complexsystems', pstr: 'sustainabilitytransformation', pesy: 'ecosystems'
}));
const clean = s => s.replace(/\s+/g, ' ').trim();
const skip = new Set(['script', 'style', 'svg', 'sup', 'xref', 'fig', 'table-wrap', 'inline-formula', 'disp-formula']);
const attr = (node, name) => node?.attrs?.find(a => a.name === name)?.value;
function content(node) {
    if (!node || skip.has(node.tagName)) return '';
    return node.nodeName === '#text' ? node.value : (node.childNodes ?? []).map(content).join('');
}
function all(node, name, depth = 0) {
    if (depth > 90) throw Error('文档层级过深');
    if (!node) return [];
    const nodes = node.tagName === name ? [node] : [];
    for (const child of node.childNodes ?? []) nodes.push(...all(child, name, depth + 1));
    return nodes;
}
const first = (node, name) => all(node, name)[0];
const value = (node, name) => clean(content(first(node, name)));

function plos(xml, doi) {
    const root = {childNodes: []};
    const stack = [root];
    const parser = new SaxesParser();
    parser.on('doctype', d => {if (d.includes('[')) throw Error('不支持内嵌实体');});
    parser.on('opentag', tag => {
        if (stack.length > 80) throw Error('文档层级过深');
        const node = {tagName: tag.name, childNodes: [],
            attrs: Object.entries(tag.attributes).map(([name, value]) => ({name, value}))};
        stack.at(-1).childNodes.push(node);
        stack.push(node);
    });
    const append = value => stack.at(-1).childNodes.push({nodeName: '#text', value});
    parser.on('text', append);
    parser.on('cdata', append);
    parser.on('closetag', () => stack.pop());
    parser.write(xml).close();
    const meta = first(first(root, 'front'), 'article-meta');
    const permissions = first(meta, 'permissions');
    const id = all(meta, 'article-id').find(node => attr(node, 'pub-id-type') === 'doi');
    if (clean(content(id)) !== doi) throw Error('原文 DOI 不匹配');
    if (attr(first(permissions, 'license'), 'xlink:href')?.replace(/^http:/, 'https:') !== license) {
        throw Error('需人工核对使用许可');
    }
    const authors = all(first(meta, 'contrib-group'), 'contrib').filter(n => attr(n, 'contrib-type') === 'author')
        .map(n => clean(['given-names', 'surname', 'suffix'].map(k => value(first(n, 'name'), k)).join(' ')));
    const holder = value(permissions, 'copyright-holder');
    const copyright = holder && '© ' + value(permissions, 'copyright-year') + ' ' + holder;
    const paragraphs = [];
    function extract(node) {
        for (const child of node?.childNodes ?? []) {
            if (child.tagName === 'sec') extract(child);
            if (child.tagName !== 'p') continue;
            if (['fig', 'table-wrap', 'inline-formula', 'disp-formula'].some(name => first(child, name))) continue;
            paragraphs.push(clean(content(child)).replace(/\s*\[[,\s–-]*\]/g, '').replace(/ +([.?!,:;])/g, '$1'));
        }
    }
    extract(first(root, 'body'));
    return {authors, copyright, paragraphs};
}

function owid(html, item) {
    const root = parse(html);
    const canonical = all(root, 'link').find(n => attr(n, 'rel') === 'canonical');
    if (attr(canonical, 'href') !== item.url) throw Error('正文地址不匹配');
    const licensed = all(root, 'p').some(p => /produced by Our World in Data are completely open access/i.test(content(p))
        && all(p, 'a').some(a => attr(a, 'href') === license));
    if (!licensed) throw Error('需人工核对使用许可');
    const authors = item.by.split(', ').map(clean);
    const credit = all(root, 'code').find(n => attr(n, 'class') === 'wp-code-snippet__code');
    const citation = clean(content(credit));
    if (!citation.includes(item.title) || !authors.every(a => citation.includes(a))) throw Error('作者或原题不匹配');
    const paragraphs = all(first(root, 'article'), 'p')
        .filter(n => attr(n, 'class')?.split(' ').includes('article-block__text')).map(n => clean(content(n)));
    return {authors, copyright: 'Our World in Data · ' + item.date.slice(0, 4), paragraphs};
}

export async function collectArticle(provider, item, request = fetch) {
    let data;
    if (provider === 'owid' && /^https:\/\/ourworldindata\.org\/[a-z0-9-]+$/.test(item.url)) {
        data = owid(await download(item.url, request), item);
    } else {
        const match = /^https:\/\/doi\.org\/(10\.1371\/journal\.([a-z]+)\.\d+)$/.exec(item.url);
        if (provider !== 'plos' || !match || !journals.has(match[2])) throw Error('暂不支持该来源');
        const url = 'https://journals.plos.org/' + journals.get(match[2]) + '/article/file?id=' + match[1] + '&type=manuscript';
        const allowLocation = target => {
            if (target.origin !== 'https://plos-corpus-prod.storage.googleapis.com' ||
                target.username || target.password) return false;
            const parts = target.pathname.split('/');
            return parts.length === 5 && parts[1] + '/' + parts[2] === match[1] && /^\d+$/.test(parts[3]) &&
                parts[4] === match[1].slice('10.1371/journal.'.length) + '.xml';
        };
        data = plos(await download(url, request, 4_000_000, allowLocation), match[1]);
    }
    const {authors, copyright, paragraphs} = data;
    if (!authors.length || authors.some(a => !a) || !copyright) throw Error('缺少作者或版权信息');
    const en_paragraphs = [];
    let count = 0;
    for (const p of paragraphs) {
        if (!p) continue;
        const length = p.match(/[a-z]+/gi)?.length ?? 0;
        if (count + length > 800 || p.length > 5000 || en_paragraphs.length >= 20) break;
        en_paragraphs.push(p);
        count += length;
        if (count >= 450) break;
    }
    if (count < 100) throw Error('可用英文段落过短');
    return {
        provider, title: item.title.slice(0, 150), en_paragraphs, vocabulary: [], guide: '', topic: '', focus: '',
        source: {publication: provider === 'owid' ? 'Our World in Data' : item.by, authors,
            copyright, url: item.url, license, date: item.date, original_title: item.title,
            changes: '英文原文节选，略去图表、链接和参考标注。中文导读和练习由词境添加。'}
    };
}
