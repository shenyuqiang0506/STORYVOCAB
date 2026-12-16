import {isTargetWord, normalizeWord} from '../shared/cloze.mjs';
import {studyDate} from './study.mjs';

const intervals = [1, 3, 7];

// Replay saved attempts in order. A redo before the due date cannot skip an interval.
export async function reviewSchedule(attempts, now = new Date()) {
    const pending = new Map();
    const today = studyDate(now);
    for await (const {checked_at, words, answer_items} of attempts) {
        const date = studyDate(checked_at);
        if (date > today) continue;
        for (const {group_id, correct} of answer_items ?? []) {
            const word = words?.[group_id - 1];
            if (typeof word !== 'string' || !isTargetWord(word) || typeof correct !== 'boolean') continue;
            const key = normalizeWord(word);
            const current = pending.get(key);
            if (correct && (!current || date < current.due)) continue;
            const step = correct ? current.step + 1 : 0;
            if (step === intervals.length) {
                pending.delete(key);
            } else {
                const due = studyDate(new Date(+checked_at + intervals[step] * 86_400_000));
                pending.set(key, {word, due, step});
            }
        }
    }
    const ordered = [...pending.values()].sort((a, b) => a.due.localeCompare(b.due) || a.word.localeCompare(b.word));
    return {
        due: ordered.filter(item => item.due <= today).map(item => item.word),
        next_date: ordered.find(item => item.due > today)?.due ?? null,
        pending: ordered.length
    };
}

export async function userReviews(db, userId) {
    const rows = await db.collection('practice_sessions').find({user_id: userId}, {
        projection: {
            _id: 1,
            generation_id: 1,
            checked_at: 1,
            words: 1,
            'answer_items.group_id': 1,
            'answer_items.correct': 1,
        }
    }).sort({checked_at: 1, _id: 1}).toArray();

    const missingGenerationIds = [];
    const seenIds = new Set();
    for (const row of rows) {
        if (!Array.isArray(row.words) && row.generation_id) {
            const key = String(row.generation_id);
            if (!seenIds.has(key)) {
                seenIds.add(key);
                missingGenerationIds.push(row.generation_id);
            }
        }
    }

    let wordsByGeneration = null;
    if (missingGenerationIds.length) {
        const stories = await db.collection('generations').find(
            {_id: {$in: missingGenerationIds}, user_id: userId},
            {projection: {input_words: 1, 'story.vocabulary.word': 1}}
        ).toArray();
        wordsByGeneration = new Map(stories.map(doc => [
            String(doc._id),
            Array.isArray(doc.input_words) ? doc.input_words : doc.story?.vocabulary?.map(item => item.word),
        ]));
    }

    const attempts = [];
    for (const row of rows) {
        const words = Array.isArray(row.words) ? row.words : wordsByGeneration?.get(String(row.generation_id));
        if (Array.isArray(words)) {
            attempts.push({checked_at: row.checked_at, words, answer_items: row.answer_items});
        }
    }
    return reviewSchedule(attempts);
}
