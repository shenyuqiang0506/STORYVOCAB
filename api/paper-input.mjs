import {paperImages} from './paper-images.mjs';
import {examNames, parsePaper} from '../shared/exam-paper.mjs';
import {badInput, text} from './errors.mjs';
import {hash} from './maimemo.mjs';

function yearOf(value) {
    if (typeof value !== 'number' && typeof value !== 'string') throw badInput('请输入有效的考试年份。');
    const year = Number(value);
    if (!Number.isInteger(year) || year < 1900 || year > 2100) throw badInput('请输入有效的考试年份。');
    return year;
}

export function paperInput(body, current) {
    const {exam, year} = body;
    if (typeof exam !== 'string' || !Object.hasOwn(examNames, exam)) throw badInput('请选择考试类型。');
    const source = text(body.source, 60000, '原文与题目');
    const answers = text(body.answers, 12000, '参考答案', true);
    const originals = body.images === undefined ? current?.images ?? [] : body.images;
    if (!Array.isArray(originals) || originals.length > 150 || originals.some(item => !Number.isInteger(item?.number))) {
        throw badInput('原图列表格式有误。');
    }
    const parsed = parsePaper(source, answers, originals.map(item => item.number), exam);
    if (parsed.count > 150 || parsed.sections.length > 50) throw badInput('单份试卷最多 50 篇材料、150 道题，请分卷导入。');
    const images = paperImages(originals, new Set(parsed.sections.flatMap(group => group.questions.map(q => q.number))));
    const fields = {
        images, image_count: images.length,
        title: text(body.title, 120, '试卷名称'), exam, year: yearOf(year),
        edition: text(body.edition, 60, '场次与卷别', true),
        filename: text(body.filename, 240, '文件名', true),
        answer_filename: text(body.answer_filename, 240, '答案文件名', true), source, answers,
        digest: hash(source.normalize('NFKC').replace(/\s+/g, ' ')),
        count: parsed.count, answered: parsed.answered, issues: parsed.issues.length,
    };
    return {fields,parsed};
}

export const pageSize = 15;

export function paperQuery(query) {
    const {exam, year, q} = query;
    const page = Number(query.page ?? 1);
    if (!Number.isInteger(page) || page < 1 || page > 10000) throw badInput('页码无效。');
    const filter = {};
    if (exam) {
        if (typeof exam !== 'string' || !Object.hasOwn(examNames, exam)) throw badInput('请选择考试类型。');
        filter.exam = exam;
    }
    if (year) filter.year = yearOf(year);
    if (q) {
        const pattern = new RegExp(text(q, 100, '关键词').replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
        filter.$or = [{title: pattern}, {edition: pattern}];
    }
    return {filter, page};
}
