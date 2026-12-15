import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {isTargetWord, normalizeWord} from '../shared/cloze.mjs';
import {badInput} from './errors.mjs';

let entries;

function undouble(stem) {
    return /([b-df-hj-np-tv-z])\1$/.test(stem) ? stem.slice(0, -1) : null;
}

function lemmaCandidates(key) {
    const candidates = [];
    const push = value => {
        if (value && value.length >= 2 && !candidates.includes(value)) candidates.push(value);
    };
    if (key.length < 4) return candidates;

    if (key.endsWith('ies') && key.length >= 5) {
        push(`${key.slice(0, -3)}y`);
        push(key.slice(0, -1));
    }
    if (key.endsWith('ves') && key.length >= 5) {
        push(`${key.slice(0, -3)}f`);
        push(`${key.slice(0, -3)}fe`);
    }
    if (key.endsWith('es')) {
        push(key.slice(0, -1));
        push(key.slice(0, -2));
    } else if (key.endsWith('s') && !/(?:ss|us|is)$/.test(key)) {
        push(key.slice(0, -1));
    }

    if (key.endsWith('ied') && key.length >= 5) {
        push(`${key.slice(0, -3)}y`);
        push(key.slice(0, -1));
    } else if (key.endsWith('ed')) {
        const stem = key.slice(0, -2);
        push(undouble(stem));
        push(stem);
        push(key.slice(0, -1));
    }

    if (key.endsWith('ing') && key.length >= 5) {
        if (key.endsWith('ying')) push(`${key.slice(0, -4)}ie`);
        const stem = key.slice(0, -3);
        push(undouble(stem));
        push(stem);
        push(`${stem}e`);
    }

    if (key.endsWith('ier') && key.length >= 5) {
        push(`${key.slice(0, -3)}y`);
    } else if (key.endsWith('er')) {
        const stem = key.slice(0, -2);
        push(undouble(stem));
        push(stem);
        push(key.slice(0, -1));
    }

    if (key.endsWith('iest') && key.length >= 6) {
        push(`${key.slice(0, -4)}y`);
    } else if (key.endsWith('est') && key.length >= 5) {
        const stem = key.slice(0, -3);
        push(undouble(stem));
        push(stem);
        push(key.slice(0, -2));
    }

    return candidates;
}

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
