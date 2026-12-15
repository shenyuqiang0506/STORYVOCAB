const wordPattern = /[\p{L}\p{M}\p{N}]+(?:[-'’][\p{L}\p{M}\p{N}]+)*/gu;
const targetPattern = /^[A-Za-z]+(?:[-'’][A-Za-z]+)*$/;

export const maxTargetWords = 30;

const englishSentences = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('en', {granularity: 'sentence'}) : null;

function splitEnglishSentences(en) {
    const sentences = [];
    let pending = '';
    for (const {segment} of englishSentences?.segment(en) ?? [{segment: en}]) {
        pending += segment;
        if (/\b(?:Mr|Mrs|Ms|Dr|Prof|St)\.\s*$/i.test(pending)) continue;
        if (pending.trim()) sentences.push(pending.trim());
        pending = '';
    }
    if (pending.trim()) sentences.push(pending.trim());
    return sentences;
}

export function readingSentences(paragraph) {
    const pairs = paragraph.sentences?.length ? paragraph.sentences : [paragraph];
    return pairs.flatMap(({en, zh}) => {
        const lines = splitEnglishSentences(en);
        return lines.map(en => ({en, zh: lines.length === 1 ? zh : undefined}));
    });
}

export function normalizeWord(word) {
    return word.trim().toLowerCase().replaceAll('’', "'");
}

export function isTargetWord(word) {
    return targetPattern.test(word);
}

// A spelling hint never changes the server's exact, group-based score.
export function closeSpelling(answer, {word, forms = []}) {
    const typed = normalizeWord(answer);
    if (!typed) return false;
    const options = [word, ...forms].map(normalizeWord);
    if (options.includes(typed)) return false;
    return options.some(expected => {
        if (Math.abs(expected.length - typed.length) > 1) return false;
        let i = 0;
        while (i < typed.length && typed[i] === expected[i]) i++;
        if (expected.length === typed.length) return typed.slice(i + 1) === expected.slice(i + 1);
        return expected.length > typed.length
            ? expected.slice(i + 1) === typed.slice(i)
            : typed.slice(i + 1) === expected.slice(i);
    });
}

function buildWordGroups(vocabulary) {
    const groups = new Map();
    vocabulary.forEach(({word}, index) => {
        groups.set(normalizeWord(word), index + 1);
    });
    // A headword wins over any inflection. A form shared by two other groups is ambiguous.
    const headwords = new Set(groups.keys());
    vocabulary.forEach(({forms}, index) => {
        if (!Array.isArray(forms)) return;
        for (const form of forms) {
            if (typeof form === 'string' && isTargetWord(form.trim())) {
                const key = normalizeWord(form);
                if (headwords.has(key)) continue;
                if (!groups.has(key)) groups.set(key, index + 1);
                else if (groups.get(key) !== index + 1) groups.set(key, null);
            }
        }
    });
    return groups;
}

export function segmentText(text, vocabulary, {includeWords = false} = {}) {
    const groups = buildWordGroups(vocabulary);
    const segments = [];
    let cursor = 0;
    for (const {0: word, index} of text.matchAll(wordPattern)) {
        const groupId = groups.get(normalizeWord(word)) ?? undefined;
        if (groupId === undefined && !(includeWords && isTargetWord(word))) continue;
        if (index > cursor) segments.push({text: text.slice(cursor, index)});
        segments.push({text: word, group_id: groupId});
        cursor = index + word.length;
    }
    if (cursor < text.length) segments.push({text: text.slice(cursor)});
    return segments;
}

export function wordCoverage(paragraphs, vocabulary) {
    const found = vocabulary.map(() => new Set());
    for (const {text, group_id} of segmentText(paragraphs.map(({en}) => en).join('\n'), vocabulary)) {
        if (group_id !== undefined) found[group_id - 1].add(normalizeWord(text));
    }
    const missing = vocabulary.filter((_, index) => !found[index].size).map(({word}) => word);
    return {found, missing};
}

export function missingWords(paragraphs, vocabulary) {
    return wordCoverage(paragraphs, vocabulary).missing;
}

export function scoreAnswers(vocabulary, answers) {
    const groups = buildWordGroups(vocabulary);
    const answer_items = vocabulary.map((_, index) => {
        const group_id = index + 1;
        const answer = answers[group_id] ?? '';
        return {group_id, answer, correct: groups.get(normalizeWord(answer)) === group_id};
    });
    const correct_count = answer_items.filter(item => item.correct).length;
    const total_count = answer_items.length;
    return {answer_items, correct_count, total_count, ratio: correct_count / total_count};
}
