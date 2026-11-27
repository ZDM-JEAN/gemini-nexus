import { createServer } from 'node:http';

import {
    fixtureDocuments as docs,
    fixturePages as pages,
} from '../sidepanel/core/drive_preview_fixtures.js';

const MAX = 200000;
let last = null;

function answer(res, status, type, body) {
    res.writeHead(status, {
        'content-type': type,
        'x-content-type-options': 'nosniff',
        'cache-control': 'no-store',
    });
    res.end(body);
}
const server = createServer(async (req, res) => {
    if (req.headers.host !== '127.0.0.1:18761') return answer(res, 400, 'text/plain', '');
    const path = new URL(req.url, 'http://127.0.0.1:18761').pathname;
    if (req.method === 'GET' && pages.has(path))
        return answer(
            res,
            200,
            'text/html; charset=utf-8',
            `<!doctype html><meta charset="utf-8"><title>Test webpage ${path.at(-1)}</title><main>${pages.get(path)}</main>`
        );
    if (req.method === 'GET' && path.startsWith('/mock/docs/')) {
        const id = path.split('/').at(-1);
        return docs.has(id)
            ? answer(res, 200, 'text/plain; charset=utf-8', docs.get(id))
            : answer(res, 404, 'text/plain', '');
    }
    if (process.env.NEXUS_MOCK_INSPECT === '1' && req.method === 'GET' && path === '/mock/last')
        return answer(res, 200, 'application/json', JSON.stringify(last));
    if (req.method !== 'POST' || path !== '/mock/v1/chat/completions')
        return answer(res, 404, 'text/plain', '');
    if (String(req.headers['content-type']).split(';')[0] !== 'application/json')
        return answer(res, 415, 'text/plain', '');
    if (!/^chrome-extension:\/\/[a-p]{32}$/.test(req.headers.origin || ''))
        return answer(res, 403, 'text/plain', '');
    let bytes = 0;
    const chunks = [];
    try {
        for await (const chunk of req) {
            bytes += chunk.length;
            if (bytes > MAX) return answer(res, 413, 'text/plain', '');
            chunks.push(chunk);
        }
        const payload = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        const sources = JSON.parse(payload.messages[0].content).sources;
        if (
            payload.model !== 'deepseek-mock' ||
            payload.stream !== false ||
            payload.messages.length !== 1 ||
            payload.messages[0].role !== 'user' ||
            !Array.isArray(sources) ||
            !sources.some(({ id }) => docs.has(id)) ||
            !sources.some(({ id }) => pages.has(id)) ||
            new Set(sources.map(({ id }) => id)).size !== sources.length ||
            sources.some(
                ({ id, text }) =>
                    text !== (pages.get(id) ?? docs.get(id)) || typeof text !== 'string'
            )
        )
            return answer(res, 400, 'text/plain', '');
        // A test-only receipt exposes source ids, never contents/questions/credentials.
        last = {
            ids: sources.map(({ id }) => id),
            count: sources.length,
            messageCount: payload.messages.length,
        };
        return answer(
            res,
            200,
            'application/json',
            JSON.stringify({
                choices: [
                    {
                        message: {
                            role: 'assistant',
                            content: `本机模拟收到 ${last.count} 个来源：${last.ids.join('、')}。未连接真实 AI。`,
                        },
                    },
                ],
            })
        );
    } catch {
        return answer(res, 400, 'text/plain', '');
    }
});
server.listen(18761, '127.0.0.1', () =>
    console.log('Local synthetic preview: http://127.0.0.1:18761/pages/a')
);
