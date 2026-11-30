const driveOrigin = 'http://127.0.0.1:18762';

async function localPicker(route, token) {
    return fetch(driveOrigin + '/drive/' + route, {
        method: 'POST',
        credentials: 'omit',
        redirect: 'error',
        signal: AbortSignal.timeout(3000),
        headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: 'Bearer ' + token } : {}),
        },
    });
}

export async function pickGoogleDocuments(sessionId, bridge) {
    const report = (payload) => bridge.frame.postMessage({ action: 'DRIVE_RESULT', payload });
    const owner = await chrome.windows.getCurrent();
    let response;
    try {
        response = await localPicker('begin');
    } catch {
        return report('Drive 本机程序未启动。');
    }
    if (!response.ok) {
        const details = await response.json().catch(() => ({}));
        return report(details.error || '暂时无法打开 Google Drive。');
    }
    const { authorization, handle, finish } = await response.json();
    const url = new URL(authorization);
    if (url.origin !== 'https://accounts.google.com' || url.pathname !== '/o/oauth2/v2/auth') {
        throw Error('Invalid Google authorization URL');
    }
    const done = driveOrigin + '/drive/done#' + finish;
    // Chrome can automatically close a window opened by script, even after Google navigates it.
    const launch = driveOrigin + '/drive/open#' + finish;
    const popup = window.open(launch, '_blank', 'popup,width=840,height=720');
    if (!popup) return report('Chrome 未打开 Drive 选件窗口。');
    let tabId;
    for (let i = 0; i < 40; i++) {
        const tabs = await chrome.tabs.query({});
        tabId = tabs.find((tab) => (tab.pendingUrl || tab.url) === launch)?.id;
        if (Number.isInteger(tabId)) break;
        await new Promise((resolve) => setTimeout(resolve, 50));
    }
    if (!Number.isInteger(tabId)) throw Error('Picker tab unavailable');
    const launcher = await chrome.tabs.get(tabId);
    if ((launcher.pendingUrl || launcher.url) !== launch) return;
    await chrome.tabs.update(tabId, { url: authorization });

    for (let i = 0; i < 600; i++) {
        await new Promise((resolve) => setTimeout(resolve, 500));
        const tab = await chrome.tabs.get(tabId).catch(() => null);
        if (!tab) return report('已取消 Google Drive 选件。');
        if (tab.pendingUrl || tab.url !== done) continue;
        const result = await localPicker('take', handle);
        if (!result.ok) throw Error('Picker result unavailable');
        const payload = await result.json();
        const [pinned] = await chrome.scripting.executeScript({
            target: { tabId },
            args: [done],
            func: (expected) => location.href === expected,
        });
        const current = await chrome.tabs.get(tabId);
        if (!pinned?.result || current.pendingUrl || current.url !== done) return;
        const issues = Array.isArray(payload.issues)
            ? payload.issues.filter((issue) => typeof issue === 'string').slice(0, 5)
            : [];
        if (
            Array.isArray(payload.docs) &&
            payload.docs.length > 0 &&
            payload.docs.length <= 5 &&
            payload.docs.every(
                (doc) =>
                    typeof doc.label === 'string' &&
                    typeof doc.text === 'string' &&
                    doc.text.length <= 1024 * 1024 &&
                    Number.isSafeInteger(doc.length) &&
                    doc.length > 0
            )
        ) {
            report({ sessionId, docs: payload.docs, issues });
        } else {
            report(
                issues.length ? issues.join('；') : payload.error || '已取消 Google Drive 选件。'
            );
        }
        await chrome.windows.update(owner.id, { focused: true }).catch(() => {});
        await chrome.scripting
            .executeScript({
                target: { tabId, documentIds: [pinned.documentId] },
                args: [done],
                func: (expected) => {
                    if (location.href === expected) window.close();
                },
            })
            .catch(() => {});
        return;
    }
    report('本次 Google Drive 选件已超时。');
}
