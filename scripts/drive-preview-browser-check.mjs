import { launchChrome } from './isolated-chrome.mjs';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { access, mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pickerOnly = process.argv.includes('--picker-only');
const release = process.argv.includes('--release');
const extension = path.join(
    root,
    'artifacts',
    pickerOnly ? 'picker-component' : release ? 'chrome-extension' : 'drive-preview-extension'
);
await access(path.join(extension, 'manifest.json'));
const chromium =
    process.env.NEXUS_TEST_CHROME || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const profile = await mkdtemp(path.join(os.tmpdir(), 'nexus-drive-chrome-'));
let mock;
let chrome;
const live = process.argv.includes('--live-deepseek');
const { NEXUS_DEEPSEEK_ONESHOT_KEY: _inheritedKey, ...safeEnv } = process.env;
let apiKey = '';
if (live) {
    process.stdin.setEncoding('utf8');
    for await (const chunk of process.stdin) {
        apiKey += chunk;
        if (apiKey.length > 300) throw new Error('Invalid one-time key input');
    }
    apiKey = apiKey.trim();
    if (!/^[A-Za-z0-9_-]{12,256}$/.test(apiKey))
        throw new Error('One-time DeepSeek API key is missing or invalid');
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const until = async (callback) => {
    for (let i = 0; i < (live ? 220 : 100); i++) {
        try {
            const v = await callback();
            if (v) return v;
        } catch {}
        await wait(200);
    }
    throw new Error('Timed out waiting for fixture');
};
try {
    mock = spawn(process.execPath, [path.join(root, 'scripts', 'drive-preview-mock.mjs')], {
        env: {
            ...safeEnv,
            NEXUS_MOCK_INSPECT: '1',
            ...(live ? { NEXUS_DEEPSEEK_ONESHOT_KEY: apiKey } : {}),
        },
        windowsHide: true,
        stdio: 'pipe',
    });
    await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Mock did not start')), 10000);
        mock.on('error', reject);
        mock.on('exit', (code) => reject(new Error('Mock stopped: ' + code)));
        mock.stdout.on('data', (v) => {
            if (String(v).includes('Local synthetic preview')) {
                clearTimeout(timer);
                resolve();
            }
        });
    });
    const browser = launchChrome(chromium, profile, safeEnv);
    chrome = browser.chrome;
    const { cdp } = browser;
    console.log('Isolated browser:', (await cdp('Browser.getVersion')).product);
    const { id } = await cdp('Extensions.loadUnpacked', { path: extension });
    assert.match(id || '', /^[a-p]{32}$/);

    const { targetId } = await cdp('Target.createTarget', {
        url: 'chrome-extension://' + id + '/sidepanel/index.html',
    });
    const { sessionId } = await cdp('Target.attachToTarget', { targetId, flatten: true });
    const run = async (expression) => {
        const x = await cdp(
            'Runtime.evaluate',
            { expression, returnByValue: true, awaitPromise: true },
            sessionId
        );
        if (x.exceptionDetails)
            throw new Error(x.exceptionDetails.exception?.description || 'evaluate failed');
        return x.result.value;
    };
    const click = (id) => run(`document.getElementById(${JSON.stringify(id)}).click()`);
    if (release) {
        await until(() =>
            run("document.readyState === 'complete' && !!document.querySelector('#sandbox-frame')")
        );
        assert.equal(await run("!!document.getElementById('drive-preview-open')"), false);
    } else {
        const output = () => run("document.getElementById('drive-preview-output').textContent");
        const receipt = async () => (await fetch('http://127.0.0.1:18761/mock/last')).json();
        await until(() => run("Boolean(document.getElementById('drive-preview-open'))"));
        await click('drive-preview-open');
        await click('drive-preview-open-fixtures');
        await until(
            async () =>
                (await cdp('Target.getTargets')).targetInfos.filter(
                    (t) =>
                        t.type === 'page' &&
                        /^http:\/\/127\.0\.0\.1:18761\/pages\/[abc]$/.test(t.url)
                ).length === 3
        );
        assert.equal(
            await run("document.getElementById('drive-preview-source-TEST-DOC-A').disabled"),
            true
        );
        await click('drive-preview-pick-docs');
        const picker = await until(async () =>
            (await cdp('Target.getTargets')).targetInfos.find(
                (t) => t.type === 'page' && t.url.startsWith('http://127.0.0.1:18761/mock/picker/#')
            )
        );
        await click('drive-preview-import-docs');
        await until(() => run("!document.getElementById('drive-preview-import-docs').disabled"));
        assert.equal(
            await run("document.getElementById('drive-preview-source-TEST-DOC-A').checked"),
            false
        );
        const { sessionId: selectionSession } = await cdp('Target.attachToTarget', {
            targetId: picker.targetId,
            flatten: true,
        });
        await until(
            async () =>
                (
                    await cdp(
                        'Runtime.evaluate',
                        {
                            expression:
                                "document.readyState === 'complete' && document.querySelectorAll('input').length === 2",
                            returnByValue: true,
                        },
                        selectionSession
                    )
                ).result.value
        );
        await cdp(
            'Runtime.evaluate',
            {
                expression:
                    "document.querySelectorAll('input').forEach(e => e.click()); document.querySelector('button').click()",
            },
            selectionSession
        );
        await click('drive-preview-import-docs');
        await until(() =>
            run("document.getElementById('drive-preview-source-TEST-DOC-A').checked")
        );
        assert.equal(
            await run("document.getElementById('drive-preview-source-TEST-DOC-B').checked"),
            true
        );
        assert.equal(await run("document.getElementById('drive-preview-consent').checked"), false);
        await until(
            async () =>
                !(await cdp('Target.getTargets')).targetInfos.some(
                    (t) => t.targetId === picker.targetId
                )
        );
        for (const id of ['a', 'b']) await click('drive-preview-source-' + id);
        await run(
            "document.getElementById('drive-preview-question').value='compare these synthetic sources'"
        );
        await click('drive-preview-send');
        assert.match(await output(), /确认/);
        assert.equal(await receipt(), null);
        await click('drive-preview-consent');
        await click('drive-preview-send');
        const first = await until(async () => {
            const value = await output();
            if (value.includes('收到 4 个来源')) return value;
            if (live) {
                const probe = await fetch('http://127.0.0.1:18761/mock/live-status');
                const { status } = await probe.json();
                if (/^HTTP |timeout|invalid|network/.test(status))
                    return 'LIVE_DEEPSEEK_ERROR ' + status;
            }
        });
        assert.doesNotMatch(first, /LIVE_DEEPSEEK_ERROR/);
        if (live) {
            assert.equal(first.startsWith('DeepSeek API 收到 4 个来源：'), true);
            assert.deepEqual(
                first
                    .split('\n')
                    .slice(1)
                    .map((line) => line.trim())
                    .filter(Boolean),
                [
                    '/pages/a=MOCK_PAGE_A_47',
                    '/pages/b=MOCK_PAGE_B_38',
                    'TEST-DOC-A=MOCK_DRIVE_A_9X',
                    'TEST-DOC-B=MOCK_DRIVE_B_6K',
                ]
            );
            console.log(
                'REAL DeepSeek response displayed in isolated Chrome: four exact source-to-marker matches.'
            );
        }
        assert.match(first, /\/pages\/a=MOCK_PAGE_A_47/);
        assert.match(first, /\/pages\/b=MOCK_PAGE_B_38/);
        assert.match(first, /TEST-DOC-A=MOCK_DRIVE_A_9X/);
        assert.match(first, /TEST-DOC-B=MOCK_DRIVE_B_6K/);
        assert.doesNotMatch(first, /MOCK_PAGE_C_75/);
        assert.deepEqual(await receipt(), {
            ids: ['/pages/a', '/pages/b', 'TEST-DOC-A', 'TEST-DOC-B'],
            count: 4,
            messageCount: 1,
        });
        if (process.argv.includes('--benchmark') && !live) {
            // Measure from the real click to dispatch and to the first visible answer.
            // The mock validates each source body against its fixture before it answers.
            const ids = ['a', 'b', 'TEST-DOC-A', 'TEST-DOC-B'];
            const rows = [];
            for (let round = 0; round < 5; round++) {
                for (const count of [1, 2, 4]) {
                    const measured = await run(`(async () => {
                        const ids = ${JSON.stringify(ids)};
                        const count = ${count};
                        for (const [index, id] of ids.entries()) {
                            const check = document.getElementById('drive-preview-source-' + id);
                            if (check.checked !== (index < count)) check.click();
                        }
                        document.getElementById('drive-preview-consent').click();
                        const output = document.getElementById('drive-preview-output');
                        const original = window.fetch;
                        let dispatched, chars;
                        window.fetch = function(url, options) {
                            if (options?.method === 'POST') {
                                dispatched = performance.now();
                                chars = Array.from(options.body).length;
                            }
                            return original.apply(this, arguments);
                        };
                        const start = performance.now();
                        try {
                            const visible = new Promise((resolve, reject) => {
                                const observer = new MutationObserver(() => {
                                    if (!output.textContent.includes('收到 ' + count + ' 个来源')) return;
                                    clearTimeout(timer);
                                    observer.disconnect();
                                    resolve(performance.now());
                                });
                                const timer = setTimeout(() => { observer.disconnect(); reject(Error('Benchmark timeout')); }, 10000);
                                observer.observe(output, {childList:true, subtree:true});
                            });
                            document.getElementById('drive-preview-send').click();
                            const end = await visible;
                            return {sources:count, extractMs:performance.getEntriesByName('drive-preview-read', 'measure').at(-1).duration, dispatchMs:dispatched - start, chars, visibleMs:end - start};
                        } finally {
                            window.fetch = original;
                        }
                    })()`);
                    const expected = ['/pages/a', '/pages/b', 'TEST-DOC-A', 'TEST-DOC-B'].slice(
                        0,
                        count
                    );
                    assert.deepEqual((await receipt()).ids, expected);
                    rows.push(measured);
                }
            }
            const median = (values) => values.sort((a, b) => a - b)[Math.floor(values.length / 2)];
            for (const sources of [1, 2, 4]) {
                const group = rows.filter((row) => row.sources === sources);
                console.log(
                    'Local benchmark',
                    JSON.stringify({
                        sources,
                        runs: group.length,
                        extractMs: median(group.map((row) => row.extractMs)),
                        dispatchMs: median(group.map((row) => row.dispatchMs)),
                        chars: group[0].chars,
                        firstVisibleMs: median(group.map((row) => row.visibleMs)),
                    })
                );
            }
        }
        await click('drive-preview-source-b');
        await click('drive-preview-source-TEST-DOC-B');
        await click('drive-preview-consent');
        await click('drive-preview-send');
        await until(async () => (await output()).includes('收到 2 个来源'));
        const second = await output();
        assert.match(second, /\/pages\/a=MOCK_PAGE_A_47/);
        assert.match(second, /TEST-DOC-A=MOCK_DRIVE_A_9X/);
        assert.doesNotMatch(second, /MOCK_PAGE_B_38|MOCK_PAGE_C_75|MOCK_DRIVE_B_6K/);
        assert.deepEqual(await receipt(), {
            ids: ['/pages/a', 'TEST-DOC-A'],
            count: 2,
            messageCount: 1,
        });
        await click('drive-preview-pick-docs');
        const abandoned = await until(async () =>
            (await cdp('Target.getTargets')).targetInfos.find(
                (t) => t.type === 'page' && t.url.startsWith('http://127.0.0.1:18761/mock/picker/#')
            )
        );
        const { sessionId: abandonedSession } = await cdp('Target.attachToTarget', {
            targetId: abandoned.targetId,
            flatten: true,
        });
        await cdp('Page.navigate', { url: 'http://127.0.0.1:18761/pages/c' }, abandonedSession);
        await until(async () =>
            (await cdp('Target.getTargets')).targetInfos.some(
                (t) => t.targetId === abandoned.targetId && t.url.endsWith('/pages/c')
            )
        );
        await click('drive-preview-import-docs');
        await until(async () => (await output()).includes('未导入'));
        assert.ok(
            (await cdp('Target.getTargets')).targetInfos.some(
                (t) => t.targetId === abandoned.targetId && t.url.endsWith('/pages/c')
            ),
            'Leaving the Picker must preserve the new page'
        );
        assert.equal(
            await run("document.getElementById('drive-preview-import-docs').disabled"),
            true
        );
        assert.equal(
            await run("document.getElementById('drive-preview-source-TEST-DOC-A').checked"),
            false
        );
        assert.deepEqual(await receipt(), {
            ids: ['/pages/a', 'TEST-DOC-A'],
            count: 2,
            messageCount: 1,
        });
        // Pause the final document-targeted operation after the receipt was read.
        await click('drive-preview-pick-docs');
        const racing = await until(async () =>
            (await cdp('Target.getTargets')).targetInfos.find((target) =>
                target.url.startsWith('http://127.0.0.1:18761/mock/picker/#')
            )
        );
        const { sessionId: raceSession } = await cdp('Target.attachToTarget', {
            targetId: racing.targetId,
            flatten: true,
        });
        await until(
            async () =>
                (
                    await cdp(
                        'Runtime.evaluate',
                        {
                            expression:
                                "document.readyState === 'complete' && !!document.querySelector('form')",
                        },
                        raceSession
                    )
                ).result.value
        );
        await cdp(
            'Runtime.evaluate',
            {
                expression:
                    "document.querySelector('input').click(); document.querySelector('button').click()",
            },
            raceSession
        );
        await run(`(() => {
        const execute = chrome.scripting.executeScript.bind(chrome.scripting);
        chrome.scripting.executeScript = async (options) => {
            if (options.target.documentIds) {
                chrome.scripting.executeScript = execute;
                await new Promise(resolve => { window.resumePickerCleanup = resolve; });
            }
            return execute(options);
        };
    })()`);
        await click('drive-preview-import-docs');
        await until(() => run("typeof window.resumePickerCleanup === 'function'"));
        await cdp('Page.navigate', { url: 'http://127.0.0.1:18761/pages/b' }, raceSession);
        await until(async () =>
            (await cdp('Target.getTargets')).targetInfos.some(
                (target) => target.targetId === racing.targetId && target.url.endsWith('/pages/b')
            )
        );
        await run('window.resumePickerCleanup()');
        await until(async () => (await output()).includes('未导入'));
        assert.ok(
            (await cdp('Target.getTargets')).targetInfos.some(
                (target) => target.targetId === racing.targetId && target.url.endsWith('/pages/b')
            )
        );
        assert.equal(
            await run(
                "document.querySelectorAll('#drive-preview-dialog input[id*=TEST-DOC]:checked').length"
            ),
            0
        );
        console.log(
            'Isolated Chrome: Picker handshake, unconfirmed and navigated selection rejection, consent, mixed 2+2 sources, second-turn deselection and response verified.'
        );
    }

    if (!pickerOnly) {
        await run(
            "chrome.storage.local.set({geminiProvider:'deepseek',geminiDeepseekApiKey:'disposable-nexus-fixture',geminiDeepseekBaseUrl:'http://127.0.0.1:18761/workbook/v1',geminiDeepseekModel:'deepseek-chat',geminiDeepseekSelectedModel:'deepseek-chat'})"
        );
        await cdp('Target.closeTarget', { targetId });
        const { targetId: testTab } = await cdp('Target.createTarget', {
            url: 'chrome-extension://' + id + '/sidepanel/index.html',
        });
        const frame = await until(async () =>
            (await cdp('Target.getTargets')).targetInfos.find(
                (target) => target.type === 'iframe' && target.url.includes('/sandbox/index.html')
            )
        );
        const { sessionId: frameSession } = await cdp('Target.attachToTarget', {
            targetId: frame.targetId,
            flatten: true,
        });
        const inside = async (expression) => {
            const result = await cdp(
                'Runtime.evaluate',
                { expression, returnByValue: true },
                frameSession
            );
            if (result.exceptionDetails)
                throw new Error(
                    result.exceptionDetails.exception?.description || 'sandbox evaluate failed'
                );
            return result.result.value;
        };
        await until(() => inside("document.querySelector('#workbook-attachment-picker') !== null"));
        if (release) {
            await inside(`(() => {
                window.chromeLayoutWarnings = [];
                window.addEventListener('error', event => {
                    if (event.message.includes('ResizeObserver loop')) chromeLayoutWarnings.push(event.message);
                });
                if (typeof ReportingObserver === 'function') {
                    window.focusReportingObserver = new ReportingObserver(reports => {
                        for (const report of reports) {
                            if (report.body?.featureId === 'focus-without-user-activation')
                                chromeLayoutWarnings.push(report.body.featureId);
                        }
                    }, { types: ['permissions-policy-violation'], buffered: true });
                    focusReportingObserver.observe();
                }
                document.querySelector('#new-chat-composer-btn').click();
                let step = 0;
                const resizeDraft = () => {
                    const input = document.querySelector('#prompt');
                    input.value = step++ % 2 === 0 ? 'draft\\n'.repeat(20) : '';
                    input.dispatchEvent(new Event('input', {bubbles:true}));
                    if (step < 6) requestAnimationFrame(resizeDraft);
                    else window.fixtureLayoutReady = true;
                };
                requestAnimationFrame(resizeDraft);
            })()`);
            await until(() => inside('window.fixtureLayoutReady'));
        }
        const fixture = path.join(profile, 'synthetic-two-tabs.xlsx');
        const { createWorkbookFixture } = await import('./workbook-fixture.mjs');
        await writeFile(fixture, new Uint8Array(createWorkbookFixture()));
        const workbookReceipt = async () =>
            (await fetch('http://127.0.0.1:18761/mock/workbook-last')).json();
        const expectLatest = async (n) =>
            until(async () => {
                const current = await workbookReceipt();
                if (!current) return null;
                const message = current.messages
                    .filter((message) => message.role === 'user')
                    .at(-1);
                if (!String(message.content).startsWith('Fixture-only Excel question ' + n))
                    return null;
                return { current, message };
            });
        for (const n of [1, 2]) {
            const { root: doc } = await cdp('DOM.getDocument', {}, frameSession);
            const { nodeId } = await cdp(
                'DOM.querySelector',
                { nodeId: doc.nodeId, selector: '#image-input' },
                frameSession
            );
            await cdp('DOM.setFileInputFiles', { nodeId, files: [fixture] }, frameSession);
            const picker = "document.getElementById('workbook-attachment-picker')";
            await until(() => inside(picker + ".querySelectorAll('input').length === 2"));
            const scope = await inside(picker + '.textContent');
            assert.match(scope, /Roster \(A1:C2\).*Evidence \(A1\)/s);
            if (n === 2) await inside(picker + ".querySelector('input').click()");
            await inside(picker + ".querySelector('fieldset + button').click()");
            const chip = await inside("document.querySelector('#image-preview').textContent");
            assert.match(chip, /Evidence \(A1\)/);
            if (n === 2) assert.doesNotMatch(chip, /Roster/);
            await inside(
                "(()=>{const p=document.getElementById('prompt');p.value='Fixture-only Excel question " +
                    n +
                    "';p.dispatchEvent(new Event('input',{bubbles:true}));document.getElementById('send').click();})()"
            );
            const { current, message } = await expectLatest(n);
            assert.equal(current.model, 'deepseek-chat');
            const sheets = JSON.parse(message.content.trim().split('\n').at(-1)).sheets;
            assert.deepEqual(
                sheets.map((sheet) => sheet.title),
                n === 1 ? ['Roster', 'Evidence'] : ['Evidence']
            );
            if (n === 1)
                assert.deepEqual(sheets[0].rows, [
                    ['ROSTER-CHECK-4872', null, '0'],
                    ['0007', null, null],
                ]);
            assert.deepEqual(sheets.at(-1).rows, [['EVIDENCE-CHECK-1593']]);
            assert.doesNotMatch(JSON.stringify(current), /HIDDEN-CHECK-8347/);
            if (n === 2) assert.doesNotMatch(JSON.stringify(current), /ROSTER-CHECK-4872/);
            await until(() =>
                inside(
                    "document.querySelectorAll('#chat-history .message').length >= " +
                        n * 2 +
                        " || document.querySelector('#chat-history').textContent.split('XLSX MOCK RECEIVED').length > " +
                        n
                )
            );
        }
        if (release) {
            const { checkDailyDrive } = await import('./daily-drive-browser-check.mjs');
            await checkDailyDrive({
                extension,
                profile,
                testTab,
                cdp,
                inside,
                until,
                receipt: workbookReceipt,
            });
        }
        if (release) {
            assert.deepEqual(await inside('window.chromeLayoutWarnings'), []);
            console.log(
                'Chrome: no focus permissions report or ResizeObserver loop while resizing and sending.'
            );
        }
        await cdp('Target.closeTarget', { targetId: testTab });
        console.log(
            'Isolated Chrome: actual attachment picker + two-sheet local Excel extraction + DeepSeek-style localhost payload + sheet deselection verified.'
        );
    }
} finally {
    chrome?.kill();
    mock?.kill();
}
