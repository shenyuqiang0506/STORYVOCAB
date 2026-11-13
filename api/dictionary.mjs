import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {isTargetWord, normalizeWord} from '../shared/cloze.mjs';
import {badInput} from './errors.mjs';

let entries;

export function findWord(word) {
    if (typeof word !== 'string' || word.length > 60 || !isTargetWord(word.trim())) {
        throw badInput('请输入单个英文词。');
    }
    entries ??= JSON.parse(gunzipSync(readFileSync(new URL('./dictionary/entries.json.gz', import.meta.url))));
    const key = normalizeWord(word);
    if (!Object.hasOwn(entries, key)) return null;
    const [phonetic, meaning] = entries[key];
    return {word: key, phonetic, meaning};
}
