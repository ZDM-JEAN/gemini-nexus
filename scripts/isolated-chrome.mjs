import { spawn } from 'node:child_process';

export function launchChrome(chromium, profile, safeEnv, restore = false) {
    const chrome = spawn(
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
            ...(restore ? ['--restore-last-session'] : ['about:blank']),
        ],
        { env: safeEnv, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'] }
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
    return { chrome, cdp };
}
