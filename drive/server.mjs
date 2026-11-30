import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { exportSelectedExcerpts, readTextExcerpt, SCOPE } from './modules/export-check.mjs';

const origin = 'http://127.0.0.1:18762';
const redirectUri = origin + '/drive/return';
const lifetime = 5 * 60 * 1000;
const states = new Map();
const selections = new Map();
const random = () => randomBytes(32).toString('base64url');
const configPath =
    process.env.NEXUS_DRIVE_OAUTH_FILE ||
    path.join(
        process.env.APPDATA || process.env.USERPROFILE,
        'Gemini Nexus',
        'drive-desktop-oauth.json'
    );

async function desktopClient() {
    const { installed } = JSON.parse(await readFile(configPath, 'utf8'));
    if (!/^[\w-]+\.apps\.googleusercontent\.com$/.test(installed?.client_id)) throw Error();
    return installed;
}

function reply(response, status, data) {
    response
        .writeHead(status, {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff',
        })
        .end(JSON.stringify(data));
}

async function googleJson(url, options) {
    const response = await fetch(url, {
        ...options,
        redirect: 'error',
        signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw Error();
    return response.json();
}

async function readSelectedFile(id, token) {
    const url = 'https://www.googleapis.com/drive/v3/files/' + id;
    const headers = { Authorization: 'Bearer ' + token };
    let label = '所选文件';
    try {
        const meta = await googleJson(url + '?fields=name,mimeType', { headers });
        label = String(meta.name || label).slice(0, 250);
        let result;
        if (meta.mimeType === 'application/vnd.google-apps.document') {
            [result] = await exportSelectedExcerpts([id], token, fetch, Infinity);
        } else if (
            meta.mimeType?.startsWith('text/') ||
            ([
                'application/octet-stream',
                'application/json',
                'application/xml',
                'application/x-markdown',
            ].includes(meta.mimeType) &&
                /\.(?:md|markdown|txt|csv|tsv|json|xml|log)$/i.test(label))
        ) {
            result = await readTextExcerpt(
                await fetch(url + '?alt=media', {
                    headers,
                    redirect: 'error',
                    signal: AbortSignal.timeout(15000),
                }),
                true,
                Infinity
            );
        } else {
            return { issue: label + '：此格式暂不能读取' };
        }
        if (!result.ok) return { issue: label + '：无法读取，或文件超过 1 MiB／不是 UTF-8 文本' };
        if (!result.text.trim()) return { issue: label + '：可读取的正文为空' };
        return { label, text: result.text, length: result.length };
    } catch {
        return { issue: label + '：Drive 读取失败' };
    }
}

async function selectDocuments(selection, params) {
    if (params.has('error')) return { cancelled: true };
    const ids = [...new Set((params.get('picked_file_ids') || '').split(',').filter(Boolean))];
    const code = params.get('code');
    if (
        !code ||
        ids.length < 1 ||
        ids.length > 5 ||
        ids.some((id) => !/^[\w-]{10,200}$/.test(id))
    ) {
        return { error: '请选择 1–5 个 Drive 文件。' };
    }
    const body = new URLSearchParams({
        code,
        client_id: selection.client.client_id,
        code_verifier: selection.verifier,
        grant_type: 'authorization_code',
        redirect_uri: redirectUri,
    });
    if (selection.client.client_secret) body.set('client_secret', selection.client.client_secret);
    const { access_token: token, scope } = await googleJson('https://oauth2.googleapis.com/token', {
        method: 'POST',
        body,
    });
    if (typeof token !== 'string' || scope !== SCOPE) throw Error();
    const selected = await Promise.all(ids.map((id) => readSelectedFile(id, token)));
    return {
        docs: selected.filter((file) => file.text),
        issues: selected.filter((file) => !file.text).map((file) => file.issue),
    };
}

async function handle(request, response) {
    if (request.headers.host !== '127.0.0.1:18762') return reply(response, 403, {});
    const url = new URL(request.url, origin);
    const now = Date.now();
    for (const [key, value] of states) if (now >= value.expires) states.delete(key);
    for (const [key, value] of selections) if (now >= value.expires) selections.delete(key);
    if (request.method === 'POST' && request.headers['content-type'] === 'application/json') {
        if (url.pathname === '/drive/begin') {
            if (selections.size >= 20) return reply(response, 429, {});
            const client = await desktopClient().catch(() => null);
            if (!client) return reply(response, 503, { error: 'Google Drive 私用授权尚未配置。' });
            const state = random(),
                handle = random(),
                verifier = random(),
                finish = random();
            const item = { client, verifier, finish, expires: now + lifetime };
            states.set(state, item);
            selections.set(handle, item);
            const authorization = new URL('https://accounts.google.com/o/oauth2/v2/auth');
            authorization.search = new URLSearchParams({
                client_id: client.client_id,
                redirect_uri: redirectUri,
                response_type: 'code',
                scope: SCOPE,
                state,
                prompt: 'consent',
                access_type: 'online',
                trigger_onepick: 'true',
                allow_multiple: 'true',
                code_challenge: createHash('sha256').update(verifier).digest('base64url'),
                code_challenge_method: 'S256',
            });
            return reply(response, 200, { authorization: authorization.href, handle, finish });
        }
        if (url.pathname === '/drive/take') {
            const handle = request.headers.authorization?.match(/^Bearer ([\w-]{43})$/)?.[1];
            const item = selections.get(handle);
            if (!item?.result) return reply(response, 404, {});
            selections.delete(handle);
            return reply(response, 200, item.result);
        }
    }
    if (request.method === 'GET' && url.pathname === '/drive/return') {
        const state = url.searchParams.get('state');
        const selection = states.get(state);
        if (!selection) return reply(response, 400, { error: '本次选件已失效。' });
        states.delete(state);
        selection.result = await selectDocuments(selection, url.searchParams).catch(() => ({
            error: '读取 Google 文档失败，请返回聊天再试。',
        }));
        response
            .writeHead(303, {
                Location: '/drive/done#' + selection.finish,
                'Referrer-Policy': 'no-referrer',
                'Cache-Control': 'no-store',
            })
            .end();
        return;
    }
    if (request.method === 'GET' && ['/drive/open', '/drive/done'].includes(url.pathname)) {
        response
            .writeHead(200, {
                'Content-Type': 'text/html; charset=utf-8',
                'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
                'Cache-Control': 'no-store',
            })
            .end(
                '<meta charset="utf-8"><title>Gemini Nexus</title><p>选件已结束，正在返回 Gemini Nexus。</p>'
            );
        return;
    }
    reply(response, 404, {});
}

createServer((request, response) => {
    handle(request, response).catch(() => reply(response, 500, { error: 'Drive 本机程序出错。' }));
}).listen(18762, '127.0.0.1', () => console.log('Gemini Nexus Drive: 127.0.0.1:18762'));
