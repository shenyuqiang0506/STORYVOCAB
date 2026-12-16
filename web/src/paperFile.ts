/// <reference types="vite/client" />
import {getDocument, GlobalWorkerOptions} from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?worker&url';

GlobalWorkerOptions.workerSrc = workerUrl;

export async function extractPaper(file: File, progress: (text: string) => void) {
    const task = getDocument({data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false});
    try {
        const doc = await task.promise;
        if (doc.numPages > 60) throw new Error('一次最多读取 60 页，请拆分试卷。');
        const pages: string[] = [];
        const empty: number[] = [];
        let size = 0;
        for (let i = 1; i <= doc.numPages; i++) {
            progress(`正在读取第 ${i} / ${doc.numPages} 页…`);
            const page = await doc.getPage(i);
            const content = await page.getTextContent();
            let text = '';
            for (const item of content.items) {
                if (!('str' in item)) continue;
                text += item.str;
                if (item.hasEOL) text += '\n';
            }
            page.cleanup();
            if (!text.trim()) empty.push(i);
            size += text.length;
            if (size > 60000) throw new Error('试卷过长，请分篇导入。');
            pages.push(text.trim());
        }
        if (empty.length === pages.length) throw new Error('没有读到文字。扫描件请先识别为文字，再粘贴导入。');
        return {
            text: pages.join('\n\n'),
            warning: empty.length ? `第 ${empty.join('、')} 页没有读到文字，请核对原卷。` : ''
        };
    } catch (err) {
        if (err instanceof Error && err.name === 'Error') throw err;
        throw new Error('无法读取 PDF，请检查文件是否损坏或加密，也可以直接粘贴文字。');
    } finally {
        await task.destroy();
    }
}
