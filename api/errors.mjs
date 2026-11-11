export class HttpError extends Error {
    constructor(status, code, message, details) {
        super(message);
        this.status = status;
        this.code = code;
        this.details = details;
    }
}

export const badInput = (message, details) => new HttpError(400, 'invalid_input', message, details);

export function text(value, max, label, optional = false) {
    if (optional && value === undefined) return '';
    if (typeof value !== 'string' || value.length > max || (!optional && !value.trim())) {
        throw badInput(`${label}格式无效或超过 ${max} 个字符。`);
    }
    return value.trim();
}
