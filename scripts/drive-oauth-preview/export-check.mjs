const ID = /^[\w-]{10,200}$/;
const BASE = 'https://www.googleapis.com/drive/v3/files/';
export const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const MAX_BYTES = 1024 * 1024;

export function exportSelectedSizes(selection, token, fetcher = globalThis.fetch) {
    return exportDocuments(selection, token, fetcher, false);
}

export function exportSelectedExcerpts(selection, token, fetcher = globalThis.fetch, limit = 4000) {
    return exportDocuments(selection, token, fetcher, true, limit);
}

async function exportDocuments(selection, token, fetcher, preview, limit) {
    if (
        !Array.isArray(selection) ||
        selection.length < 1 ||
        selection.length > 5 ||
        new Set(selection).size !== selection.length ||
        selection.some((id) => typeof id !== 'string' || !ID.test(id))
    )
        throw new Error('请选择 1–5 份有效且不同的 Google Docs。');
    if (typeof token !== 'string' || token.length < 10 || /\s/.test(token))
        throw new Error('本次 Google 授权已失效，请重新授权。');
    const results = [];
    for (const id of selection) {
        try {
            const response = await fetcher(
                BASE + encodeURIComponent(id) + '/export?mimeType=text%2Fplain',
                {
                    method: 'GET',
                    headers: { Authorization: 'Bearer ' + token },
                    cache: 'no-store',
                    credentials: 'omit',
                    redirect: 'error',
                    referrerPolicy: 'no-referrer',
                    signal: AbortSignal.timeout(15000),
                }
            );
            if (
                !response.ok ||
                !response.body ||
                !(response.headers.get('content-type') || '').startsWith('text/plain')
            ) {
                await response.body?.cancel();
                results.push({ ok: false });
                continue;
            }
            results.push(await readTextExcerpt(response, preview, limit));
        } catch {
            results.push({ ok: false });
        }
    }
    return results;
}

export async function readTextExcerpt(response, preview = true, limit = 4000) {
    if (!response.ok || !response.body) {
        await response.body?.cancel();
        return { ok: false };
    }
    const reader = response.body.getReader();
    let size = 0;
    const decoder = preview ? new TextDecoder('utf-8', { fatal: true }) : null;
    let text = '';
    try {
        for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            size += value.byteLength;
            if (size > MAX_BYTES) throw Error();
            if (decoder) text += decoder.decode(value, { stream: true });
        }
        if (!decoder) return { ok: true, size };
        text += decoder.decode();
        if (text.includes('\0')) throw Error();
        const chars = Array.from(text);
        return {
            ok: true,
            size,
            length: chars.length,
            text: limit >= chars.length ? text : chars.slice(0, limit).join(''),
        };
    } catch {
        await reader.cancel().catch(() => {});
        return { ok: false };
    } finally {
        reader.releaseLock();
    }
}
