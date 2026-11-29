import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import path from 'node:path';

export async function checkDailyDrive({ extension, testTab, cdp, inside, until, receipt }) {
    const server = spawn(process.execPath, [path.join(extension, 'drive/server.mjs')], {
        stdio: 'pipe',
        windowsHide: true,
    });
    try {
        await new Promise((resolve, reject) => {
            server.once('error', reject);
            server.once('exit', () => reject(Error('Picker service exited')));
            server.stdout.once('data', resolve);
        });
        const click = (id) => inside('document.getElementById(' + JSON.stringify(id) + ').click()');
        for (const round of [1, 2]) {
            await click('tools-more-btn');
            await click('google-drive-btn');
            const tab = await until(async () =>
                (await cdp('Target.getTargets')).targetInfos.find((t) =>
                    t.url.includes('/drive/start.html#')
                )
            );
            const { sessionId } = await cdp('Target.attachToTarget', {
                targetId: tab.targetId,
                flatten: true,
            });
            const evaluate = async (expression) => {
                const v = await cdp(
                    'Runtime.evaluate',
                    { expression, returnByValue: true },
                    sessionId
                );
                if (v.exceptionDetails) throw Error(v.exceptionDetails.exception?.description);
                return v.result.value;
            };
            await cdp('Page.enable', {}, sessionId);
            // Replace only Google account, Picker and document responses in this isolated tab.
            await cdp(
                'Page.addScriptToEvaluateOnNewDocument',
                {
                    source: `(() => {
                const picker = {Response:{ACTION:'action',DOCUMENTS:'docs'},Action:{PICKED:'picked',CANCEL:'cancel'},Document:{ID:'id',NAME:'name'},ViewId:{DOCS:'docs'},Feature:{MULTISELECT_ENABLED:1}};
                picker.DocsView = class { setMimeTypes(){return this;} };
                picker.PickerBuilder = class {
                    setOrigin(){return this;} setAppId(){return this;} setOAuthToken(){return this;}
                    setDeveloperKey(){return this;} enableFeature(){return this;} addView(){return this;}
                    setCallback(fn){this.handler=fn;return this;} build(){return this;}
                    setVisible(visible){if(visible)this.handler({action:'picked',docs:['A','B'].map(k=>({name:'Document '+k,id:'synthetic-id-'+k}))});} dispose(){}
                };
                window.google={picker,accounts:{oauth2:{hasGrantedAllScopes:()=>true,initTokenClient:opts=>({requestAccessToken:()=>opts.callback({access_token:'test-only-token',expires_in:100})})}}};
                window.gapi={load:(kind,opts)=>opts.callback()};
                const nativeFetch=window.fetch;
                window.fetch=(url,opts)=>String(url).startsWith('https://www.googleapis.com/drive/v3/files/synthetic-id-') ? Promise.resolve(new Response('CHECK-DRIVE-'+url.split('/').at(-2).at(-1),{headers:{'content-type':'text/plain'}})) : nativeFetch(url,opts);
            })()`,
                },
                sessionId
            );
            await until(() => evaluate("!!document.querySelector('#picker-link')?.hash"));
            await evaluate("document.querySelector('#picker-link').click()");
            await until(() =>
                evaluate("document.querySelector('#status')?.textContent.startsWith('请先填写')")
            );
            await evaluate(
                "document.querySelector('#client').value='synthetic.apps.googleusercontent.com';document.querySelector('#project').value='12345';document.querySelector('#key').value='fixture';document.querySelector('#setup').dispatchEvent(new Event('submit',{cancelable:true}));document.querySelector('#pick').click();document.querySelector('#read').click()"
            );
            console.log(
                'Synthetic Picker status:',
                await evaluate("document.querySelector('#status').textContent")
            );
            await until(() =>
                evaluate(
                    "document.querySelector('#excerpts').textContent.includes('CHECK-DRIVE-B')"
                )
            );
            await evaluate("document.querySelector('#attach').click()");
            await cdp('Target.activateTarget', { targetId: testTab });
            await click('import-drive-btn');
            await until(() =>
                inside(
                    "document.querySelector('#image-preview').textContent.includes('Document B')"
                )
            );
            if (round === 2)
                await inside(
                    "document.querySelectorAll('#image-preview .preview-remove-btn')[1].click()"
                );
            await inside(
                "document.querySelector('#prompt').value='Fixture-only Excel question Drive" +
                    round +
                    "';document.querySelector('#prompt').dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('#send').click()"
            );
            const dialog = "document.querySelector('dialog[data-drive-consent]')";
            await until(() => inside(dialog + '?.open'));
            const before = await receipt();
            assert.ok(!JSON.stringify(before).includes('question Drive' + round));
            assert.equal(
                (await inside(dialog + '.textContent')).includes('CHECK-DRIVE-B'),
                round === 1
            );
            await inside(dialog + ".querySelectorAll('button')[1].click()");
            const body = await until(async () => {
                const v = await receipt();
                return JSON.stringify(v).includes('question Drive' + round) && JSON.stringify(v);
            });
            assert.ok(body.includes('CHECK-DRIVE-A'));
            assert.equal(body.includes('CHECK-DRIVE-B'), round === 1);
            await until(() =>
                inside(
                    "!document.querySelector('dialog[data-drive-consent]') && document.querySelectorAll('#image-preview .preview-item').length === 0"
                )
            );
            await cdp('Target.closeTarget', { targetId: tab.targetId });
        }
        console.log(
            'Daily Drive: actual menus, synthetic Picker and exports, consent, two model request bodies and second-turn removal passed.'
        );
    } finally {
        server.kill();
    }
}
