import {isTargetWord, maxTargetWords, normalizeWord} from './cloze.mjs';

export const exams = ['英语四级', '英语六级', '考研英语一', '考研英语二', '日常英语'];
export const topics = ['社会', '教育', '经济', '科技', '自然', '文化', '健康', '校园'];
export const lists = [
    {id: 'cet4', label: '四级', style: '四级英语阅读', length: '220–280'},
    {id: 'cet6', label: '六级', style: '六级英语阅读', length: '280–350'},
    {id: 'ky', label: '考研', style: '考研英语阅读', length: '350–420'},
];

export function goalList(exam) {
    return lists.find(list => exam?.includes(list.label));
}

export const selectable = word => word.length <= 60 && isTargetWord(word);

// Keep the draft intact when a whole group of flash mistakes cannot fit.
export function planWordAddition(selected, values) {
    const additions = new Map();
    const available = maxTargetWords - selected.size;
    for (const word of values) {
        if (!selectable(word)) return {invalid: word};
        const key = normalizeWord(word);
        if (!selected.has(key) && !additions.has(key)) additions.set(key, word);
    }
    if (additions.size > available) return {available, required: additions.size};
    return {words: [...additions.values()]};
}

export function validTopics(items) {
    return Array.isArray(items) && items.length <= 3 && new Set(items).size === items.length &&
        items.every(item => topics.includes(item));
}

export function validGoal(value) {
    if (!value || !exams.includes(value.exam) || !validTopics(value.topics)) return false;
    const day = value.date;
    return day === '' || (typeof day === 'string' && /^[1-9]\d{3}-\d\d-\d\d$/.test(day) &&
        Number.isFinite(Date.parse(day)) && new Date(day).toISOString().slice(0, 10) === day);
}

export function buildWordIndex(groups) {
    const pools = new Map(lists.map(list => [list.id, []]));
    const byWord = new Map();
    for (const [tags, words] of Object.entries(groups)) {
        const ids = tags.split(' ');
        for (const word of words.split(' ')) {
            byWord.set(word, ids);
            for (const id of ids) pools.get(id).push(word);
        }
    }
    return {pools, byWord};
}

// Only exact normalized headwords count towards coverage. A derived spelling
// must not silently promote a second, unpractised word to "mastered".
export function listProgress(index, id, mastery) {
    const seen = new Set();
    const mastered = new Set();
    for (const item of mastery) {
        const key = normalizeWord(item.word);
        if (!index.byWord.get(key)?.includes(id)) continue;
        seen.add(key);
        if (item.level === 'mastered') mastered.add(key);
    }
    return {total: index.pools.get(id).length, practiced: seen.size, mastered: mastered.size};
}

export function recommendWords(index, id, items, mastery, recent, selected, skipRecent) {
    const ranks = new Map();
    function consider(word, rank) {
        const key = normalizeWord(word);
        if (!index.byWord.get(key)?.includes(id) || selected.has(key) || (skipRecent && recent.has(key))) return;
        if (recent.has(key)) rank += 10;
        ranks.set(key, Math.min(rank, ranks.get(key) ?? Infinity));
    }
    for (const item of items) {
        if (item.first_response === 'FORGET') consider(item.spelling, 0);
        if (item.first_response === 'VAGUE') consider(item.spelling, 1);
    }
    for (const item of mastery) {
        if (item.is_due || item.level === 'struggling' || item.level === 'learning') consider(item.word, 2);
    }
    return [...ranks].sort((a, b) => a[1] - b[1]).slice(0, 10).map(([word]) => word);
}

export function randomWords(index, id, selected, skip, random = Math.random) {
    const pool = index.pools.get(id).filter(word => !selected.has(word) && !skip.has(word));
    const count = Math.min(10, pool.length, Math.max(0, maxTargetWords - selected.size));
    for (let i = 0; i < count; i++) {
        const at = i + Math.floor(random() * (pool.length - i));
        [pool[i], pool[at]] = [pool[at], pool[i]];
    }
    return pool.slice(0, count);
}
