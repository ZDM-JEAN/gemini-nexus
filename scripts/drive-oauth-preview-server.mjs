import { article } from './long-page-fixture.mjs';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

const localModel = process.env.NEXUS_DRIVE_LOCAL_MODEL || '';
if (localModel && !/^[a-zA-Z0-9._/-]{1,128}$/.test(localModel)) {
    throw new Error('Invalid local model name');
}
const config = {
    localModel,
    clientId: process.env.NEXUS_GOOGLE_CLIENT_ID || '',
    appId: process.env.NEXUS_GOOGLE_PROJECT_NUMBER || '',
    developerKey: process.env.NEXUS_GOOGLE_PICKER_KEY || '',
};
if (process.env.NEXUS_GOOGLE_OAUTH_PREVIEW !== '1') {
    console.error('OAuth preview is disabled. Read docs/drive-preview-20261127.md.');
    process.exit(2);
}
if (
    !/^[\w-]{10,250}\.apps\.googleusercontent\.com$/.test(config.clientId) ||
    !/^\d{5,30}$/.test(config.appId) ||
    !/^AIza[\w-]{20,100}$/.test(config.developerKey)
) {
    console.error(
        'Provide your Google OAuth client ID, project number and restricted Picker API key.'
    );
    process.exit(2);
}
const directory = new URL('./drive-oauth-preview/', import.meta.url);
const routes = new Map([
    ['/oauth/', ['text/html; charset=utf-8', await readFile(new URL('index.html', directory))]],
    [
        '/oauth/preview.mjs',
        ['text/javascript; charset=utf-8', await readFile(new URL('preview.mjs', directory))],
    ],
    [
        '/oauth/export-check.mjs',
        ['text/javascript; charset=utf-8', await readFile(new URL('export-check.mjs', directory))],
    ],
    [
        '/oauth/local-turn.mjs',
        ['text/javascript; charset=utf-8', await readFile(new URL('local-turn.mjs', directory))],
    ],
    [
        '/services/providers/sse.js',
        [
            'text/javascript; charset=utf-8',
            await readFile(new URL('../services/providers/sse.js', import.meta.url)),
        ],
    ],
    ...['A', 'B'].map((label) => [
        '/oauth/article/' + label,
        ['text/html; charset=utf-8', article(label)],
    ]),
    ['/oauth/config', ['application/json', JSON.stringify(config)]],
]);
// No proxies, callbacks, upload endpoints, raw file display, or extension message bridge.
const csp = [
    "default-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
    "script-src 'self' https://accounts.google.com https://apis.google.com https://www.gstatic.com",
    "style-src 'self' 'unsafe-inline' https://accounts.google.com",
    'frame-src https://accounts.google.com https://docs.google.com',
    "connect-src 'self' https://accounts.google.com https://www.googleapis.com" +
        (localModel ? ' http://127.0.0.1:8080' : ''),
    'img-src data: https://*.googleusercontent.com https://*.gstatic.com',
].join('; ');
const server = createServer((req, res) => {
    if (
        req.headers.host !== '127.0.0.1:18762' ||
        req.method !== 'GET' ||
        req.headers['sec-fetch-site'] === 'cross-site'
    ) {
        res.writeHead(403, { 'content-type': 'text/plain' });
        res.end('Forbidden');
        return;
    }
    const route = routes.get(req.url);
    if (!route) {
        res.writeHead(404, { 'content-type': 'text/plain' });
        res.end('Not found');
        return;
    }
    res.writeHead(200, {
        'content-type': route[0],
        'content-security-policy': csp,
        'cross-origin-opener-policy': 'same-origin-allow-popups',
        'cache-control': 'no-store',
        'referrer-policy': 'no-referrer',
        'x-content-type-options': 'nosniff',
    });
    res.end(route[1]);
});
server.listen(18762, '127.0.0.1', () =>
    console.log('Google OAuth acceptance page: http://127.0.0.1:18762/oauth/')
);
