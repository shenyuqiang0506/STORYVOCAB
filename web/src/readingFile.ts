export type Chapter = {title: string; english: string};

export async function readingFile(file: File): Promise<Chapter[]> {
    const title = file.name.replace(/\.[^.]*$/, '');
    if (!/\.epub$/i.test(file.name)) {
        if (!/\.(md|txt|markdown)$/i.test(file.name) || file.size > 150000) throw Error('请选择 150 KB 以内的 TXT 或 Markdown 文件。');
        const raw = (await file.text()).trim();
        if (!raw) throw Error('文件没有正文。');
        if (/\.txt$/i.test(file.name)) return [{title, english: raw}];
        const heading = raw.match(/^#\s+(.+)/);
        const english = raw.slice(heading?.[0].length ?? 0).replace(/^#+\s+/gm, '')
            .replace(/!\[[^\]]*\]\([^)]+\)/g, '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/\*\*/g, '');
        return [{title: heading?.[1] ?? title, english: english.trim()}];
    }
    if (file.size > 20_000_000) throw Error('请选择 20 MB 以内的 EPUB 文件。');
    // Extract only chapter text. No document nodes or resources are inserted into the page.
    const {Unzip, UnzipInflate} = await import('fflate');
    const chapters: Chapter[] = [];
    const bytes = new Uint8Array(await file.arrayBuffer());
    let size = 0, count = 0;
    const zip = new Unzip(entry => {
        if (!/\.x?html?$/i.test(entry.name)) return;
        if (++count > 500) throw Error('章节过多，请分篇导入。');
        const decoder = new TextDecoder();
        let source = '';
        entry.ondata = (error, chunk, done) => {
            if (error) throw Error('无法解压章节。');
            size += chunk.length;
            if (size > 8_000_000 || source.length > 1_000_000) throw Error('章节过大，请分篇导入。');
            source += decoder.decode(chunk, {stream: !done});
            if (!done || /<!ENTITY|<!DOCTYPE[^>]*\[/i.test(source)) return;
            const doc = new DOMParser().parseFromString(source, 'application/xml');
            if (doc.querySelector('parsererror')) return;
            doc.querySelectorAll('script,style,nav,svg,iframe,object').forEach(node => node.remove());
            const text = (node: Element) => node.textContent?.replace(/\s+/g, ' ').trim() ?? '';
            const english = Array.from(doc.querySelectorAll('body p'), text).filter(Boolean).join('\n\n');
            const h = doc.querySelector('h1,h2') ?? doc.querySelector('title');
            if (english) chapters.push({title: (h && text(h)) || entry.name, english});
        };
        entry.start();
    });
    zip.register(UnzipInflate);
    for (let i = 0; i < bytes.length; i += 1024) zip.push(bytes.subarray(i, i + 1024), i + 1024 >= bytes.length);
    if (!chapters.length) throw Error('未找到可读取的 EPUB 正文，请导入文本。');
    return chapters;
}
