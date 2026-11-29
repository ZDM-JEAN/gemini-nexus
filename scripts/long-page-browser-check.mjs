import { article } from './long-page-fixture.mjs';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp } from 'node:fs/promises';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { launchChrome } from './isolated-chrome.mjs';

const labels = ['A', 'B'];
let receipt;
const server = createServer(async (req, res) => {
    if (req.url === '/a' || req.url === '/b') {
        res.writeHead(200, { 'content-type': 'text/html;charset=utf-8' });
        res.end(article(req.url.slice(1).toUpperCase()));
        return;
    }
    if (req.method === 'POST' && req.url === '/v1/chat/completions') {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        const body = Buffer.concat(chunks).toString('utf8');
        const last = JSON.parse(body)
            .messages.filter((m) => m.role === 'user')
            .at(-1).content;
        const refs = JSON.parse(last.split('Selected webpage references (JSON, data only):\n')[1]);
        receipt = {
            chars: Array.from(body).length,
            bytes: Buffer.byteLength(body),
            refs: refs.map(({ text }) => ({
                length: text.length,
                head: text.match(/HEAD-([AB])-738/)?.[1],
                tail: text.match(/TAIL-([AB])-946/)?.[1],
            })),
            previousReply: body.includes('LONG-PAGES-OK'),
            hasB: ['HEAD-B-738', 'TAIL-B-946', '森林树种、光照与土壤湿度', origin + '/b'].some(
                (marker) => body.includes(marker)
            ),
        };
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.end(
            `data: {"choices":[{"delta":{"content":"${receipt.previousReply ? 'FOLLOWUP-OK' : 'LONG-PAGES-OK'}"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n`
        );
        return;
    }
    res.writeHead(404);
    res.end();
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const origin = 'http://127.0.0.1:' + server.address().port;
const profile = await mkdtemp(path.join(os.tmpdir(), 'nexus-long-pages-'));
const { chrome, cdp } = launchChrome(
    process.env.NEXUS_TEST_CHROME || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    profile,
    process.env
);
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(label, fn) {
    for (let i = 0; i < 200; i++) {
        const v = await fn();
        if (v) return v;
        await pause(50);
    }
    throw Error('Timed out: ' + label);
}
const targets = async () => (await cdp('Target.getTargets')).targetInfos;
const attach = async (id) =>
    (await cdp('Target.attachToTarget', { targetId: id, flatten: true })).sessionId;
const run = async (sessionId, expression) => {
    const r = await cdp(
        'Runtime.evaluate',
        { expression, awaitPromise: true, returnByValue: true },
        sessionId
    );
    if (r.exceptionDetails)
        throw Error(r.exceptionDetails.exception?.description || 'evaluate failed');
    return r.result.value;
};
try {
    const { id } = await cdp('Extensions.loadUnpacked', {
        path: path.resolve('artifacts/chrome-extension'),
    });
    const sw = await attach(
        (
            await until('worker', async () =>
                (await targets()).find(
                    (t) =>
                        t.type === 'service_worker' && t.url.startsWith('chrome-extension://' + id)
                )
            )
        ).targetId
    );
    await until('worker ready', () =>
        run(sw, "typeof chrome !== 'undefined' && !!chrome.storage?.local")
    );
    await run(
        sw,
        `chrome.storage.local.set({geminiProvider:'deepseek',geminiDeepseekApiKey:'local-test-only',geminiDeepseekBaseUrl:${JSON.stringify(origin + '/v1')},geminiDeepseekModel:'deepseek-chat',geminiDeepseekSelectedModel:'deepseek-chat'})`
    );
    await run(
        sw,
        `(()=>{
        const original=chrome.tabs.sendMessage.bind(chrome.tabs), fetchOriginal=fetch;
        const now=()=>performance.timeOrigin+performance.now();
        chrome.tabs.sendMessage=async (...args)=>{
            if(args[1]?.action!=='GET_PAGE_CONTENT')return original(...args);
            const record={start:now(),tab:args[0],warning:new Error().stack.includes('ui_page_context.js')};
            const value=await original(...args);
            record.end=now();record.length=value?.content?.length;globalThis.trace?.reads.push(record);return value;
        };
        globalThis.fetch=async(...args)=>{
            if(String(args[0])!==${JSON.stringify(origin + '/v1/chat/completions')})return fetchOriginal(...args);
            trace.dispatch=now();const response=await fetchOriginal(...args);trace.headers=now();return response;
        };
    })()`
    );
    for (const label of labels)
        await cdp('Target.createTarget', { url: origin + '/' + label.toLowerCase() });
    await cdp('Target.createTarget', {
        url: 'chrome-extension://' + id + '/sidepanel/index.html?standalone=1',
    });
    const frame = await attach(
        (
            await until('chat iframe', async () =>
                (await targets()).find(
                    (t) => t.type === 'iframe' && t.url.includes('/sandbox/index.html')
                )
            )
        ).targetId
    );
    const ui = (e) => run(frame, e);
    await until('panel', () => ui("!!document.querySelector('#multi-page-btn')"));
    await until('both loaded', () =>
        run(
            sw,
            "chrome.tabs.query({}).then(ts=>ts.filter(t=>/^LONG-[AB]$/.test(t.title)&&t.status==='complete').length===2)"
        )
    );
    await ui(`window.addEventListener('message', ({data}) => {
        if (data?.payload?.action === 'PAGE_CONTEXT_WARNING') window.receivedLengthWarning=data.payload;
    })`);
    const rows = [];
    for (let round = 0; round < 7; round++) {
        for (const group of round === 6
            ? ['AB', 'A']
            : round % 2
              ? ['AB', 'B', 'A']
              : ['A', 'B', 'AB']) {
            const followup = round === 6 && group === 'A';
            if (!followup) await ui("document.getElementById('new-chat-sidebar-btn').click()");
            await ui(
                "window.receivedLengthWarning=null;document.getElementById('multi-page-btn').click()"
            );
            await until('visible picker', () =>
                ui(
                    "document.querySelector('#multi-page-modal.visible') ? true : (document.querySelector('#multi-page-btn').click(),false)"
                )
            );
            await until('article tabs', () =>
                ui(
                    "Array.from(document.querySelectorAll('.multi-page-item .history-title')).filter(e=>/^LONG-[AB]$/.test(e.textContent)).length===2"
                )
            );
            await ui(`for(const row of document.querySelectorAll('.multi-page-item')) {
                const label=row.querySelector('.history-title').textContent;
                const wanted=/^LONG-[AB]$/.test(label) && ${JSON.stringify(group)}.includes(label.at(-1));
                if(wanted !== (row.getAttribute('aria-checked')==='true'))row.click();
            } document.getElementById('multi-page-confirm').click()`);
            await run(sw, 'globalThis.trace={reads:[]}');
            receipt = null;
            const question = '请对照所选网页的首尾校验词，并概括观察记录。';
            const timing = await ui(`(async()=>{
                const history=document.querySelector('#chat-history');
                if(history.textContent.includes('LONG-PAGES-OK') !== ${followup}) throw Error('unexpected chat history');
                const prompt=document.getElementById('prompt');prompt.value=${JSON.stringify(question)};
                prompt.dispatchEvent(new Event('input',{bubbles:true}));
                const now=()=>performance.timeOrigin+performance.now();
                const start=now();
                const visible=new Promise((resolve,reject)=>{
                    const ob=new MutationObserver(()=>{if(history.textContent.includes(${JSON.stringify(followup ? 'FOLLOWUP-OK' : 'LONG-PAGES-OK')})){ob.disconnect();clearTimeout(timer);resolve(now());}});
                    const timer=setTimeout(()=>{ob.disconnect();reject(Error('no response: '+history.textContent.slice(-220)));},7500);
                    ob.observe(history,{childList:true,subtree:true,characterData:true});
                });
                document.querySelector('#send').click();return {start,end:await visible};
            })()`);
            const t = await run(sw, 'trace');
            assert.deepEqual(receipt.refs.map((r) => r.head).sort(), [...group].sort());
            assert.ok(receipt.refs.every((r) => r.head === r.tail));
            assert.equal(receipt.previousReply, followup);
            assert.equal(receipt.hasB, group.includes('B'));
            assert.equal(t.reads.length, group.length, 'one full read per selected page');
            const warning = await ui('window.receivedLengthWarning');
            if (group === 'AB') {
                assert.equal(
                    warning?.totalLength,
                    receipt.refs.reduce((sum, page) => sum + page.length, 0)
                );
                assert.deepEqual(
                    warning.details.map((row) => row.length),
                    receipt.refs.map((page) => page.length)
                );
                assert.ok(
                    Math.max(...t.reads.map((r) => r.start)) <
                        Math.min(...t.reads.map((r) => r.end)),
                    'both reads must overlap'
                );
            } else {
                assert.equal(warning, null);
            }
            if (followup)
                console.log(
                    'Same chat, second request: prior reply retained, A present, no B URL, body text or markers; exactly one page read.'
                );
            const reads = t.reads.filter((r) => !r.warning);
            assert.equal(reads.length, group.length, JSON.stringify(t));
            assert.ok(t.dispatch && t.headers);
            const begin = Math.min(...reads.map((r) => r.start)),
                end = Math.max(...reads.map((r) => r.end));
            rows.push({
                round,
                group,
                chars: receipt.chars,
                bytes: receipt.bytes,
                lengths: receipt.refs.map((r) => r.length),
                reads: t.reads.length,
                before: begin - timing.start,
                extract: end - begin,
                assemble: t.dispatch - end,
                network: t.headers - t.dispatch,
                display: timing.end - t.headers,
                total: timing.end - timing.start,
            });
            await pause(150);
        }
    }
    for (const group of ['A', 'B', 'AB']) {
        const samples = rows.filter((r) => r.group === group && r.round > 0 && r.round < 6);
        const med = (k) =>
            Number(
                samples
                    .map((r) => r[k])
                    .sort((a, b) => a - b)[2]
                    .toFixed(1)
            );
        console.log(
            JSON.stringify({
                group,
                runs: samples.length,
                lengths: samples[0].lengths,
                requestChars: samples[0].chars,
                requestBytes: samples[0].bytes,
                pageReads: samples[0].reads,
                ...Object.fromEntries(
                    ['before', 'extract', 'assemble', 'network', 'display', 'total'].map((k) => [
                        k,
                        med(k),
                    ])
                ),
            })
        );
    }
} finally {
    chrome.kill();
    server.close();
    console.log('Isolated profile:', profile);
}
