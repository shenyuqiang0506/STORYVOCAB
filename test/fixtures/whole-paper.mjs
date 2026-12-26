export function wholePaper() {
    const list = (start, length, format) => Array.from({length}, (_, i) => format(start + i)).join('\n');
    const cells = list(1, 20, n => '<tr><td>' + n + '.</td><td>[A] a</td><td>[B] b</td><td>[C] c</td><td>[D] d</td></tr>');
    return [
        '# 2020年全国硕士研究生招生考试', '英语（一）', '1. Cover note',
        '## Section I Use of English', '## Directions:', 'Choose.',
        list(1, 20, n => 'Word $ \\underline{' + n + '} $'), '<table>' + cells + '</table>',
        '## Section II Reading Comprehension', '## Part A', '## Directions:', 'Choose.',
        list(1, 4, i => '## Text ' + i + '\nA short passage.\n---\n<!-- page 5 -->\n' +
            list(16 + i * 5, 5, n => n + '. Question?\n[A] a [B] b [C] c [D] d')),
        '## Part B', 'For questions 41-45, fill the numbered boxes. Paragraph E has been correctly placed.',
        '排序框：41 → E → 42 → 43 → 44 → 45', ...[...'ABCDEFG'].map(letter => '[' + letter + '] Paragraph.'),
        '## Part C', list(46, 5, n => '(' + n + ') <u>Translate this.</u>'),
        '## Part A', '## 51. Directions:', 'Write a notice.',
        '## Part B', '## 52. Directions:', 'Describe the drawing.\n1) Describe.\n2) Comment.', '图示：A bird.',
        '# 2020 年全国硕士研究生入学统一考试', '', '英语（一）试题答案', '## Section I Use of English',
        '1-20 ABCDABCDABCDABCDABCD', '## Section II Reading Comprehension', '## Part A',
        '21-40 DCBA DCBA DCBA DCBA DCBA', '## Part B', '41-45 AFGBC', '## Part C',
        list(46, 5, n => n + '. 译文' + n + '。')
    ].join('\r\n');
}
