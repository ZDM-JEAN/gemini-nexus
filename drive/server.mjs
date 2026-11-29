import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

const assets = new Map([
    ['/drive/', ['index.html', 'text/html']],
    ['/drive/picker.mjs', ['picker.mjs', 'text/javascript']],
    ['/drive/export-check.mjs', ['modules/export-check.mjs', 'text/javascript']],
    ['/drive/local-turn.mjs', ['modules/local-turn.mjs', 'text/javascript']],
    ['/services/providers/sse.js', ['../services/providers/sse.js', 'text/javascript']],
]);
const responses = new Map();
for (const [url, [file, type]] of assets) {
    responses.set(url, { type, body: await readFile(new URL(file, import.meta.url)) });
}
const policy = [
    "default-src 'none'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
    "form-action 'none'",
    "script-src 'self' https://accounts.google.com https://apis.google.com https://www.gstatic.com",
    "style-src 'self' 'unsafe-inline' https://accounts.google.com",
    'frame-src https://accounts.google.com https://docs.google.com',
    "connect-src 'self' https://accounts.google.com https://www.googleapis.com http://127.0.0.1:8080",
    'img-src data: https://*.googleusercontent.com https://*.gstatic.com',
].join('; ');
createServer((request, response) => {
    const resource = responses.get(request.url);
    if (request.method !== 'GET' || request.headers.host !== '127.0.0.1:18762' || !resource) {
        response.writeHead(404).end();
        return;
    }
    response
        .writeHead(200, {
            'Content-Type': resource.type + '; charset=utf-8',
            'Content-Security-Policy': policy,
            'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
            'Referrer-Policy': 'no-referrer',
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff',
        })
        .end(resource.body);
}).listen(18762, '127.0.0.1', () => console.log('Google Drive: http://127.0.0.1:18762/drive/'));
