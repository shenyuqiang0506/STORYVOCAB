import {badInput} from '../errors.mjs';
import {importStory} from '../stories.mjs';
import {checkAnalyses, checkQuestions} from './processing.mjs';
import {readingPlan} from './plan.mjs';

export function validateEdition(row) {
    const {source} = row;
    if (!source.license || !source.authors.length || !source.publication ||
        !source.original_title || !source.date || !source.copyright) throw badInput('请核对署名、来源、日期和站内展示许可。');
    if (!row.topic || !row.focus || !row.guide || row.vocabulary.some(v => !v.meaning)) {
        throw badInput('请补充主题、导读、训练重点和词义。');
    }
    if (row.pairs || row.ai?.status === 'ready') {
        if (!row.pairs || !['四级','六级','考研','雅思'].includes(row.level)) throw badInput('请核对分级与逐句译文。');
        checkQuestions(row.questions, row.pairs.flat().length);
        if (row.analyses) checkAnalyses(row.analyses, row.pairs.flat().length);
    }
    importStory(row);
}

function readyForReview(row) {
    try {
        validateEdition(row);
        return true;
    } catch (error) {
        if (error.status === 400) return false;
        throw error;
    }
}

export async function inventory(db) {
    const plan = await readingPlan(db, readyForReview);
    const missing = plan.slots.filter(slot => !slot.article && !slot.candidate).length;
    // Ungraded articles cannot cover any particular issue yet, but limit the incoming queue.
    const incoming = await db.collection('reading_articles').countDocuments({
        state:'draft',provider:{$in:['plos','owid']}, revision:1, ai:{$exists:false}, vocabulary:{$size:0}
    });
    return {...plan, missing, incoming, collect:Math.max(0, missing - incoming)};
}
