import { getActiveTabContent } from './session/active_tab_content.js';
import { respondWithUiTask } from './ui_async.js';

async function getRequestTab(context, request, sender) {
    const targetTabId = context.getTargetSidePanelTabId(request, sender);
    if (Number.isInteger(targetTabId) && targetTabId > 0) {
        try {
            return await chrome.tabs.get(targetTabId);
        } catch {
            // 静默降级:目标 tab 已关闭时回退到 sender.tab 或活动 tab
        }
    }

    if (sender.tab?.id) return sender.tab;

    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    return tab || null;
}

export function handleGetActiveSelection(context, request, sender, sendResponse) {
    respondWithUiTask(
        sendResponse,
        async () => {
            const tab = await getRequestTab(context, request, sender);
            if (tab) {
                await sendSelectionResult(context, request, sender, tab.id);
                return;
            }
            await sendSelectionMessage(context, request, sender, '');
        },
        { errorLabel: 'Active selection lookup error' }
    );
}

export function handleCheckPageContext(context, request, sender, sendResponse) {
    respondWithUiTask(sendResponse, async () => {
        const tab = await getRequestTab(context, request, sender);
        const content = await getActiveTabContent(tab?.id || null);
        return {
            action: 'PAGE_CONTEXT_RESULT',
            length: content ? content.length : 0,
        };
    });
}

const PAGE_CONTEXT_WARNING_THRESHOLD = 120000;

export function handleCheckPageContextWarning(context, request, sender, sendResponse) {
    respondWithUiTask(sendResponse, async () => {
        const pageContexts = Array.isArray(request.pageContexts) ? request.pageContexts : [];
        const details = [];

        if (pageContexts.length > 0) {
            for (const ctx of pageContexts) {
                if (!ctx || !ctx.id) continue;
                const content = await getActiveTabContent(ctx.id);
                details.push({
                    id: ctx.id,
                    title: ctx.title || ctx.url || 'Page',
                    length: content ? content.length : 0,
                });
            }
        } else {
            const tab = await getRequestTab(context, request, sender);
            const content = await getActiveTabContent(tab?.id || null);
            details.push({ id: null, title: 'Current Page', length: content ? content.length : 0 });
        }

        const totalLength = details.reduce((sum, item) => sum + (item.length || 0), 0);
        return {
            action: 'PAGE_CONTEXT_WARNING',
            totalLength,
            warningThreshold: PAGE_CONTEXT_WARNING_THRESHOLD,
            details,
            overLimit: totalLength > PAGE_CONTEXT_WARNING_THRESHOLD,
        };
    });
}

async function sendSelectionResult(context, request, sender, tabId) {
    let selection = '';
    try {
        const response = await chrome.tabs.sendMessage(tabId, {
            action: 'GET_SELECTION',
        });
        selection = response ? response.selection : '';
    } catch {
        selection = '';
    }

    await sendSelectionMessage(
        context,
        request,
        sender,
        typeof selection === 'string' ? selection : ''
    );
}

async function sendSelectionMessage(context, request, sender, text) {
    await chrome.runtime.sendMessage({
        action: 'SELECTION_RESULT',
        tabId: context.getTargetSidePanelTabId(request, sender),
        text,
    });
}
