import {parseCetPaper, parseCetWhole, cetKeys, cetTranslation} from './cet-paper.mjs';
import {parseFullPaper, paperLines, splitExamDocument, englishTwoKeys, answerHeading} from './postgraduate-paper.mjs';

export {splitExamDocument};
export const examNames = {
    postgraduate1: '考研英语一', postgraduate2: '考研英语二', cet4: '大学英语四级', cet6: '大学英语六级',
};
export const paperKinds = {
    whole:'整卷', reading:'阅读理解', cloze:'完形填空', bank:'选词填空', longMatch:'长篇匹配', matching:'考研新题型',
    gap:'段落填空', order:'段落排序', heading:'小标题匹配', correspondence:'多项对应',
    listening:'听力', translation:'翻译', writing:'写作'
};
export const paperStates = {draft: '草稿', reviewed: '已校对', published: '已发布', withdrawn: '已下架', archived: '已归档'};

// Keep the administrator's student preview and the published question sheet identical.
export function studentSections(sections, indices) {
    return sections.filter((_, i) => indices.includes(i)).map(({title, kind, passage, questions, choices, mode, order}) => ({
        title, kind: kind ?? 'reading', passage, ...(choices && {choices}), ...(mode && {mode}), ...(order && {order}),
        questions: questions.map(({number, stem, options, label}) => ({number, stem, options, ...(label && {label})}))
    }));
}

// OCR can append an answer line to the last option. Flag common markers for human review.
export function hasAnswerMarker(value) {
    return /(?:答案|解析|译文|范文)\s*[:：]|【(?:参考答案|答案|解析|参考译文|参考范文)】|^(?:参考)?(?:译文|范文)\s*$|^(?:sample|model|reference)\s+(?:translation|essay|answer)\s*(?:[:：]|$)|\b(?:answer key|correct answer)\s*:|\banswer\s*:\s*(?:\[[A-Z]\]|[A-Z](?=[.,;，。；]|$)|$)/im.test(value);
}
export const paperImageLimits = {perFile: 4 * 1024 ** 2, total: 6 * 1024 ** 2, pixels: 24_000_000};

function parseKeys(raw, issues, full, cet) {
    const keys = new Map();
    function add(id, answer, explanation = '') {
        if (keys.has(id)) {
            issues.push('第 ' + id + ' 题答案重复，请只保留一个。');
            keys.set(id, null);
        } else keys.set(id, {answer, explanation});
    }
    const lines = paperLines(raw);
    const singleTranslation = full?.some(s=>s.kind==='translation' && s.questions.length===1);
    const {objective,translation:reference} = cet ? cetKeys(lines,issues) :
        singleTranslation ? englishTwoKeys(lines,issues) : {objective:lines};
    if (reference) add(cet ? cetTranslation : 46,reference);
    for (const original of objective) {
        if (answerHeading.test(original)) continue;
        if (full && /^(?:Section\s+(?:I+|Ⅰ|Ⅱ|[12])\s+.+|Part [ABC]|\d{4}\s*年.*考试)$/i.test(original)) continue;
        const line = original.normalize('NFKC');
        const translation = full && /^(4[6-9]|50)[.、:]\s*(.+)$/.exec(original);
        if (translation) {
            add(+translation[1], translation[2]);
            continue;
        }
        const group = /^(\d{1,3})\s*[-–—~至]\s*(\d{1,3})\s*[:.]?\s*([A-Z][A-Z\s]*)$/i.exec(line);
        if (group) {
            const letters = group[3].replace(/\s/g, '').toUpperCase();
            if (+group[2] - +group[1] + 1 !== letters.length) {
                issues.push('第 ' + group[1] + '–' + group[2] + ' 题的答案数量与题号范围不符。');
            } else [...letters].forEach((letter, i) => add(+group[1] + i, letter));
            continue;
        }
        // Normalize answer labels only. Evidence must retain the original punctuation.
        const [label, ...notes] = original.split(/[|｜]/);
        const part = label.normalize('NFKC');
        const key = /\b(\d{1,3})\s*[.:、-]?\s*(?:\[([A-Z])\]|\(([A-Z])\)|([A-Z]))(?=$|[\s,，;；、])/gi;
        const pairs = [...part.matchAll(key)];
        if (!pairs.length || part.replace(key, '').replace(/[\s,，;；、]/g, '') || (notes.length && pairs.length !== 1)) {
            issues.push('答案格式有误，请按题号填写，如 21C 22B。');
            continue;
        }
        for (const [, number, a, b, c] of pairs) add(+number, (a || b || c).toUpperCase(), notes.join('|').trim());
    }
    return keys;
}

