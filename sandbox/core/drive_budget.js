const encoder = new TextEncoder();
const byteLength = (value) => encoder.encode(value).length;
const deepseekLargeModels = new Set([
    'deepseek-flash',
    'deepseek-v4-pro',
    'deepseek-v4-flash',
    'deepseek-v4-flash-vision-exp',
]);

// Use up to one token per UTF-8 byte as a conservative text estimate.
// Reserve room for a response and the provider's message framing.
export function driveInputAllowance(provider, model, settings) {
    const base = settings?.dedicatedApiProviders?.deepseek?.baseUrl || 'https://api.deepseek.com';
    if (
        provider === 'deepseek' &&
        /^https:\/\/api\.deepseek\.com(?:\/v1)?\/?$/i.test(base) &&
        deepseekLargeModels.has(model)
    ) {
        return { bytes: 1000000 - 32768, known: true };
    }
    return { bytes: 32768 - 4096, known: false };
}

function prefixWithinBytes(text, limit) {
    let bytes = 0;
    let end = 0;
    for (const character of text) {
        const code = character.codePointAt(0);
        bytes += code <= 0x7f ? 1 : code <= 0x7ff ? 2 : code <= 0xffff ? 3 : 4;
        if (bytes > limit) break;
        end += character.length;
    }
    return text.slice(0, end);
}

export function planDriveFiles(files, { allowance, prompt, history = [], pageContext = false }) {
    const reservedForPages = pageContext ? Math.floor(allowance.bytes / 2) : 0;
    const usedByHistory = history.reduce(
        (total, message) => total + byteLength(JSON.stringify(message)),
        0
    );
    const namedFiles = files.map((file) => ({ file, bytes: byteLength(file.driveText) }));
    let remaining = Math.max(
        0,
        allowance.bytes -
            byteLength(prompt) -
            usedByHistory -
            reservedForPages -
            namedFiles.reduce((total, { file }) => total + byteLength(file.name) + 32, 0)
    );
    const planned = new Map();
    // Smaller files can fit in full and release unused space to the remaining files.
    namedFiles
        .sort((a, b) => a.bytes - b.bytes)
        .forEach(({ file, bytes }, index) => {
            const share = Math.floor(remaining / (namedFiles.length - index));
            const excerpt =
                bytes <= share ? file.driveText : prefixWithinBytes(file.driveText, share);
            const sendableExcerpt = excerpt.trim() ? excerpt : '';
            remaining -= byteLength(sendableExcerpt);
            planned.set(file, { ...file, excerpt: sendableExcerpt });
        });
    return files.map((file) => planned.get(file));
}
