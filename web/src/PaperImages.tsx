import {useRef, useState} from 'react';
import {paperImageLimits, type PaperImage, type ParsedPaper} from '../../shared/exam-paper.mjs';

function byteLength(data: string) {
    return (data.length - data.indexOf(',') - 1) * 3 / 4 - (data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0);
}

export async function readOriginal(file: File, number: number, images: PaperImage[]): Promise<PaperImage[]> {
    const rest = images.filter(image => image.number !== number);
    if (!/\.(png|jpe?g)$/i.test(file.name) || !['image/png', 'image/jpeg'].includes(file.type)) {
        throw new Error('请选择 PNG 或 JPG 原图。');
    }
    if (file.size > paperImageLimits.perFile || rest.reduce((sum, image) => sum + byteLength(image.data), file.size) > paperImageLimits.total) {
        throw new Error('单张原图最多 4 MB，每卷合计最多 6 MB。');
    }
    const data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error('读取原图失败，请重新选择。'));
        reader.readAsDataURL(file);
    });
    const img = new Image();
    img.src = data;
    try {
        await img.decode();
    } catch {
        throw new Error('图片无法打开，请检查文件是否损坏。');
    }
    if (img.naturalWidth * img.naturalHeight > paperImageLimits.pixels) throw new Error('单张原图最多 2400 万像素。');
    return [...rest, {number, filename: file.name, data}].sort((a, b) => a.number - b.number);
}

export function PaperImages({paper, images, editable, add, remove}: {
    paper: ParsedPaper; images: PaperImage[]; editable: boolean;
    add: (file: File, number: number) => void; remove: (number: number) => void;
}) {
    const input = useRef<HTMLInputElement>(null);
    const [selected, setSelected] = useState(0);
    const questions = new Map(paper.sections.flatMap(s => s.questions.map(q =>
        [q.number, q.label ?? '第 '+q.number+' 题 · '+s.title] as const)));
    const essay = paper.sections.find(s=>s.kind==='writing' && (s.title==='大作文' || s.questions[0]?.label));
    const number = questions.has(selected) ? selected : essay?.questions[0]?.number ?? questions.keys().next().value;
    if (!images.length && (!editable || !number)) return null;
    return <section className="paper-images" aria-label="原图附件">
        <div className="paper-line">
            <strong>原图附件</strong>
            {editable && !!number && <>
                <select aria-label="原图题号" value={number} onChange={e => setSelected(Number(e.target.value))}>
                    {Array.from(questions, ([n, title]) => <option key={n} value={n}>{title}</option>)}
                </select>
                <input ref={input} hidden type="file" id="paper-image-file" accept="image/png,image/jpeg" onChange={e => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (file) add(file, number);
                }}/>
                <button type="button" onClick={() => input.current?.click()}>
                    {images.some(image => image.number === number) ? '替换原图' : '添加原图'}
                </button>
            </>}
        </div>
        {editable && <p className="paper-help">PNG 或 JPG，每题一张，单张最多 4 MB，每卷最多 6 MB。</p>}
        {images.map(image => <div key={image.number} className="paper-original">
            <img src={image.data} alt={(questions.get(image.number) ?? '第 '+image.number+' 题')+'缩略图'}/>
            <div>
                <strong>{questions.get(image.number) ?? '第 '+image.number+' 题 · 未找到题号'}</strong>
                <a href={image.data} download={image.filename}>{image.filename}</a>
            </div>
            {editable && <button type="button" onClick={() => remove(image.number)}>移除</button>}
        </div>)}
    </section>;
}

export function OriginalFigure({image}: {image: PaperImage}) {
    const viewer = useRef<HTMLDialogElement>(null);
    const alt = '第 ' + image.number + ' 题原图';
    return <figure className="paper-figure">
        <button type="button" aria-label={'放大' + alt} onClick={() => viewer.current?.showModal()}>
            <img src={image.data} alt={alt}/>
        </button>
        <figcaption><span>点击放大</span><a href={image.data} download={image.filename}>下载原图</a></figcaption>
        <dialog className="paper-viewer" ref={viewer} aria-label={alt} onCancel={e => e.stopPropagation()}>
            <div className="paper-line">
                <strong>{alt}</strong>
                <a href={image.data} download={image.filename}>下载原图</a>
                <button type="button" onClick={() => viewer.current?.close()}>关闭原图</button>
            </div>
            <img src={image.data} alt={alt}/>
        </dialog>
    </figure>;
}
