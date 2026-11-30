// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ChatController } from './chat.js';

vi.mock('../render/clipboard.js', () => ({
    copyToClipboard: vi.fn(),
}));

vi.mock('../core/i18n.js', () => ({
    t: (key) => key,
}));

function setScrollMetrics(element, { scrollHeight, clientHeight, scrollTop }) {
    Object.defineProperty(element, 'scrollHeight', {
        configurable: true,
        value: scrollHeight,
    });
    Object.defineProperty(element, 'clientHeight', {
        configurable: true,
        value: clientHeight,
    });
    Object.defineProperty(element, 'scrollTop', {
        configurable: true,
        writable: true,
        value: scrollTop,
    });
}

function createController() {
    const historyDiv = document.createElement('div');
    historyDiv.scrollTo = vi.fn(({ top }) => {
        historyDiv.scrollTop = top;
    });

    const controller = new ChatController({
        historyDiv,
        inputFn: document.createElement('textarea'),
        sendBtn: document.createElement('button'),
        statusDiv: document.createElement('div'),
    });

    return { controller, historyDiv };
}

describe('ChatController footer spacing', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        document.documentElement.style.removeProperty('--footer-height');
        document.body.innerHTML = '<div class="footer"></div>';
    });

    it('publishes the measured footer height for chat-history padding', () => {
        const footer = document.querySelector('.footer');
        footer.getBoundingClientRect = vi.fn(() => ({ height: 298.2 }));

        const { controller } = createController();
        controller.updateFooterOffset();

        expect(document.documentElement.style.getPropertyValue('--footer-height')).toBe('299px');
    });

    it('defers observer layout writes and skips repeated offsets', () => {
        const footer = document.querySelector('.footer');
        const measure = vi.spyOn(footer, 'getBoundingClientRect').mockReturnValue({ height: 120 });
        const callbacks = new Map();
        vi.stubGlobal(
            'ResizeObserver',
            class {
                constructor(callback) {
                    this.callback = callback;
                }
                observe(element) {
                    callbacks.set(element, this.callback);
                }
            }
        );
        const frame = vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(1);
        const setProperty = vi.spyOn(document.documentElement.style, 'setProperty');
        try {
            createController();
            setProperty.mockClear();
            measure.mockReturnValue({ height: 121.2 });
            callbacks.get(footer)();
            callbacks.get(footer)();
            expect(setProperty).not.toHaveBeenCalled();
            expect(frame).toHaveBeenCalledTimes(1);
            frame.mock.calls[0][0]();
            expect(setProperty).toHaveBeenCalledWith('--footer-height', '122px');
            setProperty.mockClear();
            callbacks.get(footer)();
            frame.mock.calls[1][0]();
            expect(setProperty).not.toHaveBeenCalled();
        } finally {
            setProperty.mockRestore();
            frame.mockRestore();
            vi.unstubAllGlobals();
        }
    });

    it('clears drafts without focusing the sandbox until the user interacts', () => {
        const { controller } = createController();
        const focus = vi.spyOn(controller.inputFn, 'focus');
        const activation = { isActive: false };
        Object.defineProperty(navigator, 'userActivation', {
            configurable: true,
            value: activation,
        });
        try {
            controller.inputFn.value = 'draft';
            controller.resetInput();
            expect(controller.inputFn.value).toBe('');
            expect(focus).not.toHaveBeenCalled();
            activation.isActive = true;
            controller.resetInput();
            expect(focus).toHaveBeenCalledTimes(1);
        } finally {
            Reflect.deleteProperty(navigator, 'userActivation');
        }
    });
});

describe('ChatController send enablement', () => {
    beforeEach(() => {
        document.body.innerHTML = '';
    });

    it('marks empty send as is-empty while keeping the button clickable', () => {
        const sendBtn = document.createElement('button');
        const inputFn = document.createElement('textarea');
        const controller = new ChatController({
            historyDiv: document.createElement('div'),
            inputFn,
            sendBtn,
            statusDiv: document.createElement('div'),
        });

        // Empty state stays enabled so click can show feedback (is-empty / aria-disabled).
        expect(sendBtn.disabled).toBe(false);
        expect(sendBtn.classList.contains('is-empty')).toBe(true);
        expect(sendBtn.getAttribute('aria-disabled')).toBe('true');

        inputFn.value = 'hello';
        inputFn.dispatchEvent(new Event('input'));
        expect(sendBtn.disabled).toBe(false);
        expect(sendBtn.classList.contains('is-empty')).toBe(false);
        expect(sendBtn.getAttribute('aria-disabled')).toBe('false');

        inputFn.value = '   ';
        inputFn.dispatchEvent(new Event('input'));
        expect(sendBtn.classList.contains('is-empty')).toBe(true);
        expect(sendBtn.getAttribute('aria-disabled')).toBe('true');

        controller.setHasAttachments(true);
        expect(sendBtn.classList.contains('is-empty')).toBe(false);
        expect(sendBtn.getAttribute('aria-disabled')).toBe('false');

        controller.setLoading(true);
        expect(sendBtn.disabled).toBe(false);
        expect(sendBtn.classList.contains('generating')).toBe(true);

        controller.setLoading(false);
        expect(sendBtn.classList.contains('generating')).toBe(false);
        expect(sendBtn.disabled).toBe(false);
        expect(sendBtn.classList.contains('is-empty')).toBe(false);

        controller.setHasAttachments(false);
        expect(sendBtn.classList.contains('is-empty')).toBe(true);
        expect(sendBtn.getAttribute('aria-disabled')).toBe('true');
        expect(sendBtn.disabled).toBe(false);
    });
});

describe('ChatController streaming scroll following', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.useFakeTimers();
        vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
            callback();
            return 1;
        });
    });

    it('keeps following the bottom while streamed content grows', () => {
        const { controller, historyDiv } = createController();
        setScrollMetrics(historyDiv, {
            scrollHeight: 1000,
            clientHeight: 400,
            scrollTop: 600,
        });

        controller.handleHistoryScroll();
        setScrollMetrics(historyDiv, {
            scrollHeight: 1300,
            clientHeight: 400,
            scrollTop: 600,
        });
        controller.followStreamingContent();

        expect(historyDiv.scrollTo).toHaveBeenCalledWith({
            top: 1300,
            behavior: 'instant',
        });
    });

    it('stops following when the user scrolls away from the bottom', () => {
        const { controller, historyDiv } = createController();
        setScrollMetrics(historyDiv, {
            scrollHeight: 1000,
            clientHeight: 400,
            scrollTop: 300,
        });

        controller.handleHistoryScroll();
        setScrollMetrics(historyDiv, {
            scrollHeight: 1300,
            clientHeight: 400,
            scrollTop: 300,
        });
        controller.followStreamingContent();

        expect(historyDiv.scrollTo).not.toHaveBeenCalled();
    });

    it('releases artifact resources when clearing history', () => {
        const { controller, historyDiv } = createController();
        const artifact = document.createElement('div');
        artifact.setAttribute('data-live-artifact-enhanced', 'true');
        const cleanup = vi.fn();
        artifact.__liveArtifactCleanup = cleanup;
        historyDiv.appendChild(artifact);

        controller.clear();

        expect(cleanup).toHaveBeenCalledTimes(1);
        expect(historyDiv.innerHTML).toBe('');
    });
});
