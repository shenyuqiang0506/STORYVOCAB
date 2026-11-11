import {setTimeout as delay} from 'node:timers/promises';
import {processCardJob} from './cards.mjs';
import {connectDatabase} from './database.mjs';
import {configureMaimemo} from './maimemo.mjs';

const {client, db} = await connectDatabase();
configureMaimemo(db);
const shutdown = new AbortController();
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => shutdown.abort());

console.log('Markji worker ready.');
while (!shutdown.signal.aborted) {
    try {
        await processCardJob(db);
    } catch {
        console.error('Markji worker could not process a job.');
    }
    await delay(1500, undefined, {signal: shutdown.signal}).catch(() => {
    });
}
await client.close();
