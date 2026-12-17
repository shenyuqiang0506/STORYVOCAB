import {isTargetWord, lemmaCandidates, normalizeWord} from '../shared/cloze.mjs';
import {studyDate} from './study.mjs';

const intervals = [1, 3, 7];
const tierRank = {struggling: 0, learning: 1, familiar: 2, mastered: 3};

// Replay saved attempts in order. A redo before the due date cannot skip an interval.
export async function reviewSchedule(attempts, now = new Date()) {
    const pending = new Map();
    const stats = new Map();
    const today = studyDate(now);
    for await (const {checked_at, words, answer_items} of attempts) {
        const date = studyDate(checked_at);
        if (date > today) continue;
        for (const {group_id, correct} of answer_items ?? []) {
            const word = words?.[group_id - 1];
            if (typeof word !== 'string' || !isTargetWord(word) || typeof correct !== 'boolean') continue;
            const key = normalizeWord(word);

            const stat = stats.get(key) ?? {
                word,
                correct_count: 0,
                wrong_count: 0,
                wrong_streak: 0,
                graduated: false,
                last_checked_at: checked_at,
            };
            stat.word = word;
            if (checked_at >= stat.last_checked_at) stat.last_checked_at = checked_at;
            if (correct) {
                stat.correct_count++;
                stat.wrong_streak = 0;
            } else {
                stat.wrong_count++;
                stat.wrong_streak++;
            }
            stats.set(key, stat);

            const current = pending.get(key);
            if (correct && (!current || date < current.due)) continue;
            const step = correct ? current.step + 1 : 0;
            if (step === intervals.length) {
                pending.delete(key);
                stat.graduated = true;
            } else {
                if (!correct) stat.graduated = false;
                const due = studyDate(new Date(+checked_at + intervals[step] * 86_400_000));
                pending.set(key, {word, due, step});
            }
        }
    }

    const mastery_counts = {struggling: 0, learning: 0, familiar: 0, mastered: 0, total: 0};
    const mastery = [];
    for (const [key, stat] of stats) {
        const active = pending.get(key);
        let level;
        if (active) {
            if (active.step === 0 && (stat.wrong_count >= 2 || stat.wrong_streak >= 2)) {
                level = 'struggling';
            } else if (active.step <= 1) {
                level = 'learning';
            } else {
                level = 'familiar';
            }
        } else if (stat.graduated || stat.correct_count >= 2) {
            level = 'mastered';
        } else {
            level = 'familiar';
        }
        mastery_counts[level]++;
        mastery_counts.total++;
        const total = stat.correct_count + stat.wrong_count;
        const is_due = Boolean(active && active.due <= today);
        mastery.push({
            word: active?.word ?? stat.word,
            key,
            level,
            step: active ? active.step : (stat.graduated ? intervals.length : null),
            due: active?.due ?? null,
            is_due,
            correct_count: stat.correct_count,
            wrong_count: stat.wrong_count,
            accuracy: total ? Math.round((stat.correct_count / total) * 1000) / 1000 : 0,
            last_checked_at: stat.last_checked_at,
        });
    }
    mastery.sort((a, b) =>
        Number(b.is_due) - Number(a.is_due) ||
        tierRank[a.level] - tierRank[b.level] ||
        b.wrong_count - a.wrong_count ||
        a.word.localeCompare(b.word)
    );

    const flash_candidates = mastery.filter(item =>
        item.is_due || item.level === 'struggling' || item.level === 'learning' ||
        (item.level === 'familiar' && item.wrong_count > 0)
    );

    const ordered = [...pending.values()].sort((a, b) => a.due.localeCompare(b.due) || a.word.localeCompare(b.word));
    return {
        due: ordered.filter(item => item.due <= today).map(item => item.word),
        next_date: ordered.find(item => item.due > today)?.due ?? null,
        pending: ordered.length,
        mastery,
        mastery_counts,
        flash_available: flash_candidates.length,
    };
}

const masteryIndexCache = new WeakMap();
const reviewsCacheByDb = new WeakMap();
const REVIEWS_CACHE_TTL_MS = 5 * 60_000;
const REVIEWS_CACHE_MAX_USERS = 500;

function masteryIndex(reviews) {
    let byKey = masteryIndexCache.get(reviews);
    if (!byKey) {
        byKey = new Map(reviews.mastery.map(item => [item.key, item]));
        masteryIndexCache.set(reviews, byKey);
    }
    return byKey;
}

export function findMasteryForWord(reviews, rawWord) {
    if (!reviews?.mastery?.length || typeof rawWord !== 'string') return null;
    const key = normalizeWord(rawWord);
    const byKey = masteryIndex(reviews);
    if (byKey.has(key)) return byKey.get(key);
    for (const candidate of lemmaCandidates(key)) {
        if (byKey.has(candidate)) return byKey.get(candidate);
    }
    return null;
}

export function invalidateUserReviews(db, userId) {
    if (!db || typeof db !== 'object') return;
    const store = reviewsCacheByDb.get(db);
    if (!store) return;
    if (userId === undefined) store.clear();
    else store.delete(String(userId));
}

async function computeUserReviews(db, userId) {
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

export async function userReviews(db, userId) {
    if (!db || typeof db !== 'object' || !userId) return computeUserReviews(db, userId);
    let store = reviewsCacheByDb.get(db);
    if (!store) {
        store = new Map();
        reviewsCacheByDb.set(db, store);
    }
    const key = String(userId);
    const today = studyDate();
    const now = Date.now();
    const hit = store.get(key);
    if (hit && hit.day === today && now < hit.expires) {
        return hit.promise;
    }
    const promise = computeUserReviews(db, userId).catch(error => {
        if (store.get(key)?.promise === promise) store.delete(key);
        throw error;
    });
    if (!store.has(key) && store.size >= REVIEWS_CACHE_MAX_USERS) {
        const oldest = store.keys().next().value;
        if (oldest !== undefined) store.delete(oldest);
    }
    store.set(key, {day: today, expires: now + REVIEWS_CACHE_TTL_MS, promise});
    return promise;
}
