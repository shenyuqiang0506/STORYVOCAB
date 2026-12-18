// Manual refresh for local setup or recovery after a feed outage.
import {connectDatabase} from '../database.mjs';
import {sources} from './feeds.mjs';
import {readingSources} from './library.mjs';

const names = process.argv.slice(2);
if (!names.length || names.some(name => !Object.hasOwn(sources, name))) {
    throw Error('Usage: node api/reading/refresh.mjs github plos owid');
}
const {client, db} = await connectDatabase();
try {
    const source = readingSources(db);
    await source.refresh(names);
    const result = await source.catalog();
    for (const name of names) {
        const {date, items, stale} = result[name];
        console.log(name, date, items.length, stale ? 'cached' : 'updated');
        if (stale) process.exitCode = 1;
    }
} finally {
    await client.close();
}
