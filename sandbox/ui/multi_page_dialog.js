import { sendToBackground } from '../../shared/messaging/index.js';
import { TemplateIcons } from './templates/icons.js';

/**
 * Multi-select tab dialog. Selected tabs are passed to the app controller as
 * page contexts and injected into the prompt by the background PromptBuilder.
 */
export class MultiPageDialog {
    constructor(appController) {
        this.app = appController;
        this.modal = null;
        this.listEl = null;
        this.loadingEl = null;
        this.emptyEl = null;
        this.confirmBtn = null;
        this.clearBtn = null;
        this.closeBtn = null;
        this.openTabs = [];
        this.selectedTabIds = new Set();

        this.queryElements();
        this.bindEvents();
    }

    queryElements() {
        this.modal = document.getElementById('multi-page-modal');
        this.listEl = document.getElementById('multi-page-list');
        this.loadingEl = document.getElementById('multi-page-loading');
        this.emptyEl = document.getElementById('multi-page-empty');
        this.confirmBtn = document.getElementById('multi-page-confirm');
        this.clearBtn = document.getElementById('multi-page-clear');
        this.closeBtn = document.getElementById('close-multi-page');
    }

    bindEvents() {
        if (this.closeBtn) this.closeBtn.addEventListener('click', () => this.close());
        if (this.confirmBtn) this.confirmBtn.addEventListener('click', () => this.saveAndClose());
        if (this.clearBtn) this.clearBtn.addEventListener('click', () => this.clearAll());
        if (this.modal) {
            this.modal.addEventListener('click', (event) => {
                if (event.target === this.modal) this.close();
            });
        }
        document.addEventListener('keydown', (event) => {
            if (event.key === 'Escape' && this.isOpen()) this.close();
        });
    }

    isOpen() {
        return !!this.modal && this.modal.classList.contains('visible');
    }

    open() {
        if (!this.modal) return;
        const contexts = this.app.getPageContexts ? this.app.getPageContexts() : [];
        this.selectedTabIds = new Set(contexts.map((context) => context.id));
        this.showState('loading');
        this.modal.classList.add('visible');
        sendToBackground({ action: 'GET_OPEN_TABS', source: 'multipage' });
    }

    close() {
        if (this.modal) this.modal.classList.remove('visible');
    }

    updateTabs(tabs) {
        this.openTabs = Array.isArray(tabs) ? tabs : [];
        this.renderList();
    }

    showState(state) {
        if (this.loadingEl) this.loadingEl.hidden = state !== 'loading';
        if (this.emptyEl) this.emptyEl.hidden = state !== 'empty';
        if (this.listEl) this.listEl.hidden = state !== 'list';
    }

    renderList() {
        if (!this.listEl) return;
        if (this.openTabs.length === 0) {
            this.showState('empty');
            return;
        }
        this.showState('list');
        this.listEl.innerHTML = '';

        this.openTabs.forEach((tab) => {
            const isSelected = this.selectedTabIds.has(tab.id);

            const row = document.createElement('div');
            row.className = `history-item browser-tab-item multi-page-item${isSelected ? ' selected' : ''}`;
            row.setAttribute('role', 'checkbox');
            row.setAttribute('aria-checked', String(isSelected));
            row.tabIndex = 0;

            const icon = document.createElement('img');
            icon.src = tab.favIconUrl || '';
            icon.className = 'browser-tab-favicon';
            icon.onerror = () => {
                icon.hidden = true;
            };

            const copy = document.createElement('div');
            copy.className = 'browser-tab-copy';
            const title = document.createElement('span');
            title.className = 'history-title';
            title.textContent = tab.title || tab.url;
            const meta = document.createElement('span');
            meta.className = 'browser-tab-meta';
            meta.textContent = this.formatTabMeta(tab);
            copy.appendChild(title);
            copy.appendChild(meta);

            const indicator = document.createElement('span');
            indicator.className = 'multi-page-check';
            if (isSelected) indicator.innerHTML = TemplateIcons.CHECK;

            row.appendChild(icon);
            row.appendChild(copy);
            row.appendChild(indicator);

            const toggle = () => this.toggleTab(tab.id);
            row.addEventListener('click', toggle);
            row.addEventListener('keydown', (event) => {
                if (event.key !== 'Enter' && event.key !== ' ') return;
                event.preventDefault();
                toggle();
            });

            this.listEl.appendChild(row);
        });
    }

    toggleTab(tabId) {
        if (this.selectedTabIds.has(tabId)) {
            this.selectedTabIds.delete(tabId);
        } else {
            this.selectedTabIds.add(tabId);
        }
        this.renderList();
    }

    clearAll() {
        this.selectedTabIds.clear();
        if (this.app.setPageContexts) this.app.setPageContexts([]);
        this.renderList();
    }

    saveAndClose() {
        const selected = this.openTabs
            .filter((tab) => this.selectedTabIds.has(tab.id))
            .map((tab) => ({
                id: tab.id,
                url: tab.url,
                title: tab.title,
                favIconUrl: tab.favIconUrl,
            }));
        if (this.app.setPageContexts) this.app.setPageContexts(selected);
        this.close();
    }

    formatTabMeta(tab) {
        const url = tab?.url || '';
        try {
            return new URL(url).hostname || url;
        } catch {
            return url;
        }
    }
}
