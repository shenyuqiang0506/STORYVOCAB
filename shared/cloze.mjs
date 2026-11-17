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

export function segmentText(text, vocabulary, {includeWords = false} = {}) {
    const groups = new Map(vocabulary.map(({word}, index) => [normalizeWord(word), index + 1]));
    const segments = [];
    let cursor = 0;
    for (const {0: word, index} of text.matchAll(wordPattern)) {
        const groupId = groups.get(normalizeWord(word));
        if (groupId === undefined && !(includeWords && isTargetWord(word))) continue;
        if (index > cursor) segments.push({text: text.slice(cursor, index)});
        segments.push({text: word, group_id: groupId});
        cursor = index + word.length;
    }
    if (cursor < text.length) segments.push({text: text.slice(cursor)});
    return segments;
}

export function missingWords(paragraphs, vocabulary) {
    const found = new Set(paragraphs.flatMap(({en}) => segmentText(en, vocabulary).map(segment => segment.group_id)));
    return vocabulary.filter((_, index) => !found.has(index + 1)).map(({word}) => word);
}

export function scoreAnswers(vocabulary, answers) {
    const answer_items = vocabulary.map(({word}, index) => {
        const group_id = index + 1;
        const answer = answers[group_id] ?? '';
        return {group_id, answer, correct: normalizeWord(answer) === normalizeWord(word)};
    });
    const correct_count = answer_items.filter(item => item.correct).length;
    const total_count = answer_items.length;
    return {answer_items, correct_count, total_count, ratio: correct_count / total_count};
}

export function toMarkji(story) {
    return story.paragraphs.map(({en}) => {
        if (/^---\r?$/m.test(en)) {
            throw new Error('原文有单独一行 ---，请调整这一行后再导出。');
        }
        if (/\\[\[\]]/.test(en)) {
            throw new Error('原文包含紧邻方括号的反斜杠，请调整该处后再导出。');
        }
        return segmentText(en, story.vocabulary).map(({text, group_id}) => {
            return group_id === undefined ? text.replace(/[\[\]]/g, '\\$&') : `[F#${group_id}#${text}]`;
        }).join('');
    }).join('\n\n');
}