function parseReading(source, issues) {
    const sections = [];
    let section, question, option;
    const lines = source.replace(/\r\n?/g, '\n')
        .replace(/[ \t](?=\[[A-D]\]|\([A-D]\)|[A-D][.．、)]\s)/g, '\n').split('\n');
    for (const row of lines) {
        const line = row.trim();
        if (!line) continue;
        const heading = /^(?:text|passage)\s+(?:\d+|one|two|three|four|five|six|[ivx]+)\s*[:：]?$/i.test(line);
        if (!section || heading) {
            section = {title: heading ? line : '阅读材料', passage: '', questions: []};
            sections.push(section);
            question = null;
            if (heading) continue;
        }
        const stem = /^(\d{1,3})[.．、)）:：](?!\d)\s*(.*)$/.exec(line);
        const choice = /^(?:\[([A-D])\]|\(([A-D])\)|([A-D])[.．、)）])\s*(.*)$/.exec(line);
        if (stem) {
            const number = Number(stem[1]);
            question = {number, stem: stem[2], options: {}};
            section.questions.push(question);
            option = null;
        } else if (choice && question) {
            option = choice[1] || choice[2] || choice[3];
            if (option in question.options) issues.push('第 ' + question.number + ' 题选项 ' + option + ' 重复。');
            question.options[option] = choice[4];
        } else if (!question) {
            section.passage += (section.passage ? '\n' : '') + line;
        } else if (option) {
            question.options[option] = (question.options[option] + ' ' + line).trim();
        } else {
            question.stem = (question.stem + ' ' + line).trim();
        }
    }

    return sections;
}

