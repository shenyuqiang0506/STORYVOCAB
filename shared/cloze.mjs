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

// Context links and flash blanks must agree on token boundaries, including contractions.
export function wordMatches(text) {
    return text.matchAll(wordPattern);
}

function undouble(stem) {
    return /([b-df-hj-np-tv-z])\1$/.test(stem) ? stem.slice(0, -1) : null;
}

function pushStemCandidates(key, push) {
    if (key.length < 4) return;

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
        push(`${key.slice(0, -2)}is`);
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
}

export function lemmaCandidates(word) {
    const key = normalizeWord(word);
    const candidates = [];
    const push = value => {
        if (value && value.length >= 2 && !candidates.includes(value)) candidates.push(value);
    };
    if (key.endsWith("'s") && key.length >= 4) {
        const base = key.slice(0, -2);
        push(base);
        pushStemCandidates(base, push);
    }
    pushStemCandidates(key, push);
    return candidates;
}

export function inferVocabularyForms(paragraphs, vocabulary) {
    if (!paragraphs.length || !vocabulary.length) return vocabulary;
    const headwordToIndex = new Map();
    vocabulary.forEach(({word}, index) => {
        const key = normalizeWord(word);
        if (!headwordToIndex.has(key)) headwordToIndex.set(key, index);
    });
    const declared = buildWordGroups(vocabulary);
    const additions = vocabulary.map(() => []);
    const seenPerTarget = vocabulary.map(({word, forms}) => new Set([
        normalizeWord(word),
        ...(Array.isArray(forms) ? forms.filter(f => typeof f === 'string').map(normalizeWord) : []),
    ]));

    const fullText = paragraphs.map(({en}) => en).join('\n');
    for (const {0: token} of fullText.matchAll(wordPattern)) {
        if (token.length > 60 || !isTargetWord(token)) continue;
        const norm = normalizeWord(token);
        if (headwordToIndex.has(norm) || declared.has(norm)) continue;
        const matched = [...new Set(
            lemmaCandidates(norm)
                .map(lemma => headwordToIndex.get(lemma))
                .filter(index => index !== undefined)
        )];
        if (matched.length !== 1) continue;
        const targetIndex = matched[0];
        if (!seenPerTarget[targetIndex].has(norm)) {
            seenPerTarget[targetIndex].add(norm);
            additions[targetIndex].push(token);
        }
    }

    return vocabulary.map((entry, index) => {
        const extra = additions[index];
        if (!extra.length) return entry;
        const merged = [...(entry.forms ?? []), ...extra].slice(0, 12);
        return {...entry, forms: merged};
    });
}

// Use the surface form at this occurrence, even when several blanks share an answer.
export function blankHint(surface, entry) {
    const hidden = new Set([surface, entry.word, ...(entry.forms ?? [])].map(normalizeWord));
    const masked = (entry.meaning ?? '').replace(/[A-Za-z]+(?:[-'’][A-Za-z]+)*/g,
        token => hidden.has(normalizeWord(token)) ? '~' : token).trim();
    const letters = surface.replace(/[-'’]/g, '').length;
    return {meaning: /[\p{L}\p{N}]/u.test(masked) ? masked : '', initial: letters > 1 ? surface[0] : '', letters};
}

// Compare against all accepted forms before diagnosing a single edit. Never award credit here.
export function spellingIssue(answer, {word, forms = []}) {
    const typed = normalizeWord(answer);
    if (!typed) return null;
    const options = [word, ...forms].map(normalizeWord);
    if (options.includes(typed)) return null;
    for (const expected of options) {
        const delta = expected.length - typed.length;
        if (Math.abs(delta) > 1) continue;
        let at = 0;
        while (at < typed.length && typed[at] === expected[at]) at++;
        if (delta === 1 && expected.slice(at + 1) === typed.slice(at)) return {kind:'missing', at, expected};
        if (delta === -1 && typed.slice(at + 1) === expected.slice(at)) return {kind:'extra', at, expected};
        if (delta !== 0) continue;
        if (typed.slice(at + 1) === expected.slice(at + 1)) return {kind:'replaced', at, expected};
        if (/^[a-z]{2}$/.test(expected.slice(at, at + 2)) &&
            typed[at] === expected[at + 1] && typed[at + 1] === expected[at] &&
            typed.slice(at + 2) === expected.slice(at + 2)) return {kind:'transposed', at, expected};
    }
    return null;
}

export function closeSpelling(answer, entry) {
    return spellingIssue(answer, entry) !== null;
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
    for (const {0: word, index} of wordMatches(text)) {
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

// One-based positions count selectable English tokens only, across paragraph boundaries.
export function readingTokens(story) {
    let position = 0;
    return story.paragraphs.map(({en}) => segmentText(en, story.vocabulary, {includeWords:true}).map(({text,group_id}) => {
        if (!isTargetWord(text) || text.length > 60) return {text};
        const entry = group_id && story.vocabulary[group_id - 1];
        return {text, position: ++position, word:entry ? entry.word : normalizeWord(text)};
    }));
}

export function readingBlanks(tokens, positions) {
    if (!Array.isArray(positions) || !positions.length || positions.length > maxTargetWords ||
        !positions.every(n => Number.isSafeInteger(n) && n > 0)) return null;
    const selected = new Set(positions);
    const blanks = tokens.flat().filter(t => selected.has(t.position));
    if (blanks.length !== positions.length || new Set(blanks.map(t => normalizeWord(t.word))).size !== blanks.length ||
        blanks.some((t, i) => t.position !== positions[i])) return null;
    return blanks;
}
