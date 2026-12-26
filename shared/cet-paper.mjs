const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const heading = /^(?:Section\s*([ABC])(?:\s*[:：·–—-]?\s*(?:选词填空|长篇阅读(?:匹配)?|段落匹配|仔细阅读|Banked Cloze|Matching))?|(?:15\s*选\s*10\s*)?(选词填空|长篇阅读(?:匹配)?|段落匹配))[:：]?$/i;
const label = /^(?:\[([A-Z])\]|\(([A-Z])\)|([A-Z])[)）.．、])\s*(.*)$/;

// Keep a short, still-blank prompt for the mistake book, even for single-question drills.
export function bankQuestion(passage,number) {
    const token = '【'+number+'】';
    const index = passage.indexOf(token);
    const before = passage.slice(0,index).trim().split(/\s+/).slice(-6).join(' ');
    const after = passage.slice(index+token.length).trim().split(/\s+/,6).join(' ');
    return {number,stem:[before,token,after].join(' ').trim(),options:{}};
}

function bank(lines,issues) {
    const choices = {};
    const text = [];
    let inBank = false;
    for (const line of lines) {
        if (/^(?:Word Bank|备选词|词库)[:：]?$/i.test(line)) {
            inBank = true;
            continue;
        }
        if (!inBank && !label.test(line)) {
            text.push(line);
            continue;
        }
        inBank = true;
        for (const cell of line.split(/\s+(?=\[[A-Z]\]|\([A-Z]\)|[A-Z][)）.．、])/)) {
            const match = label.exec(cell);
            if (!match || !/^[a-zA-Z]+(?:[-'’][a-zA-Z]+)*$/.test(match[4])) {
                issues.push('选词填空的词库请按 [A] word 格式逐项列出。');
                continue;
            }
            const key = match[1] || match[2] || match[3];
            if (choices[key]) issues.push('词库选项 '+key+' 重复。');
            choices[key] = match[4];
        }
    }
    if (Object.keys(choices).sort().join('')!=='ABCDEFGHIJKLMNO' ||
        new Set(Object.values(choices).map(word=>word.toLowerCase().replaceAll('’',"'"))).size!==15) {
        issues.push('选词填空需要 A–O 共 15 个不同的备选词。');
    }
    const passage = text.join('\n').replace(/_{2,}\s*(\d{1,3})\s*_{2,}|\[(\d{1,3})\]/g,
        (_,a,b)=>'【'+(a||b)+'】');
    const blanks = [...passage.matchAll(/【(\d{1,3})】/g)];
    const questions = blanks.slice(0,10).map(([,n])=>bankQuestion(passage,Number(n)));
    if (/【0\d+】/.test(passage)) issues.push('选词填空的题号请去掉开头的 0。');
    if (blanks.length!==10) issues.push('选词填空需在原文中按顺序标记 10 空，如【26】。');
    return {kind:'bank',title:'选词填空 · 15 选 10',passage,choices,questions};
}

function longMatch(lines,issues) {
    const choices = {};
    const text = [];
    const questions = [];
    for (const line of lines) {
        const stem = /^(\d{1,3})[.．、)）:：](?!\d)\s*(.+)$/.exec(line);
        const mark = label.exec(line);
        if (/^\[[a-z]\]/.test(line)) issues.push('长篇阅读的段落标记请使用大写字母。');
        if (stem) {
            questions.push({number:Number(stem[1]),stem:stem[2],options:{}});
        } else if (mark) {
            const key = mark[1] || mark[2] || mark[3];
            if (questions.length || key!==alphabet[Object.keys(choices).length] || !mark[4]) {
                issues.push('长篇阅读请在题目前从 [A] 起连续标记非空段落。');
            }
            choices[key] = key;
            text.push('['+key+'] '+mark[4]);
        } else if (questions.length) {
            questions.at(-1).stem += ' '+line;
        } else if (!/^(?:Statements|题目)[:：]?$/i.test(line)) text.push(line);
    }
    if (Object.keys(choices).length<2 || questions.length!==10) {
        issues.push('长篇阅读匹配需有带字母标记的段落和 10 条带题号的陈述。');
    }
    return {kind:'longMatch',title:'长篇阅读匹配',passage:text.join('\n'),choices,questions};
}

export function parseCetPaper(lines,lineNumbers,parseReading,issues) {
    const marks = [];
    lines.forEach((line,index)=>{
        const match = heading.exec(line);
        if (match) marks.push({index,type:match[1]?.toUpperCase() ?? (match[2]==='选词填空'?'A':'B')});
    });
    // A plain Section A/B header is also common in older multiple-choice imports.
    const cet = marks.some(({index,type},i)=>{
        if (type==='C') return false;
        if (!/^Section\s*[AB][:：]?$/i.test(lines[index])) return true;
        const block = lines.slice(index+1,marks[i+1]?.index);
        if (type==='A') return block.some(s=>/【\d+】|_{2,}\s*\d+|\[\d+\]|^Word Bank/i.test(s));
        const firstQuestion = block.findIndex(s=>/^\d+[.．、)）:：]/.test(s));
        return block.slice(0,firstQuestion<0 ? block.length : firstQuestion).some(s=>label.test(s));
    });
    if (!cet) return null;
    return marks.flatMap(({index,type},i)=>{
        const block = lines.slice(index+1,marks[i+1]?.index);
        if (type==='C') return parseReading(block.join('\n'),issues);
        const section = type==='A' ? bank(block,issues) : longMatch(block,issues);
        return {...section,sourceLine:lineNumbers[index]};
    });
}
