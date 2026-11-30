import { openLocalTurn } from './local-turn.mjs';
import { exportSelectedSizes, exportSelectedExcerpts, SCOPE } from './export-check.mjs';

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
function reset() {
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
    if (config.localModel) {
        document.getElementById('description').textContent =
            '本人选择两份非敏感 Google Docs 后，可预览文档摘录及两段合成网页文字，再决定是否发给本机模型。';
        read.textContent = '读取两份文档并核对发送范围';
    }
    pick.disabled = false;
    say(
        config.localModel
            ? '请选择两份非敏感文档，核对摘录后再决定是否发送。'
            : '可开始个人授权。不会把文件交给 Gemini Nexus 或 DeepSeek。'
    );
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
                                read.disabled = config.localModel
                                    ? selection.length !== 2
                                    : selection.length < 1 || selection.length > 5;
                                say(
                                    read.disabled
                                        ? config.localModel
                                            ? '请选择两份非敏感 Google Docs。'
                                            : '请选择 1–5 份 Google Docs。'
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
            const reports = config.localModel
                ? await exportSelectedExcerpts([...selection], token)
                : await exportSelectedSizes([...selection], token);
            if (mine !== generation) return;
            if (config.localModel) {
                const names = [...titles];
                reset();
                if (reports.some((result) => !result.ok || !result.text?.trim())) {
                    say('有文档未读取或正文为空。请重新选择两份可读取的测试文档。');
                    return;
                }
                const version = generation;
                const pages = await Promise.all(
                    ['A', 'B'].map(async (label) => {
                        const response = await fetch('/oauth/article/' + label, {
                            credentials: 'omit',
                            cache: 'no-store',
                            redirect: 'error',
                        });
                        if (!response.ok) throw Error('Test article unavailable');
                        const main = new DOMParser()
                            .parseFromString(await response.text(), 'text/html')
                            .querySelector('main');
                        const text = Array.from(main.childNodes, (node) =>
                            node.nodeType === 3
                                ? node.textContent
                                : Array.from(node.children, (el) => el.textContent).join('\n')
                        ).join('\n');
                        if (
                            !text.includes('HEAD-' + label + '-738') ||
                            !text.includes('TAIL-' + label + '-946')
                        )
                            throw Error('Incomplete article');
                        return {
                            label: '本机长测试网页 ' + label,
                            text,
                            length: Array.from(text).length,
                        };
                    })
                ).catch(() => null);
                if (version !== generation) return;
                if (!pages) {
                    say('未能读取两篇长测试网页，请重新选择。');
                    return;
                }
                closeTurn = openLocalTurn(config.localModel, [
                    ...pages,
                    ...reports.map((doc, index) => ({
                        label: names[index],
                        text: doc.text,
                        length: doc.length,
                    })),
                ]);
                say('已清空本页令牌。请核对下方内容。');
                return;
            }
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
