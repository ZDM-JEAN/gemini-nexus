import { createServer } from 'node:http';

import {
    fixtureDocuments as docs,
    fixturePages as pages,
} from '../sidepanel/core/drive_preview_fixtures.js';

const MAX = 200000;
let last = null;
let lastWorkbook = null;
let liveStatus='waiting';
let liveSent=false;
const liveKey=process.env.NEXUS_DEEPSEEK_ONESHOT_KEY || '';
delete process.env.NEXUS_DEEPSEEK_ONESHOT_KEY;
const liveIds=['/pages/a','/pages/b','TEST-DOC-A','TEST-DOC-B'];
async function askLive(sources) {
    liveSent=true;
    liveStatus='requesting';
    const messages=[
        {role:'system',content:'Read only the supplied synthetic sources. Return exactly four plain lines, each source id, then =, then its leading MOCK_ marker. No labels, markdown, other text, or extra sources.'},
        {role:'user',content:JSON.stringify(sources.map(({id,text})=>({id,text})))},
    ];
    try {
        const result=await fetch('https://api.deepseek.com/chat/completions',{
            method:'POST',
            redirect:'error',
            headers:{'content-type':'application/json',authorization:'Bearer '+liveKey},
            body:JSON.stringify({model:'deepseek-flash',messages,stream:false,thinking:{type:'disabled'},max_tokens:200}),
            signal:AbortSignal.timeout(22000),
        });
        if(!result.ok){liveStatus='HTTP '+result.status;return null;}
        const data=await result.json();
        const content=data?.choices?.[0]?.message?.content;
        if(typeof content!=='string' || !content.trim() || content.length>2500){
            liveStatus='invalid response';
            return null;
        }
        liveStatus='response received';
        return content.trim();
    } catch(e) {
        liveStatus=e?.name==='TimeoutError'?'request timeout':'network or invalid response';
        return null;
    }
}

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
    if (req.method === 'GET' && path === '/mock/picker/')
        return answer(res, 200, 'text/html; charset=utf-8', [
            '<!doctype html><meta charset="utf-8"><title>模拟 Google Picker | 无需登录</title>',
            '<h1>模拟选件：不会登录 Google</h1><form>',
            '<label><input type="checkbox" value="A"> 模拟 Google Docs A</label><br>',
            '<label><input type="checkbox" value="B"> 模拟 Google Docs B</label><br>',
            '<button>确定模拟选择</button><p role="status"></p></form>',
            '<script type="module" src="/mock/picker.js"></script>',
        ].join(''));
    if (req.method === 'GET' && path === '/mock/picker.js')
        return answer(res, 200, 'text/javascript; charset=utf-8', [
            "const form = document.querySelector('form');",
            "form.addEventListener('submit', (event) => {",
            'event.preventDefault();',
            "const code = Array.from(form.querySelectorAll('input:checked'), e => e.value).join('');",
            "if (!/^(?:A|B|AB)$/.test(code)) return;",
            "form.dataset.nexusPickerReady = code;",
            "form.querySelector('[role=status]').textContent = '已确定。请回到 Gemini Nexus 导入。';",
            '});',
        ].join('\n'));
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
    if (liveKey && req.method === 'GET' && path === '/mock/live-status')
        return answer(res, 200, 'application/json', JSON.stringify({ status: liveStatus }));
    if (process.env.NEXUS_MOCK_INSPECT === '1' && req.method === 'GET' && path === '/mock/last')
        return answer(res, 200, 'application/json', JSON.stringify(last));
    if (process.env.NEXUS_MOCK_INSPECT === '1') {
        if (req.method === 'GET' && path === '/mock/workbook-last')
            return answer(res, 200, 'application/json', JSON.stringify(lastWorkbook));
        if (req.method === 'POST' && path === '/workbook/v1/chat/completions') {
            try {
                if (req.headers.authorization !== 'Bearer disposable-nexus-fixture')
                    return answer(res, 403, 'text/plain', '');
                let raw = '';
                for await (const chunk of req) {
                    raw += chunk.toString('utf8');
                    if (raw.length > MAX) return answer(res, 413, 'text/plain', '');
                }
                const { model, messages, stream } = JSON.parse(raw);
                if (model !== 'deepseek-chat' || stream !== true || !Array.isArray(messages))
                    return answer(res, 400, 'text/plain', '');
                const current = messages.filter((message) => message.role === 'user').at(-1);
                if (!String(current?.content).startsWith('Fixture-only Excel question '))
                    return answer(res, 400, 'text/plain', '');
                lastWorkbook = { messages, model };
                return answer(
                    res,
                    200,
                    'text/event-stream',
                    'data: {"choices":[{"delta":{"content":"XLSX MOCK RECEIVED"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n'
                );
            } catch {
                return answer(res, 400, 'text/plain', '');
            }
        }
    }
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
        if (liveKey && !liveSent && JSON.stringify(last.ids) === JSON.stringify(liveIds)) {
            const content=await askLive(sources);
            if(content===null) return answer(res, 502, 'text/plain', '');
            return answer(res, 200, 'application/json', JSON.stringify({
                choices:[{message:{role:'assistant',content:'DeepSeek API 收到 4 个来源：\n'+content}}]
            }));
        }
        return answer(
            res,
            200,
            'application/json',
            JSON.stringify({
                choices: [
                    {
                        message: {
                            role: 'assistant',
                            content: `本机模拟收到 ${last.count} 个来源：${sources.map(({ id, text }) => id + '=' + text.match(/^MOCK_[A-Z0-9_]+/)[0]).join('、')}。未连接真实 AI。`,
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
