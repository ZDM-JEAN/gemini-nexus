import { FIXTURE_ORIGIN, readBoundedResponse, sendMockTurn } from './drive_preview_payload.js';

const sources = [
    ['page', '/pages/a', '演示网页 A'],
    ['page', '/pages/b', '演示网页 B'],
    ['page', '/pages/c', '演示网页 C'],
    ['doc', 'TEST-DOC-A', '模拟 Google 文档 A'],
    ['doc', 'TEST-DOC-B', '模拟 Google 文档 B'],
];
const el = (tag, text) => {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    return node;
};
async function readFixture(kind, id) {
    if (!sources.some((source) => source[0] === kind && source[1] === id))
        throw new Error('无效的演示来源。');
    if (kind === 'page') {
        const [tab] = await chrome.tabs.query({ url: FIXTURE_ORIGIN + id });
        if (!tab?.id || tab.url !== FIXTURE_ORIGIN + id)
            throw new Error('请先打开所选的演示网页。');
        const pinnedUrl = tab.url;
        const [read] = await chrome.scripting.executeScript({
            target: { tabId: tab.id },
            func: (expected) =>
                location.href === expected ? document.querySelector('main')?.textContent || '' : '',
            args: [pinnedUrl],
        });
        const confirmed = await chrome.tabs.get(tab.id);
        if (confirmed.url !== pinnedUrl || !read?.result)
            throw new Error('演示网页已变化或无法读取。');
        return { id, text: read.result };
    }
    const response = await fetch(`${FIXTURE_ORIGIN}/mock/docs/${id}`, {
        cache: 'no-store',
        credentials: 'omit',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
        signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw new Error('无法读取模拟文档。');
    const mime = response.headers.get('content-type') || '';
    if (!mime.startsWith('text/plain')) throw new Error('模拟文档格式不正确。');
    return { id, text: await readBoundedResponse(response) };
}

export function initDrivePreview() {
    const opener = el('button', 'Drive 演示');
    opener.id = 'drive-preview-open';
    opener.type = 'button';
    const modal = el('dialog');
    modal.id = 'drive-preview-dialog';
    const heading = el('h2', '网页与 Drive 文档：本机演示');
    const description = el(
        'p',
        '只使用 127.0.0.1 的虚构网页和模拟 Google Docs，不连接 Google Drive 或真实 DeepSeek，不保存文档、问题或答复。'
    );
    const fixtures = el('button', '打开 3 张测试网页');
    fixtures.type = 'button';
    fixtures.id = 'drive-preview-open-fixtures';
    const pages = el('fieldset');
    pages.append(el('legend', '添加网页'));
    const pickDocs = el('button', '从模拟 Google Picker 选文件');
    pickDocs.id = 'drive-preview-pick-docs';
    pickDocs.type = 'button';
    const takeDocs = el('button', '导入刚才的选择');
    takeDocs.id = 'drive-preview-import-docs';
    takeDocs.type = 'button';
    takeDocs.disabled = true;
    const realPicker = el('button', '打开 Google 官方授权检查（不发给模型）');
    realPicker.id = 'drive-preview-real-picker';
    realPicker.type = 'button';
    const docs = el('fieldset');
    docs.append(el('legend', '从 Google Drive 添加（模拟）'));
    const selections = [];
    for (const [kind, id, title] of sources) {
        const checkbox = el('input');
        checkbox.type = 'checkbox';
        checkbox.id = 'drive-preview-source-' + id.split('/').at(-1);
        const label = el('label');
        label.append(checkbox, document.createTextNode(title));
        (kind === 'page' ? pages : docs).append(label);
        if (kind === 'doc') checkbox.disabled = true;
        selections.push({ kind, id, checkbox });
    }
    const questionLabel = el('label', '提问');
    const question = el('textarea');
    question.id = 'drive-preview-question';
    question.maxLength = 2000;
    question.rows = 3;
    questionLabel.append(question);
    const consentLabel = el('label');
    const consent = el('input');
    consent.id = 'drive-preview-consent';
    consent.type = 'checkbox';
    consentLabel.append(
        consent,
        document.createTextNode('我确认将本轮选中的演示正文发送到本机模拟接口。')
    );
    const send = el('button', '发送本机演示');
    send.type = 'button';
    send.id = 'drive-preview-send';
    const close = el('button', '关闭');
    close.type = 'button';
    const output = el('pre');
    output.id = 'drive-preview-output';
    output.setAttribute('role', 'status');
    modal.append(
        heading,
        description,
        fixtures,
        pages,
        pickDocs,
        takeDocs,
        docs,
        realPicker,
        questionLabel,
        consentLabel,
        send,
        close,
        output
    );
    document.body.append(opener, modal);
    opener.addEventListener('click', () => modal.showModal());
    close.addEventListener('click', () => modal.close());
    let generation = 0;
    let picker = null;
    const docOptions = selections.filter(({ kind }) => kind === 'doc');
    const previousPicker = () => {
        picker = null;
        takeDocs.disabled = true;
    };
    const removeDocSelection = () => {
        for (const { checkbox } of docOptions) {
            checkbox.checked = false;
            checkbox.disabled = true;
        }
        consent.checked = false;
    };
    realPicker.addEventListener('click', async () => {
        try {
            await chrome.tabs.create({ url: 'http://127.0.0.1:18762/oauth/' });
            output.textContent =
                '正式 Google 检查在独立标签页；没有启动本地授权检查程序时会打不开。文档不会回传或发给模型。';
        } catch {
            output.textContent = '无法打开本地 Google 检查页面。';
        }
    });
    pickDocs.addEventListener('click', async () => {
        previousPicker();
        removeDocSelection();
        const attempt = ++generation;
        pickDocs.disabled = true;
        const url = FIXTURE_ORIGIN + '/mock/picker/#' + crypto.randomUUID();
        try {
            const tab = await chrome.tabs.create({ url, active: true });
            if (!Number.isInteger(tab.id)) throw new Error('missing tab');
            if (attempt !== generation || !modal.open) {
                return;
            }
            picker = { tabId: tab.id, url };
            takeDocs.disabled = false;
            output.textContent = '在新标签页确定选择，再回来点击「导入刚才的选择」。';
        } catch {
            if (attempt === generation) output.textContent = '模拟选件窗口未打开。';
        } finally {
            if (attempt === generation) pickDocs.disabled = false;
        }
    });
    takeDocs.addEventListener('click', async () => {
        if (!picker) return;
        const expected = picker;
        const attempt = generation;
        takeDocs.disabled = true;
        try {
            const tab = await chrome.tabs.get(expected.tabId);
            if (tab.pendingUrl || tab.url !== expected.url) throw new Error('invalid tab');
            const [result] = await chrome.scripting.executeScript({
                target: { tabId: expected.tabId },
                args: [expected.url],
                func: (pinned) => {
                    if (location.href !== pinned) return '';
                    const receipt = document.querySelector('form[data-nexus-picker-ready]');
                    const code = receipt?.getAttribute('data-nexus-picker-ready') || '';
                    receipt?.removeAttribute('data-nexus-picker-ready');
                    return code;
                },
            });
            if (attempt !== generation || picker !== expected || !modal.open) return;
            const current = await chrome.tabs.get(expected.tabId);
            if (current.pendingUrl || current.url !== expected.url)
                throw new Error('navigation changed');
            const code = result?.result;
            if (!/^(?:A|B|AB)$/.test(code || '')) {
                output.textContent = '模拟选择尚未确认，请先在新标签页点击确定。';
                return;
            }
            if (attempt !== generation || picker !== expected || !modal.open) return;
            // Close only from the document that provided the receipt. A tab ID survives navigation.
            const [completed] = await chrome.scripting.executeScript({
                target: { tabId: expected.tabId, documentIds: [result.documentId] },
                args: [expected.url],
                func: (url) => {
                    if (location.href !== url) return false;
                    window.close();
                    return true;
                },
            });
            if (!completed?.result) throw new Error('picker changed');
            if (attempt !== generation || picker !== expected || !modal.open) return;
            for (const { id, checkbox } of docOptions) {
                checkbox.checked = code.includes(id.at(-1));
                checkbox.disabled = !checkbox.checked;
            }
            consent.checked = false;
            previousPicker();
            output.textContent = '已导入模拟文件。可取消不想发送的项目；发送前需再次确认。';
        } catch {
            if (attempt === generation && picker === expected) {
                previousPicker();
                output.textContent = '模拟选择页已关闭或离开，未导入任何文件。请重新选择。';
            }
        } finally {
            if (attempt === generation && picker === expected) takeDocs.disabled = false;
        }
    });
    modal.addEventListener('close', () => {
        generation += 1;
        previousPicker();
        pickDocs.disabled = false;
        question.value = '';
        consent.checked = false;
        for (const { checkbox } of selections) checkbox.checked = false;
        output.textContent = '';
        for (const control of [
            ...selections.map(({ checkbox }) => checkbox),
            question,
            consent,
            send,
        ])
            control.disabled = false;
        removeDocSelection();
    });
    fixtures.addEventListener('click', async () => {
        try {
            for (const [kind, id] of sources) {
                if (kind !== 'page') continue;
                const url = FIXTURE_ORIGIN + id;
                if (!(await chrome.tabs.query({ url })).length)
                    await chrome.tabs.create({ url, active: false });
            }
        } catch {
            output.textContent = '无法打开演示网页。';
        }
    });
    for (const { checkbox } of selections)
        checkbox.addEventListener('change', () => {
            consent.checked = false;
        });
    send.addEventListener('click', async () => {
        const attempt = ++generation;
        const show = (value) => {
            if (attempt === generation && modal.open) output.textContent = value;
        };
        const controls = [
            ...selections.map(({ checkbox }) => checkbox),
            pickDocs,
            takeDocs,
            question,
            consent,
            send,
        ];
        const prior = controls.map((control) => control.disabled);
        try {
            const selected = selections.filter(({ checkbox }) => checkbox.checked);
            if (!consent.checked) throw new Error('请先确认仅发送到本机模拟接口。');
            const userQuestion = question.value.trim();
            if (!userQuestion) throw new Error('请填写问题。');
            if (!selected.some((s) => s.kind === 'page'))
                throw new Error('请至少选择一个演示网页。');
            for (const control of controls) control.disabled = true;
            show('正在读取本轮选中的演示来源…');
            const readStart = performance.now();
            const stage = await Promise.all(
                selected.map(async ({ kind, id }) => ({ kind, value: await readFixture(kind, id) }))
            );
            performance.clearMeasures('drive-preview-read');
            performance.measure('drive-preview-read', { start: readStart, end: performance.now() });
            if (attempt !== generation || !modal.open) return;
            show(
                await sendMockTurn({
                    pages: stage.filter((s) => s.kind === 'page').map((s) => s.value),
                    documents: stage.filter((s) => s.kind === 'doc').map((s) => s.value),
                    question: userQuestion,
                    consent: true,
                })
            );
        } catch (error) {
            show(error.message || '本机演示未完成，请确认模拟服务正在运行。');
        } finally {
            if (attempt === generation) {
                consent.checked = false;
                controls.forEach((control, index) => {
                    control.disabled = prior[index];
                });
            }
        }
    });
}
