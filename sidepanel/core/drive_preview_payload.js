import { fixtureDocuments, fixturePages } from './drive_preview_fixtures.js';

export const FIXTURE_ORIGIN = 'http://127.0.0.1:18761';
const PREVIEW_TARGET = `${FIXTURE_ORIGIN}/mock/v1/chat/completions`;
export async function readBoundedResponse(response, maxBytes = 24000) {
    if (!response.body) throw new Error('本机模拟接口未返回内容。');
    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let size = 0;
    let output = '';
    try {
        for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            size += value.byteLength;
            if (size > maxBytes) throw new Error('本机模拟接口内容超出上限。');
            output += decoder.decode(value, { stream: true });
        }
        return output + decoder.decode();
    } catch (error) {
        await reader.cancel().catch(() => {});
        throw error;
    } finally {
        reader.releaseLock();
    }
}

function validBody(value) {
    return typeof value === 'string' && value.trim().length > 0 && value.length <= 16000;
}
export function makeMockPayload({ pages, documents, question, consent }) {
    if (consent !== true) throw new Error('请先确认仅发送到本机模拟接口。');
    if (!validBody(question) || question.length > 2000) throw new Error('请填写 1–2000 字的问题。');
    if (!pages.length || !documents.length || pages.length > 3 || documents.length > 2)
        throw new Error('请选择 1–3 个演示网页和 1–2 份模拟文档。');
    const sources = [
        ...pages.map((p) => ({ ...p, kind: '网页' })),
        ...documents.map((p) => ({ ...p, kind: '模拟云端文档' })),
    ];
    if (new Set(sources.map((s) => s.id)).size !== sources.length) throw new Error('来源重复。');
    for (const s of sources) {
        if (
            (s.kind === '网页' ? fixturePages.get(s.id) : fixtureDocuments.get(s.id)) !== s.text ||
            !validBody(s.text)
        )
            throw new Error('只接受本机演示来源。');
    }
    return {
        model: 'deepseek-mock',
        stream: false,
        messages: [
            {
                role: 'user',
                content: JSON.stringify({
                    question: question.trim(),
                    sources: sources.map(({ id, kind, text }) => ({ id, kind, text })),
                }),
            },
        ],
    };
}
export async function sendMockTurn(input, fetcher = globalThis.fetch) {
    const response = await fetcher(PREVIEW_TARGET, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(makeMockPayload(input)),
        credentials: 'omit',
        cache: 'no-store',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
        signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw new Error('本机模拟服务未接受请求。');
    const result = JSON.parse(await readBoundedResponse(response));
    const body = result?.choices?.[0]?.message?.content;
    if (typeof body !== 'string' || body.length > 4000) throw new Error('模拟答复格式无效。');
    return body;
}
