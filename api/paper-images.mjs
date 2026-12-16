import {paperImageLimits} from '../shared/exam-paper.mjs';
import {badInput, text} from './errors.mjs';

// Check the container and dimensions without decompressing untrusted pixels on the server.
function dimensions(bytes, png) {
    if (png) {
        if (bytes.length < 57 || bytes.subarray(0, 16).toString('hex') !== '89504e470d0a1a0a0000000d49484452' ||
            bytes.subarray(-12).toString('hex') !== '0000000049454e44ae426082' || !bytes.includes('IDAT')) return;
        return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
    }
    if (bytes.length < 20 || bytes.readUInt16BE(0) !== 0xffd8 || bytes.readUInt16BE(bytes.length - 2) !== 0xffd9) return;
    // Baseline, extended and progressive JPEG frame headers follow optional metadata segments.
    let size;
    for (let p = 2; p + 4 <= bytes.length && bytes[p] === 0xff;) {
        if (bytes[p + 1] === 0xff) { p++; continue; }
        const marker = bytes[p + 1];
        const length = bytes.readUInt16BE(p + 2);
        if (length < 2 || p + length + 2 > bytes.length) return;
        if (marker >= 0xc0 && marker <= 0xc2 && length >= 11) {
            size = [bytes.readUInt16BE(p + 7), bytes.readUInt16BE(p + 5)];
        }
        if (marker === 0xda) return size;
        p += length + 2;
    }
}

export function paperImages(images, questions) {
    if (!Array.isArray(images) || images.length > questions.size) throw badInput('请检查原图数量及题号。');
    let total = 0;
    const used = new Set();
    return images.map(image => {
        const {number, data} = image ?? {};
        if (!questions.has(number) || used.has(number)) throw badInput('原图题号不存在或重复。');
        used.add(number);
        const filename = text(image.filename, 240, '图片文件名');
        const header = typeof data === 'string' && /^data:image\/(png|jpeg);base64,/.exec(data);
        if (!header || !/\.(png|jpe?g)$/i.test(filename) || /[\\/\x00-\x1f]/.test(filename)) {
            throw badInput('原图仅支持 PNG 或 JPG 文件。');
        }
        const encoded = data.slice(header[0].length);
        const bytes = Buffer.from(encoded, 'base64');
        total += bytes.length;
        if (bytes.length > paperImageLimits.perFile || total > paperImageLimits.total) {
            throw badInput('单张原图最多 4 MB，每卷合计最多 6 MB。');
        }
        const [width, height] = dimensions(bytes, header[1] === 'png') ?? [];
        if (!width || !height || width * height > paperImageLimits.pixels || bytes.toString('base64') !== encoded ||
            (header[1] === 'png') !== /\.png$/i.test(filename)) {
            throw badInput('请检查图片格式和尺寸，单张最多 2400 万像素。');
        }
        return {number, filename, data};
    });
}
