// Normalize only for preview. The original page markers, layout and OCR remain editable.
export function paperLines(text, lineNumbers) {
    return text.replace(/[\u200b\ufeff]/g, '').split(/\r\n?|\n/)
        .map(line => line.trim().replace(/^#{1,6}\s+/, ''))
        .filter((line, index) => {
            if (!line || /^(?:<!--\s*page\s*\d+\s*-->|-{3,}|\[\]:)$/i.test(line)) return false;
            lineNumbers?.push(index);
            return true;
        })
        .map(line => line.replace(/[ \t]*\$\s*\^\{(th|st|nd|rd)\}\s*\$/gi, '$1'));
}

export function splitExamDocument(input) {
    const lines = input.replace(/\r\n?/g, '\n').split('\n');
    const cover = lines.slice(0, 30).join(' ').replace(/\s+/g, '');
    const subject = /英语[（(]?([一二])[）)]?/.exec(cover)?.[1];
    const exam = subject === '一' ? 'postgraduate1' : subject === '二' ? 'postgraduate2' :
        /英语四级|CET-?4/i.test(cover) ? 'cet4' : /英语六级|CET-?6/i.test(cover) ? 'cet6' : undefined;
    const year = cover.match(/(?:19|20)\d{2}年/)?.[0].slice(0, 4);
    let index = lines.findIndex(line => /^(?:.{0,75}试题答案|参考答案|答案与解析)[：:]?$/.test(line.replace(/^[#\s]+/, '').trim()));
    if (index < 0) return {source: input, answers: '', year, exam};
    let prev = index - 1;
    while (prev >= 0 && !lines[prev].trim()) prev--;
    if (/^\s*#*\s*\d{4}\s*年.*考试\s*$/.test(lines[prev])) index = prev;
    prev = index - 1;
    while (prev >= 0 && !lines[prev].trim()) prev--;
    if (/^\s*<!--\s*page\s*\d+\s*-->/i.test(lines[prev])) index = prev;
    return {source: lines.slice(0, index).join('\n').trim(), answers: lines.slice(index).join('\n').trim(), year, exam};
}

const clozeStart = /^Section\s+(?:I|Ⅰ|1)\s+Use of English\b/i;
const readingStart = /^Section\s+(?:II|Ⅱ|2)\s+Reading Comprehension\b/i;
const question = (number, stem) => ({number, stem, options: {}});
const range = (start, length) => Array.from({length}, (_, i) => start + i);

function parseCloze(raw, issues) {
    const passage = raw.split(/<table\b/i)[0].trim().replace(/\$?\s*\\underline\{(\d+)\}\s*\$?/g, ' 【$1】');
    const questions = [];
    // Extract only text from table cells. Never mount imported HTML or fetch embedded assets.
    for (const row of raw.split(/<tr\b[^>]*>/i).slice(1)) {
        const cells = row.split(/<td\b[^>]*>/i).slice(1).map(cell => cell.split(/<\/td>/i)[0].replace(/<[^>]*>/g, '').trim());
        const number = Number(cells.shift()?.match(/^(\d{1,3})[.．、]?$/)?.[1]);
        if (!number || cells.length !== 4) {
            issues.push('完形填空的表格应每行包含题号和四个选项。');
            continue;
        }
        const item = question(number, '第 ' + number + ' 空');
        for (const cell of cells) {
            const choice = /^\[([A-D])\]\s*(.+)$/s.exec(cell);
            if (choice) item.options[choice[1]] = choice[2];
        }
        questions.push(item);
    }
    const blanks = [...passage.matchAll(/【(\d+)】/g)].map(m => Number(m[1]));
    const missing = range(1, 20).filter(n => !blanks.includes(n));
    if (missing.length) issues.push('完形第 ' + missing.join('、') + ' 空缺少明确标记，请核对后用【题号】标出。');
    else if (blanks.some((n, i) => n !== i + 1)) issues.push('完形填空的空号重复或顺序有误。');
    return {kind: 'cloze', title: '完形填空', passage, questions};
}

function parseMatching(passage, issues) {
    const choices = [...passage.matchAll(/^\[([A-G])\]\s*.+/gm)].map(m => m[1]);
    if (choices.sort().join('') !== 'ABCDEFG') issues.push('新题型请核对 [A] 至 [G] 七个选项。');
    const ordering = /numbered boxes|correctly placed|排序框/i.test(passage);
    const given = [...passage.matchAll(/paragraph\s+([A-G])\s+has been correctly placed/gi)].map(m => m[1].toUpperCase());
    const order = passage.match(/^排序框[：:](.+)$/m)?.[1].match(/\b(?:\d+|[A-G])\b/g) ?? [];
    const numbers = range(41, 5);
    if (ordering && (order.filter(s => /^\d/.test(s)).join() !== numbers.join() ||
        !given.every(letter => order.includes(letter)) || !order.some(s => /^[A-G]$/.test(s)))) {
        issues.push('第 41–45 题请按原卷补一行「排序框：」，用空格隔开题号和已给字母。');
    }
    const markers = [...passage.matchAll(/[（(](4[1-5])[）)]/g)].map(m => +m[1]);
    if (!ordering && markers.join() !== numbers.join()) issues.push('请核对新题型原文中的 (41) 至 (45) 题号。');
    const questions = numbers.map(n => question(n, '第 ' + n + ' 空'));
    return {kind: 'matching', title: ordering ? '新题型 · 段落排序' : '新题型', passage, questions, given};
}

function parseTranslation(passage, issues) {
    const markers = [...passage.matchAll(/[（(](4[6-9]|50)[）)]/g)];
    let incomplete = false;
    const questions = markers.map((match, i) => {
        const fragment = passage.slice(match.index + match[0].length, markers[i + 1]?.index);
        const target = fragment.match(/^\s*<u>(.+?)<\/u>/is)?.[1].trim();
        if (!target) incomplete = true;
        return question(+match[1], target || '翻译原文中对应的划线部分');
    });
    if (incomplete) {
        issues.push('第 46–50 题请核对划线范围，在题号后用 <u>原句</u> 标出。');
    }
    return {kind: 'translation', title: '英译汉', passage: passage.replace(/<\/?u>/gi, ''), questions};
}

export function parseFullPaper(lines, lineNumbers, exam, parseReading, issues, imageNumbers) {
    const first = lines.findIndex(s => clozeStart.test(s));
    const second = lines.findIndex(s => readingStart.test(s));
    if (first < 0 && second < 0) return null;
    if (exam === 'postgraduate2') {
        issues.push('暂未支持考研英语二整卷校对，可先保存草稿或单独导入阅读理解。');
        return [];
    }
    const sections = [];
    const markers = [
        first, second,
        lines.findIndex(s => /^Part B$/i.test(s)),
        lines.findIndex(s => /^Part C$/i.test(s)),
        lines.findIndex(s => /^51[.．]\s*Directions/i.test(s)),
        lines.findIndex(s => /^52[.．]\s*Directions/i.test(s)),
        lines.length
    ];
    const parts = markers.slice(0, -1).map((start, i) => {
        if (start < 0) return '';
        const end = markers.slice(i + 1).find(n => n > start);
        return lines.slice(start + 1, end).filter(s => !/^(?:Directions[:：]?|Part [AB]|Section (?:III|Ⅲ|3) Writing)$/i.test(s)).join('\n');
    });
    const [cloze, reading, matching, translation, short, long] = parts;
    if (cloze) sections.push({...parseCloze(cloze, issues), sourceLine: lineNumbers[first]});
    const texts = parseReading(reading.slice(Math.max(0, reading.search(/^Text\s+1\b/im))), issues);
    for (const text of texts) sections.push({...text, sourceLine: lineNumbers[lines.indexOf(text.title, second)]});
    if (matching) sections.push({...parseMatching(matching, issues), sourceLine: lineNumbers[markers[2]]});
    if (translation) sections.push({...parseTranslation(translation, issues), sourceLine: lineNumbers[markers[3]]});
    for (const [number, title, passage] of [[51, '小作文', short], [52, '大作文', long]]) {
        if (!passage) continue;
        if (/\b(?:drawing|picture|cartoon|chart|graph)\b/i.test(passage) && !imageNumbers.includes(number) &&
            !/^图示[：:]\s*\S.+/m.test(passage)) {
            issues.push('第 ' + number + ' 题需要配图，请添加原图或补充「图示：图片内容」。');
        }
        sections.push({kind: 'writing', title, passage, questions: [question(number, title)],
            sourceLine: lineNumbers[markers[number === 51 ? 4 : 5]]});
    }
    if (sections.map(s => s.questions.length).join() !== '20,5,5,5,5,5,5,1,1' || sections[0]?.questions[0]?.number !== 1) {
        issues.push('整卷结构不完整，请核对完形表格、四篇阅读、新题型、翻译和两道写作题。');
    }
    return sections;
}
