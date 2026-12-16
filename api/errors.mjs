export class HttpError extends Error {
    constructor(status, code, message, details) {
        super(message);
        this.status = status;
        this.code = code;
        this.details = details;
    }
}

export const badInput = (message, details) => new HttpError(400, 'invalid_input', message, details);

const nonFaultCodes = new Set([
    'ai_paused',
    'model_not_configured',
    'deep_thinking_unavailable',
    'admin_disabled',
    'study_date_changed',
    'model_invalid_story',
    'model_invalid_translation',
    'model_unavailable',
    'model_timeout',
    'maimemo_unreachable',
    'maimemo_invalid_response',
    'maimemo_error',
    'oidc_identity',
]);

export function isServerFault(error) {
    if (!(error instanceof HttpError)) return true;
    return error.status >= 500 && !nonFaultCodes.has(error.code);
}

export function text(value, max, label, optional = false) {
    if (optional && value === undefined) return '';
    if (typeof value !== 'string' || value.length > max || (!optional && !value.trim())) {
        throw badInput(`${label}格式无效或超过 ${max} 个字符。`);
    }
    return value.trim();
}
