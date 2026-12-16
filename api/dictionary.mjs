import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {isTargetWord, lemmaCandidates, normalizeWord} from '../shared/cloze.mjs';
import {badInput} from './errors.mjs';

let entries;

export function findWord(word) {
    if (typeof word !== 'string' || word.length > 60 || !isTargetWord(word.trim())) {
        throw badInput('请输入单个英文词。');
    }
    entries ??= JSON.parse(gunzipSync(readFileSync(new URL('./dictionary/entries.json.gz', import.meta.url))));
    const key = normalizeWord(word);
    const matched = Object.hasOwn(entries, key) ? key : lemmaCandidates(key).find(candidate => Object.hasOwn(entries, candidate));
    if (!matched) return null;
    const [phonetic, meaning] = entries[matched];
    return {word: matched, phonetic, meaning};
}
