import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp } from 'node:fs/promises';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { launchChrome } from './isolated-chrome.mjs';

const extension = path.resolve(process.argv[2] || 'artifacts/chrome-extension');
const executable =
    process.env.NEXUS_TEST_CHROME || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const profile = await mkdtemp(path.join(os.tmpdir(), 'nexus-restart-check-'));
const site = createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end('<title>Restart fixture</title>Hello');
});
site.listen(0, '127.0.0.1');
await once(site, 'listening');
const url = 'http://127.0.0.1:' + site.address().port + '/same-url';
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(label, fn) {
    for (let i = 0; i < 120; i++) {
        const result = await fn();
        if (result) return result;
        await delay(100);
    }
    throw Error('Timed out: ' + label);
}
let browser;
try {
    for (const restart of [false, true]) {
        browser = launchChrome(executable, profile, process.env, restart);
        const { cdp, chrome } = browser;
        const info = await cdp('Browser.getVersion');
        const targets = async () => (await cdp('Target.getTargets')).targetInfos;
        const existing =
            restart &&
            (await targets()).find(
                (t) =>
                    t.url.startsWith('chrome-extension://') &&
                    t.url.includes('/background/index.js')
            );
        const id = existing
            ? new URL(existing.url).hostname
            : (await cdp('Extensions.loadUnpacked', { path: extension })).id;
        async function evaluate(sessionId, expression) {
            const r = await cdp(
                'Runtime.evaluate',
                { expression, awaitPromise: true, returnByValue: true },
                sessionId
            );
            if (r.exceptionDetails)
                throw Error(r.exceptionDetails.exception?.description || 'evaluation failed');
            return r.result.value;
        }
        const attach = async (targetId) =>
            (await cdp('Target.attachToTarget', { targetId, flatten: true })).sessionId;
        const settings = (
            await cdp('Target.createTarget', {
                url: 'chrome-extension://' + id + '/settings/index.html',
            })
        ).targetId;
        const control = await attach(settings);
        const run = (expr) => evaluate(control, expr);
        await until('extension storage', () => run('Boolean(globalThis.chrome?.storage?.local)'));
        let tabId;
        if (!restart) {
            tabId = await run(
                'chrome.tabs.create({url:' + JSON.stringify(url) + '}).then(t=>t.id)'
            );
            await run(
                'chrome.storage.local.set({geminiSessions:[{id:"kept-chat",title:"Restart fixture",timestamp:1,messages:[{role:"user",text:"RESTORED-MESSAGE-712"}]}]})'
            );
            await run(
                'chrome.storage.session.set({geminiSidePanelSessionBindings:{[' +
                    tabId +
                    ']:"kept-chat"}})'
            );
        } else {
            tabId = await until('restored page', () =>
                run('chrome.tabs.query({url:' + JSON.stringify(url) + '}).then(t=>t[0]?.id)')
            );
            assert.equal(
                await run(
                    'chrome.storage.session.get(null).then(d=>Boolean(d.geminiSidePanelSessionBindings))'
                ),
                false
            );
            await run('chrome.tabs.update(' + tabId + ',{active:true})');
        }
        async function openPanel(owner) {
            const targetId = (
                await cdp('Target.createTarget', {
                    url: 'chrome-extension://' + id + '/sidepanel/index.html?tabId=' + owner,
                })
            ).targetId;
            const frame = await until('sandbox target', async () =>
                (await targets()).find(
                    (t) => t.type === 'iframe' && t.url.includes('/sandbox/index.html')
                )
            );
            const session = await attach(frame.targetId);
            await until('chat history', () =>
                evaluate(session, "!!document.querySelector('#chat-history')")
            );
            return { targetId, session };
        }
        const panel = await openPanel(tabId);
        await until('original conversation visible', () =>
            evaluate(
                panel.session,
                "document.querySelector('#chat-history')?.textContent.includes('RESTORED-MESSAGE-712')"
            )
        );
        await until('durable entry', () =>
            run(
                "chrome.storage.local.get(null).then(d=>Object.entries(d).some(([k,v])=>k.startsWith('geminiRestoredEntry:') && v==='kept-chat'))"
            )
        );
        await cdp('Target.closeTarget', { targetId: panel.targetId });
        await until(
            'old panel closed',
            async () =>
                !(await targets()).some(
                    (t) => t.type === 'iframe' && t.url.includes('/sandbox/index.html')
                )
        );
        if (restart) {
            const fresh = await run(
                'chrome.tabs.create({url:' + JSON.stringify(url) + '}).then(t=>t.id)'
            );
            const blank = await openPanel(fresh);
            await until('new page has draft binding', () =>
                run(
                    'chrome.storage.session.get("geminiSidePanelSessionBinding:' +
                        fresh +
                        '").then(d=>Object.values(d)[0]===null)'
                )
            );
            assert.equal(
                await evaluate(
                    blank.session,
                    "document.querySelector('#chat-history').textContent.includes('RESTORED-MESSAGE-712')"
                ),
                false
            );
            await cdp('Target.closeTarget', { targetId: blank.targetId });
        }
        if (restart) {
            const copied = await run('chrome.tabs.duplicate(' + tabId + ').then(t=>t.id)');
            await until('duplicated document', () =>
                run(
                    'chrome.tabs.get(' +
                        copied +
                        ').then(t=>t.status==="complete" && t.url===' +
                        JSON.stringify(url) +
                        ')'
                )
            );
            const duplicatePanel = await openPanel(copied);
            await until('duplicate has independent draft', () =>
                run(
                    'chrome.storage.session.get("geminiSidePanelSessionBinding:' +
                        copied +
                        '").then(d=>Object.values(d)[0]===null)'
                )
            );
            assert.equal(
                await evaluate(
                    duplicatePanel.session,
                    "document.querySelector('#chat-history').textContent.includes('RESTORED-MESSAGE-712')"
                ),
                false
            );
            await cdp('Target.closeTarget', { targetId: duplicatePanel.targetId });
            console.log('Duplicated tab did not inherit the original conversation.');
        }
        await cdp('Target.closeTarget', { targetId: settings });
        const exited = once(chrome, 'exit');
        await cdp('Browser.close');
        await exited;
        browser = null;
        console.log(
            info.product,
            restart
                ? 'restored the saved page conversation after restart; fresh same-URL tab stayed blank'
                : 'migrated the old binding; Chrome exited'
        );
    }
} finally {
    browser?.chrome.kill();
    site.close();
    console.log('Isolated profile:', profile);
}
