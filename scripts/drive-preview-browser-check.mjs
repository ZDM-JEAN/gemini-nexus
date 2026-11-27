import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { access, mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createWorkbookFixture } from './workbook-fixture.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const extension = path.join(root, 'artifacts', 'chrome-extension');
await access(path.join(extension, 'manifest.json'));
const chromium =
    process.env.NEXUS_TEST_CHROME || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const profile = await mkdtemp(path.join(os.tmpdir(), 'nexus-drive-chrome-'));
let mock;
let chrome;
const live=process.argv.includes('--live-deepseek');
const {NEXUS_DEEPSEEK_ONESHOT_KEY:_inheritedKey,...safeEnv}=process.env;
let apiKey='';
if(live){
    process.stdin.setEncoding('utf8');
    for await(const chunk of process.stdin){
        apiKey+=chunk;
        if(apiKey.length>300) throw new Error('Invalid one-time key input');
    }
    apiKey=apiKey.trim();
    if(!/^[A-Za-z0-9_-]{12,256}$/.test(apiKey)) throw new Error('One-time DeepSeek API key is missing or invalid');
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
        env: { ...safeEnv, NEXUS_MOCK_INSPECT: '1', ...(live ? {NEXUS_DEEPSEEK_ONESHOT_KEY:apiKey} : {}) },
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
    chrome = spawn(
        chromium,
        [
            '--headless=new',
            '--disable-gpu',
            '--no-first-run',
            '--no-default-browser-check',
            '--disable-background-networking',
            '--disable-component-update',
            '--disable-sync',
            '--disable-default-apps',
            '--disable-features=MediaRouter',
            '--no-proxy-server',
            '--enable-unsafe-extension-debugging',
            '--remote-debugging-pipe',
            '--user-data-dir=' + profile,
            '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
            'about:blank',
        ],
        { env:safeEnv, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'] }
    );
    chrome.on('error', (e) => console.error(e.message));
    chrome.stderr.resume();
    let n = 0;
    let buffer = '';
    const calls = new Map();
    chrome.stdio[4].setEncoding('utf8');
    chrome.stdio[4].on('data', (data) => {
        buffer += data;
        let sep;
        while ((sep = buffer.indexOf('\0')) >= 0) {
            const response = JSON.parse(buffer.slice(0, sep));
            buffer = buffer.slice(sep + 1);
            const call = calls.get(response.id);
            if (!call) continue;
            calls.delete(response.id);
            clearTimeout(call.timer);
            if (response.error) call.reject(new Error(response.error.message));
            else call.resolve(response.result);
        }
    });
    const cdp = (method, params = {}, sessionId) =>
        new Promise((resolve, reject) => {
            const id = ++n;
            const timer = setTimeout(() => {
                calls.delete(id);
                reject(new Error(method + ' timed out'));
            }, 10000);
            calls.set(id, { resolve, reject, timer });
            chrome.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + '\0');
        });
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
    const output = () => run("document.getElementById('drive-preview-output').textContent");
    const receipt = async () => (await fetch('http://127.0.0.1:18761/mock/last')).json();
    await until(() => run("Boolean(document.getElementById('drive-preview-open'))"));
    await click('drive-preview-open');
    await click('drive-preview-open-fixtures');
    await until(
        async () =>
            (await cdp('Target.getTargets')).targetInfos.filter(
                (t) =>
                    t.type === 'page' && /^http:\/\/127\.0\.0\.1:18761\/pages\/[abc]$/.test(t.url)
            ).length === 3
    );
    for (const id of ['a', 'b', 'TEST-DOC-A', 'TEST-DOC-B'])
        await click('drive-preview-source-' + id);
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
            const probe=await fetch('http://127.0.0.1:18761/mock/live-status');
            const {status}=await probe.json();
            if (/^HTTP |timeout|invalid|network/.test(status)) return 'LIVE_DEEPSEEK_ERROR '+status;
        }
    });
    assert.doesNotMatch(first,/LIVE_DEEPSEEK_ERROR/);
    if(live){
        assert.equal(first.startsWith('DeepSeek API 收到 4 个来源：'),true);
        assert.deepEqual(first.split('\n').slice(1).map(line=>line.trim()).filter(Boolean),[
            '/pages/a=MOCK_PAGE_A_47',
            '/pages/b=MOCK_PAGE_B_38',
            'TEST-DOC-A=MOCK_DRIVE_A_9X',
            'TEST-DOC-B=MOCK_DRIVE_B_6K',
        ]);
        console.log('REAL DeepSeek response displayed in isolated Chrome: four exact source-to-marker matches.');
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
    console.log(
        'Isolated Chrome: consent gate, 2 web pages + 2 mock docs, omission, second-turn deselection, and response UI verified.'
    );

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
    const fixture = path.join(profile, 'synthetic-two-tabs.xlsx');
    await writeFile(fixture, new Uint8Array(createWorkbookFixture()));
    const workbookReceipt = async () =>
        (await fetch('http://127.0.0.1:18761/mock/workbook-last')).json();
    const expectLatest = async (n) =>
        until(async () => {
            const current = await workbookReceipt();
            if (!current) return null;
            const message = current.messages.filter((message) => message.role === 'user').at(-1);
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
    await cdp('Target.closeTarget', { targetId: testTab });
    console.log(
        'Isolated Chrome: actual attachment picker + two-sheet local Excel extraction + DeepSeek-style localhost payload + sheet deselection verified.'
    );
} finally {
    chrome?.kill();
    mock?.kill();
}
