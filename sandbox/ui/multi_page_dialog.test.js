// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../shared/messaging/index.js', () => ({
    sendToBackground: vi.fn(),
}));

import { sendToBackground } from '../../shared/messaging/index.js';
import { MultiPageDialog } from './multi_page_dialog.js';

function setupDom() {
    document.body.innerHTML = `
        <div id="multi-page-modal" class="settings-modal">
            <div id="multi-page-loading"></div>
            <div id="multi-page-empty" hidden></div>
            <div id="multi-page-list" hidden></div>
            <button id="multi-page-clear"></button>
            <button id="multi-page-confirm"></button>
            <button id="close-multi-page"></button>
        </div>
    `;
}

function makeApp(initialContexts = []) {
    return {
        contexts: initialContexts,
        getPageContexts() {
            return this.contexts;
        },
        setPageContexts(next) {
            this.contexts = next;
        },
    };
}

function rows() {
    return Array.from(document.querySelectorAll('#multi-page-list .multi-page-item'));
}

describe('MultiPageDialog', () => {
    beforeEach(() => {
        setupDom();
        sendToBackground.mockClear();
    });

    it('reveals the modal, restores selection, and requests tabs from the multipage source', () => {
        const app = makeApp([{ id: 7, url: 'https://x.test/', title: 'X' }]);
        const dialog = new MultiPageDialog(app);

        dialog.open();

        expect(document.getElementById('multi-page-modal').classList.contains('visible')).toBe(
            true
        );
        expect(document.getElementById('multi-page-loading').hidden).toBe(false);
        expect(sendToBackground).toHaveBeenCalledWith({
            action: 'GET_OPEN_TABS',
            source: 'multipage',
        });

        dialog.updateTabs([
            { id: 7, url: 'https://x.test/', title: 'X' },
            { id: 8, url: 'https://y.test/', title: 'Y' },
        ]);
        expect(rows()).toHaveLength(2);
        expect(rows()[0].classList.contains('selected')).toBe(true);
        expect(rows()[1].classList.contains('selected')).toBe(false);
    });

    it('shows the empty state when no tabs are open', () => {
        const dialog = new MultiPageDialog(makeApp());

        dialog.updateTabs([]);

        expect(document.getElementById('multi-page-empty').hidden).toBe(false);
        expect(document.getElementById('multi-page-list').hidden).toBe(true);
    });

    it('toggles selection on click and saves the chosen contexts on confirm', () => {
        const app = makeApp();
        const dialog = new MultiPageDialog(app);
        dialog.open();
        dialog.updateTabs([
            { id: 1, url: 'https://a.test/', title: 'A' },
            { id: 2, url: 'https://b.test/', title: 'B', favIconUrl: 'https://b.test/f.ico' },
        ]);

        rows()[1].click();
        dialog.saveAndClose();

        expect(app.contexts).toEqual([
            { id: 2, url: 'https://b.test/', title: 'B', favIconUrl: 'https://b.test/f.ico' },
        ]);
        expect(document.getElementById('multi-page-modal').classList.contains('visible')).toBe(
            false
        );
    });

    it('clears both the dialog selection and the app page contexts', () => {
        const app = makeApp([{ id: 3, url: 'https://c.test/', title: 'C' }]);
        const dialog = new MultiPageDialog(app);
        dialog.open();
        dialog.updateTabs([{ id: 3, url: 'https://c.test/', title: 'C' }]);

        dialog.clearAll();

        expect(app.contexts).toEqual([]);
        expect(
            document.querySelectorAll('#multi-page-list .multi-page-item.selected')
        ).toHaveLength(0);
    });
});
