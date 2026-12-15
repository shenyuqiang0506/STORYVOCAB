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

export function userReviews(db, userId) {
    const rows = db.collection('practice_sessions').aggregate([
        {$match: {user_id: userId}},
        {$sort: {checked_at: 1, _id: 1}},
        {$lookup: {
            from: 'generations', localField: 'generation_id', foreignField: '_id',
            pipeline: [{$match: {user_id: userId}}, {$project: {words: {$ifNull: ['$input_words', '$story.vocabulary.word']}}}],
            as: 'source'
        }},
        {$unwind: '$source'},
        {$project: {_id: 0, checked_at: 1, words: '$source.words', 'answer_items.group_id': 1, 'answer_items.correct': 1}}
    ]);
    return reviewSchedule(rows);
}
