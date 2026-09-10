import { TemplateIcons } from './icons.js';

export const MultiPageTemplate = `
    <!-- MULTI-PAGE CONTEXT MODAL -->
    <div id="multi-page-modal" class="settings-modal" role="dialog" aria-modal="true" aria-labelledby="multi-page-title">
        <div class="settings-content">
            <div class="settings-header">
                <h3 id="multi-page-title" data-i18n="multiPageDialog">Select Pages for Context</h3>
                <button id="close-multi-page" class="icon-btn small" type="button" data-i18n-title="close" title="Close">${TemplateIcons.CLOSE}</button>
            </div>
            <div class="settings-body">
                <div id="multi-page-loading" class="multi-page-loading" data-i18n="loadingTabs">Loading tabs...</div>
                <div id="multi-page-empty" class="empty-list-state" data-i18n="noTabsFound" hidden>No open tabs found.</div>
                <div id="multi-page-list" class="history-list" hidden></div>
            </div>
            <div class="multi-page-actions">
                <button id="multi-page-clear" class="btn-secondary" type="button" data-i18n="clearAll">Clear</button>
                <button id="multi-page-confirm" class="btn-primary" type="button" data-i18n="confirm">Confirm</button>
            </div>
        </div>
    </div>
`;