// Keep the editable source intact. The server repeats the same checks on every save.
export function parsePaper(source, answers = '', imageNumbers = [], exam) {
    const issues = [];
    const doc = splitExamDocument(source);
    const lineNumbers = [];
    const lines = paperLines(doc.source, lineNumbers);
    const cet = parseCetWhole(lines,lineNumbers,parseReading,issues,imageNumbers);
    const full = cet ? null : parseFullPaper(lines, lineNumbers, doc.exam ?? exam, parseReading, issues, imageNumbers);
    if (((full || cet) && exam && doc.exam && doc.exam!==exam) || (cet && (exam ?? doc.exam)?.startsWith('postgraduate'))) {
        issues.push('题面与所选考试类型不一致，请核对卷别。');
    }
    const sections = cet ?? full ?? parseCetPaper(lines,lineNumbers,parseReading,issues) ?? parseReading(lines.join('\n'), issues);
    if (doc.answers && answers.trim()) issues.push('原卷和答案栏都有答案，请只保留一份。');
    const keys = parseKeys(answers.trim() || doc.answers, issues, full, cet);
    const numbers = new Set();
    let last, answered = 0;
    const count = sections.reduce((total, s) => total + s.questions.length, 0);
    if (!count && !full && !cet && source.trim()) issues.push('未识别到题目，请将题号和题干放在行首，如 21. What …');
    for (const group of sections) {
        if (!group.passage) issues.push(group.title + ' 缺少原文。');
        if (hasAnswerMarker(group.passage)) issues.push(group.title + ' 原文中疑似包含答案，请移至参考答案栏。');
        if (count && !group.questions.length) issues.push(group.title + ' 下未识别到题目。');
        const used = new Set(group.order?.filter(v=>typeof v==='string'));
        for (const item of group.questions) {
            const {number} = item;
            const unnumbered = cet && (group.kind==='writing' || group.kind==='translation');
            const label = unnumbered ? group.title : '第 ' + number + ' 题';
            if ([item.stem, ...Object.values(item.options)].some(hasAnswerMarker)) {
                issues.push(label + ' 题面中疑似包含答案，请移至参考答案栏。');
            }
            if (!number || numbers.has(number)) issues.push('题号无效或重复，请检查' + label + '。');
            else if (!unnumbered && last !== undefined && number !== last + 1) {
                issues.push('第 ' + last + ' 题之后应为第 ' + (last + 1) + ' 题，请核对题号。');
            }
            if (!unnumbered) last = number;
            numbers.add(number);
            if (group.kind === 'writing') {
                if (keys.has(number)) issues.push(label + ' 为写作题，请单独保留范文。');
                continue;
            }
            if (!item.stem) issues.push(label + ' 缺少题干。');
            if (!group.kind || group.kind === 'cloze' || group.kind==='listening') {
                const missing = [...'ABCD'].filter(k => !item.options[k]);
                if (missing.length) issues.push(label + ' 缺少选项 ' + missing.join('、') + '。');
            }
            if (!keys.has(number)) issues.push(label + (group.kind==='translation' ? ' 缺少参考译文。' : ' 未填写答案。'));
            const key = keys.get(number);
            if (!key) continue;
            if (group.choices) {
                if (!group.choices[key.answer]) issues.push(label + ' 的答案没有对应选项。');
                if (group.kind==='bank' && used.has(key.answer)) issues.push(label+' 的备选词已经用过。');
                if (group.kind==='matching' && used.has(key.answer)) issues.push(label + ' 与已给段落或其他题答案重复。');
                used.add(key.answer);
            } else if (group.kind === 'translation') {
                if (cet && !/[A-Za-z]{2,}/.test(key.answer)) {
                    issues.push('汉译英请填写英文参考译文。');
                } else if (!cet && (/^[A-Z]$/i.test(key.answer) || (group.questions.length===1 && !/\p{Script=Han}/u.test(key.answer)))) {
                    issues.push(label + ' 请填写中文参考译文。');
                }
            } else if (!item.options[key.answer]) {
                issues.push(label + ' 的答案没有对应选项。');
                continue;
            }
            Object.assign(item, key);
            answered++;
        }
    }
    for (const number of keys.keys()) {
        if (!numbers.has(number)) issues.push('答案 ' + number + ' 没有对应题目。');
    }
    for (const number of imageNumbers) {
        if (!numbers.has(number)) issues.push('第 ' + number + ' 题已不存在，请移除对应的原图或恢复题号。');
    }
    return {sections, count, answered, issues};
}

// Only a verbatim excerpt can be linked to the passage. Keep other notes as editorial prose.
export function paperSolutions(sections, indices, explanations, translations) {
    const solutions = {};
    for (const i of indices) {
        const {questions,kind,passage,choices} = sections[i];
        for (const q of questions) {
            if (kind==='translation') {
                if (translations && q.answer) solutions[q.number] = {translation:q.answer};
                continue;
            }
            if (!explanations || !q.explanation) continue;
            const notes = [];
            const options = {};
            let evidence;
            for (const part of q.explanation.split('|').map(s=>s.trim()).filter(Boolean)) {
                const option = /^(?:选项\s*)?([A-Z])\s*[:：]\s*(.+)$/.exec(part);
                const quote = /^(?:原文)?依据\s*[:：]\s*(.+)$/.exec(part)?.[1];
                if (quote && passage.includes(quote) && !evidence) evidence = quote;
                else if (option && (kind==='matching' || choices?.[option[1]] || q.options[option[1]])) options[option[1]] = option[2];
                else notes.push(part);
            }
            solutions[q.number] = {explanation:notes.join('\n'), options, ...(evidence && {evidence})};
        }
    }
    return solutions;
}
