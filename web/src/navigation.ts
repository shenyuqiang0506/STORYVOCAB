export const sections = [
    {path: '/', title: '今日学习', icon: 'home'},
    {path: '/reading', title: '外刊阅读', icon: 'book'},
    {path: '/vocabulary', title: '我的词库', icon: 'layers'},
    {path: '/exams', title: '考试训练', icon: 'practice'},
    {path: '/writing', title: '写作翻译', icon: 'pen'},
    {path: '/report', title: '学习报告', icon: 'chart'},
] as const;

export function sectionFor(path: string) {
    return sections.find(item => item.path === path);
}
