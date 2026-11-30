import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';

export async function checkDailyDrive({
    extension,
    profile,
    testTab,
    cdp,
    inside,
    until,
    receipt,
}) {
    const secretFile = path.join(profile, 'synthetic-oauth.json');
    await writeFile(
        secretFile,
        JSON.stringify({ installed: { client_id: 'test-fixture.apps.googleusercontent.com' } })
    );
    const stub = `
        import { ServerResponse } from 'node:http';
        const end = ServerResponse.prototype.end;
        ServerResponse.prototype.end = function(body, ...args) {
            if (typeof body === 'string' && body.startsWith('{"authorization":')) {
                console.log('fixture-auth ' + JSON.parse(body).authorization);
            }
            return end.call(this, body, ...args);
        };
        globalThis.fetch = async (input, init) => {
            const url = new URL(input);
            if (url.host === 'oauth2.googleapis.com' && init.body.get('code') === 'fixture-code') {
                return Response.json({access_token:'synthetic-token',scope:'https://www.googleapis.com/auth/drive.file'});
            }
            if (url.host !== 'www.googleapis.com' || init.headers.Authorization !== 'Bearer synthetic-token') throw Error();
            const first = url.pathname.includes('synthetic-doc-A');
            if (url.pathname.endsWith('synthetic-pdf-C')) {
                if (url.searchParams.has('alt')) throw Error('Unsupported PDF must not be downloaded');
                return Response.json({name:'unsupported.pdf',mimeType:'application/pdf'});
            }
            if (url.searchParams.get('alt') === 'media') {
                if (!url.pathname.endsWith('synthetic-doc-B')) throw Error('Unexpected content download');
                return new Response('# CHECK-DRIVE-B\\n' + 'b'.repeat(7800) + 'TAIL-DRIVE-B', {headers:{'Content-Type':'application/octet-stream'}});
            }
            return url.pathname.endsWith('/export')
                ? new Response(first ? 'CHECK-DRIVE-A' : 'CHECK-DRIVE-B', {headers:{'Content-Type':'text/plain'}})
                : Response.json({ name: first ? 'Document A' : 'Document B.md', mimeType:first ? 'application/vnd.google-apps.document' : 'application/octet-stream' });
        };
    `;
    const preload = 'data:text/javascript;base64,' + Buffer.from(stub).toString('base64');
    const server = spawn(
        process.execPath,
        ['--import', preload, path.join(extension, 'drive/server.mjs')],
        {
            env: { ...process.env, NEXUS_DRIVE_OAUTH_FILE: secretFile },
            stdio: 'pipe',
            windowsHide: true,
        }
    );
    const attempts = [];
    const log = [];
    try {
        const { createInterface } = await import('node:readline');
        createInterface({ input: server.stdout }).on('line', (line) => {
            log.push(line);
            if (line.startsWith('fixture-auth ')) attempts.push(new URL(line.slice(13)));
        });
        await until(() => log.some((line) => line.includes('18762')));
        const { sessionId: hostSession } = await cdp('Target.attachToTarget', {
            targetId: testTab,
            flatten: true,
        });
        const host = async (expression) =>
            (await cdp('Runtime.evaluate', { expression, returnByValue: true }, hostSession)).result
                .value;
        for (const round of [1, 2, 3, 4]) {
            if (round === 4)
                await host(`(() => {
                const nativeFetch = window.fetch;
                window.fetch = async (url, init) => {
                    const response = await nativeFetch(url, init);
                    if (String(url).endsWith('/drive/take')) await new Promise(resolve => { window.fixtureResumeTake = resolve; });
                    return response;
                };
            })()`);
            const previous = new Set(
                (await cdp('Target.getTargets')).targetInfos.map((t) => t.targetId)
            );
            await inside(
                "document.querySelector('#tools-more-btn').click();document.querySelector('#google-drive-btn').click()"
            );
            const authorization = await until(() => attempts.at(round - 1));
            const params = authorization.searchParams;
            assert.equal(params.get('trigger_onepick'), 'true');
            assert.equal(params.has('mimetypes'), false);
            assert.equal(params.get('code_challenge_method'), 'S256');
            const popup = await until(async () =>
                (await cdp('Target.getTargets')).targetInfos.find(
                    (t) => t.type === 'page' && !previous.has(t.targetId)
                )
            );
            const { sessionId } = await cdp('Target.attachToTarget', {
                targetId: popup.targetId,
                flatten: true,
            });
            const callback = new URL(params.get('redirect_uri'));
            callback.searchParams.set('state', params.get('state'));
            if (round === 3) callback.searchParams.set('error', 'access_denied');
            else {
                callback.searchParams.set('code', 'fixture-code');
                callback.searchParams.set(
                    'picked_file_ids',
                    'synthetic-doc-A,synthetic-doc-B,synthetic-pdf-C'
                );
            }
            await cdp('Page.navigate', { url: 'http://127.0.0.1:18761/pages/a' }, sessionId);
            await until(async () =>
                (await cdp('Target.getTargets')).targetInfos.some(
                    (t) => t.targetId === popup.targetId && t.url.endsWith('/pages/a')
                )
            );
            await cdp('Page.navigate', { url: callback.href }, sessionId);
            if (round === 4) {
                await until(() => host('Boolean(window.fixtureResumeTake)'));
                await cdp('Page.navigate', { url: 'http://127.0.0.1:18761/pages/b' }, sessionId);
                const stayed = async () =>
                    (await cdp('Target.getTargets')).targetInfos.some(
                        (t) => t.targetId === popup.targetId && t.url.endsWith('/pages/b')
                    );
                await until(stayed);
                await host('window.fixtureResumeTake()');
                await new Promise((resolve) => setTimeout(resolve, 800));
                assert.ok(await stayed(), 'Must preserve the page opened after leaving Picker');
                assert.equal(
                    await inside(
                        "document.querySelectorAll('#image-preview .preview-item').length"
                    ),
                    0
                );
                break;
            }
            await until(
                async () =>
                    !(await cdp('Target.getTargets')).targetInfos.some(
                        (t) => t.targetId === popup.targetId
                    )
            );
            if (round === 3) {
                await until(() =>
                    inside("document.querySelector('#status').textContent.includes('已取消')")
                );
                assert.equal(
                    await inside(
                        "document.querySelectorAll('#image-preview .preview-item').length"
                    ),
                    0
                );
                continue;
            }
            await until(() =>
                inside(
                    "document.querySelector('#image-preview').textContent.includes('Document B')"
                )
            );
            assert.match(
                await inside("document.querySelector('#status').textContent"),
                /unsupported\.pdf.*暂不能读取/
            );
            if (round === 2)
                await inside(
                    "document.querySelectorAll('#image-preview .preview-remove-btn')[1].click()"
                );
            await cdp('Target.activateTarget', { targetId: testTab });
            const preview = "document.querySelector('.drive-preview')";
            await inside(preview + ".querySelector('summary').click()");
            if (round === 1)
                await until(() => inside(preview + ".textContent.includes('TAIL-DRIVE-B')"));

            assert.equal(
                (await inside(preview + '.textContent')).includes('CHECK-DRIVE-B'),
                round === 1
            );
            assert.equal(
                await inside("Boolean(document.querySelector('dialog[data-drive-consent]'))"),
                false
            );
            assert.ok(!JSON.stringify(await receipt()).includes('question Drive' + round));
            await inside(
                "document.querySelector('#prompt').value='Fixture-only Excel question Drive" +
                    round +
                    "';document.querySelector('#prompt').dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('#send').click()"
            );
            const body = await until(async () => {
                const value = JSON.stringify(await receipt());
                return value.includes('question Drive' + round) && value;
            });
            assert.ok(body.includes('CHECK-DRIVE-A'));
            assert.equal(body.includes('CHECK-DRIVE-B'), round === 1);
            assert.equal(body.includes('TAIL-DRIVE-B'), round === 1);

            await until(() =>
                inside(
                    "document.querySelector('#chat-history').textContent.split('XLSX MOCK RECEIVED').length >= " +
                        (round + 3)
                )
            );
        }
        console.log(
            'Private Drive: all-type picker, Markdown mixed with Docs, unsupported PDF, automatic close, navigation race, inline preview, explicit send, removal and cancellation passed (simulated Google).'
        );
    } finally {
        server.kill();
    }
}
