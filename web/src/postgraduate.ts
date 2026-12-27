export const postgraduateTypes = {
    whole:'整卷（48 题）',
    cloze:'完形填空',reading:'阅读理解',gap:'段落填空',order:'段落排序',heading:'小标题匹配',correspondence:'多项对应'
};
export const postgraduateExams = {
    postgraduate1:['cloze','reading','gap','order','heading'],
    postgraduate2:['whole','cloze','reading','heading','correspondence']
} as const;
