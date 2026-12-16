import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {isTargetWord, lemmaCandidates, normalizeWord} from '../shared/cloze.mjs';
import {badInput} from './errors.mjs';

let entries;
let wordsByInitial;

function ensureEntries() {
    entries ??= JSON.parse(gunzipSync(readFileSync(new URL('./dictionary/entries.json.gz', import.meta.url))));
    return entries;
}

function ensureWordPool() {
    if (wordsByInitial) return wordsByInitial;
    const dict = ensureEntries();
    wordsByInitial = new Map();
    for (const key of Object.keys(dict)) {
        if (key.length < 3 || key.length > 20 || !/^[a-z]+$/.test(key)) continue;
        const initial = key[0];
        let bucket = wordsByInitial.get(initial);
        if (!bucket) {
            bucket = [];
            wordsByInitial.set(initial, bucket);
        }
        bucket.push(key);
    }
    return wordsByInitial;
}

function detectSuffix(word) {
    for (const suffix of ["'s", 'ing', 'ied', 'ies', 'est', 'ier', 'ed', 'es', 'er', 's']) {
        if (word.length >= suffix.length + 3 && word.endsWith(suffix)) return suffix;
    }
    return '';
}

export function findWord(word) {
    if (typeof word !== 'string' || word.length > 60 || !isTargetWord(word.trim())) {
        throw badInput('请输入单个英文词。');
    }
    const dict = ensureEntries();
    const key = normalizeWord(word);
    const matched = Object.hasOwn(dict, key) ? key : lemmaCandidates(key).find(candidate => Object.hasOwn(dict, candidate));
    if (!matched) return null;
    const [phonetic, meaning] = dict[matched];
    return {word: matched, phonetic, meaning};
}

export function pickDistractors(targetWord, count = 3, {exclude = [], candidatePool = []} = {}) {
    const target = normalizeWord(targetWord);
    const blocked = new Set([target, ...lemmaCandidates(target)]);
    for (const item of exclude) {
        if (typeof item !== 'string') continue;
        const norm = normalizeWord(item);
        blocked.add(norm);
        for (const lemma of lemmaCandidates(norm)) blocked.add(lemma);
    }

    const suffix = detectSuffix(target);
    const initial = target[0] ?? 'a';
    const targetLen = target.length;
    const preserveCapital = /^[A-Z]/.test(targetWord.trim());
    const formatChoice = value => preserveCapital ? value[0].toUpperCase() + value.slice(1) : value;

    const scored = new Map();
    function consider(raw, fromUserPool) {
        if (typeof raw !== 'string' || !isTargetWord(raw.trim())) return;
        const key = normalizeWord(raw);
        if (key.length < 2 || key.length > 24 || blocked.has(key)) return;
        if (lemmaCandidates(key).some(lemma => blocked.has(lemma))) return;
        const lenDiff = Math.abs(key.length - targetLen);
        if (lenDiff > (fromUserPool ? 4 : 3)) return;

        let score = (fromUserPool ? 30 : 0) - lenDiff * 6;
        if (key[0] === initial) score += 45;
        if (key.length >= 2 && target.length >= 2 && key[1] === target[1]) score += 8;
        if (suffix && key.endsWith(suffix)) score += 20;
        else if (!suffix && !detectSuffix(key)) score += 6;
        // Small jitter keeps repeated warm-up rounds fresh while preserving quality tiers.
        score += Math.random() * 5;

        const prev = scored.get(key);
        if (prev === undefined || score > prev) scored.set(key, score);
    }

    for (const item of candidatePool) consider(item, true);

    const byInitial = ensureWordPool();
    const sameInitial = byInitial.get(initial) ?? [];
    if (sameInitial.length <= 600) {
        for (const item of sameInitial) consider(item, false);
    } else {
        const stride = Math.max(1, Math.floor(sameInitial.length / 500));
        const offset = Math.floor(Math.random() * stride);
        for (let i = offset; i < sameInitial.length; i += stride) consider(sameInitial[i], false);
    }

    if (scored.size < count) {
        for (const bucket of byInitial.values()) {
            for (let i = 0; i < bucket.length && scored.size < count * 4; i += 37) {
                consider(bucket[i], false);
            }
            if (scored.size >= count * 4) break;
        }
    }

    return [...scored.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, count)
        .map(([word]) => formatChoice(word));
}
