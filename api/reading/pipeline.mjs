import {randomUUID} from 'node:crypto';
import {inventory} from './inventory.mjs';
import {indexedFields} from './library.mjs';
import {collectArticle} from './collect.mjs';

const pending = new WeakMap();

export function collectBatch(db, provider, items, request = fetch, {manual = false} = {}) {
    if (!pending.has(db)) pending.set(db, new Map());
    const jobs = pending.get(db);
    if (!jobs.has(provider)) jobs.set(provider,
        processBatch(db, provider, items, request, manual).finally(() => jobs.delete(provider)));
    return jobs.get(provider);
}

async function processBatch(db, provider, items, request, manual) {
    const limit = manual ? 2 : Math.min(2, (await inventory(db)).collect);
    if (!limit) return {date:new Date(), attempted:0, added:0, failures:[], paused:true};
    const articles = db.collection('reading_articles');
    const cache = db.collection('reading_sources');
    const previous = await cache.findOne({_id: provider});
    const existing = new Set(await articles.distinct('source.url', {'source.url': {$in: items.map(i => i.url)}}));
    const failures = (previous?.batch?.failures ?? []).filter(f => items.some(i => i.url === f.url) && !existing.has(f.url));
    const last = url => failures.find(f => f.url === url)?.date?.getTime() ?? 0;
    const batch = {date: new Date(), attempted: 0, added: 0, failures};
    // Limit the amount of work on the shared server. Try unseen articles before retrying failed ones.
    const queue = items.filter(i => !existing.has(i.url)).sort((a, b) => last(a.url) - last(b.url)).slice(0, limit);
    for (const item of queue) {
        batch.attempted++;
        const index = failures.findIndex(f => f.url === item.url);
        if (index !== -1) failures.splice(index, 1);
        try {
            const article = await collectArticle(provider, item, request);
            const id = randomUUID();
            await articles.insertOne({...article, ...indexedFields(article), _id: id, id, revision: 1,
                updated_at: new Date(), state: 'draft'});
            batch.added++;
        } catch (error) {
            const reason = error.code === 11000 ? '正文或出处已收录' :
                /^(?:HTTP \d{3}|[\u4e00-\u9fffA-Za-z ]{2,32})$/.test(error.message) ? error.message : '正文获取或解析失败';
            failures.push({title: item.title, url: item.url, reason, date: new Date()});
        }
    }
    await cache.updateOne({_id: provider}, {$set: {batch}}, {upsert: true});
    return batch;
}
