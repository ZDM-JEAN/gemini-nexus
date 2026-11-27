import { exportSelectedSizes, SCOPE } from './export-check.mjs';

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
function reset() {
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
try {
    const config = await fetch('/oauth/config', {
        cache: 'no-store',
        credentials: 'omit',
        redirect: 'error',
    }).then((r) => {
        if (!r.ok) throw new Error('missing config');
        return r.json();
    });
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
    pick.disabled = false;
    say('可开始个人授权。不会把文件交给 Gemini Nexus 或 DeepSeek。');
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
                                read.disabled = selection.length < 1 || selection.length > 5;
                                say(
                                    read.disabled
                                        ? '请选择 1–5 份 Google Docs。'
                                        : '已选 ' +
                                              selection.length +
                                              ' 份。点击「只读验证选择」才会读取。'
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
            const reports = await exportSelectedSizes([...selection], token);
            if (mine !== generation) return;
            const success = reports.filter((r) => r.ok);
            say(
                '成功只读验证 ' +
                    success.length +
                    ' / ' +
                    reports.length +
                    ' 份，合计 ' +
                    success.reduce((sum, r) => sum + r.size, 0) +
                    ' 字节。无正文被展示、保存或发往模型。'
            );
        } catch {
            if (mine === generation) say('只读验证失败。');
        } finally {
            if (mine === generation) reset();
        }
    });
} catch {
    say('Google 配置不可用，或官方登录组件未加载。本页仍未连接 Drive。');
}
