import { openLocalTurn } from './local-turn.mjs';
import { exportSelectedExcerpts, SCOPE } from './export-check.mjs';

const pick = document.getElementById('pick');
const read = document.getElementById('read');
const clear = document.getElementById('clear');
const status = document.getElementById('status');
let selection = [],
    token = '',
    expires = 0,
    picker,
    generation = 0;
function say(value) {
    status.textContent = value;
}
let closeTurn,
    titles = [];
const attach = document.getElementById('attach');
let attachments = [];
attach.addEventListener('click', () => {
    if (!attachments.length) return;
    attach.dataset.receipt = JSON.stringify(attachments);
    attach.disabled = true;
    say('回到原来的聊天，点「更多 → 导入刚选的 Drive 文档」。');
});
function reset() {
    delete attach.dataset.receipt;
    attachments = [];
    attach.disabled = true;
    document.getElementById('excerpts').textContent = '';
    closeTurn?.();
    closeTurn = null;
    titles = [];
    generation++;
    selection = [];
    token = '';
    expires = 0;
    if (picker) {
        picker.setVisible(false);
        picker.dispose();
        picker = null;
    }
    read.disabled = true;
}
clear.addEventListener('click', () => {
    reset();
    say('本页已清空。要撤销 Google 账户授权，请在 Google 账户第三方连接中操作。');
});
window.addEventListener('pagehide', reset);
const config = {};
document.getElementById('setup').addEventListener('submit', (event) => {
    event.preventDefault();
    reset();
    config.clientId = document.getElementById('client').value.trim();
    config.appId = document.getElementById('project').value.trim();
    config.developerKey = document.getElementById('key').value.trim();
    config.localModel = document.getElementById('model').value.trim();
    pick.disabled = !config.ready;
    say(config.ready ? '可以登录 Google 并选文档了。' : 'Google 组件尚未就绪。');
});
try {
    if (!globalThis.google?.accounts || !globalThis.gapi)
        await Promise.race([
            new Promise((resolve) => window.addEventListener('load', resolve, { once: true })),
            new Promise((resolve) => setTimeout(resolve, 10000)),
        ]);
    if (!globalThis.google?.accounts?.oauth2 || !globalThis.gapi)
        throw new Error('Google modules unavailable');
    await new Promise((resolve, reject) =>
        gapi.load('picker', {
            callback: resolve,
            onerror: reject,
            timeout: 10000,
            ontimeout: reject,
        })
    );
    config.ready = true;
    pick.disabled = !config.clientId;
    say(config.clientId ? '可以登录 Google 并选文档了。' : '请先填写 Google 应用配置。');
    pick.addEventListener('click', () => {
        reset();
        const current = generation;
        pick.disabled = true;
        const fail = () => {
            if (current !== generation) {
                pick.disabled = false;
                return;
            }
            reset();
            pick.disabled = false;
            say('授权未完成。请核实 Google Cloud 项目的 OAuth 来源、测试账号与 API。');
        };
        try {
            const client = google.accounts.oauth2.initTokenClient({
                client_id: config.clientId,
                scope: SCOPE,
                include_granted_scopes: false,
                error_callback: fail,
                callback: (result) => {
                    pick.disabled = false;
                    if (current !== generation) return;
                    if (
                        result.error ||
                        !result.access_token ||
                        !google.accounts.oauth2.hasGrantedAllScopes(result, SCOPE)
                    ) {
                        fail();
                        return;
                    }
                    token = result.access_token;
                    expires = Date.now() + Number(result.expires_in || 0) * 1000;
                    if (!Number.isFinite(expires) || expires < Date.now()) {
                        fail();
                        return;
                    }
                    const p = google.picker;
                    const view = new p.DocsView(p.ViewId.DOCS).setMimeTypes(
                        'application/vnd.google-apps.document'
                    );
                    try {
                        picker = new p.PickerBuilder()
                            .setOrigin(location.origin)
                            .setAppId(config.appId)
                            .setOAuthToken(token)
                            .setDeveloperKey(config.developerKey)
                            .enableFeature(p.Feature.MULTISELECT_ENABLED)
                            .addView(view)
                            .setCallback((data) => {
                                if (current !== generation) return;
                                if (data[p.Response.ACTION] === p.Action.CANCEL) {
                                    reset();
                                    say('已取消。');
                                    return;
                                }
                                if (data[p.Response.ACTION] !== p.Action.PICKED) return;
                                selection = [
                                    ...new Set(
                                        (data[p.Response.DOCUMENTS] || []).map(
                                            (item) => item[p.Document.ID]
                                        )
                                    ),
                                ];
                                titles = (data[p.Response.DOCUMENTS] || []).map((item) =>
                                    String(item[p.Document.NAME] || 'Google Docs')
                                );
                                read.disabled = selection.length < 1 || selection.length > 5;
                                say(
                                    read.disabled
                                        ? '请选择 1–5 份文档。'
                                        : '点击读取按钮预览所选文档。'
                                );
                            })
                            .build();
                        picker.setVisible(true);
                    } catch {
                        fail();
                    }
                },
            });
            client.requestAccessToken({ prompt: 'consent' });
        } catch {
            fail();
        }
    });
    read.addEventListener('click', async () => {
        if (!token || Date.now() >= expires) {
            reset();
            say('授权已过期，请重新授权。');
            return;
        }
        read.disabled = true;
        const mine = generation;
        try {
            const reports = await exportSelectedExcerpts([...selection], token);
            if (mine !== generation) return;
            const labels = [...titles];
            reset();
            const sources = [];
            const preview = reports.map((doc, index) => {
                const label = labels[index];
                if (!doc.ok || !doc.text?.trim()) return label + ' · 未读取或正文为空';
                sources.push({ label, text: doc.text, length: doc.length });
                return (
                    label +
                    ' · ' +
                    Array.from(doc.text).length +
                    ' / ' +
                    doc.length +
                    ' 字\n' +
                    doc.text
                );
            });
            document.getElementById('excerpts').textContent = preview.join('\n\n');
            attachments = sources;
            attach.disabled = !sources.length || !/^#[0-9a-f-]{36}$/.test(location.hash);
            if (sources.length && config.localModel)
                closeTurn = openLocalTurn(config.localModel, sources);
            say('已结束本次读取。下方可核对文档内容。');
        } catch {
            if (mine === generation) say('只读验证失败。');
        } finally {
            if (mine === generation) reset();
        }
    });
} catch {
    say('Google 配置不可用，或官方登录组件未加载。本页仍未连接 Drive。');
}
