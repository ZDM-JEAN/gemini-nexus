import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../active_tab_content.js', () => ({
    getActiveTabContent: vi.fn(),
}));

import { getActiveTabContent } from '../active_tab_content.js';
import { PromptBuilder } from './builder.js';

describe('PromptBuilder', () => {
    beforeEach(() => {
        getActiveTabContent.mockReset();
    });

    it('preserves caller-provided system instructions', async () => {
        const builder = new PromptBuilder(null, null);

        const result = await builder.build({
            text: 'Make this visual',
            systemInstruction: '[Live Artifacts Inline Protocol - zh]\nReturn HTML.',
        });

        expect(result).toEqual({
            userPrompt: 'Make this visual',
            systemInstruction: expect.stringContaining(
                '[Live Artifacts Inline Protocol - zh]\nReturn HTML.'
            ),
        });
    });

    it('injects every selected page context labelled with its URL', async () => {
        getActiveTabContent.mockImplementation(async (id) => `content-of-${id}`);
        const builder = new PromptBuilder(null, null);

        const result = await builder.build({
            text: 'summarize',
            includePageContext: true,
            pageContexts: [
                { id: 11, url: 'https://a.test/', title: 'A' },
                { id: 22, url: 'https://b.test/', title: 'B' },
            ],
        });

        expect(getActiveTabContent).toHaveBeenCalledWith(11);
        expect(getActiveTabContent).toHaveBeenCalledWith(22);
        expect(result.systemInstruction).toContain(
            'Webpage Context (https://a.test/):\n```text\ncontent-of-11\n```'
        );
        expect(result.systemInstruction).toContain(
            'Webpage Context (https://b.test/):\n```text\ncontent-of-22\n```'
        );
    });

    it('skips contexts whose content could not be read', async () => {
        getActiveTabContent.mockImplementation(async (id) => (id === 11 ? '' : `content-of-${id}`));
        const builder = new PromptBuilder(null, null);

        const result = await builder.build({
            text: 'go',
            includePageContext: true,
            pageContexts: [
                { id: 11, url: 'https://empty.test/', title: 'Empty' },
                { id: 22, url: 'https://b.test/', title: 'B' },
            ],
        });

        expect(result.systemInstruction).not.toContain('https://empty.test/');
        expect(result.systemInstruction).toContain('content-of-22');
    });

    it('falls back to the locked/active tab when no page contexts are selected', async () => {
        getActiveTabContent.mockResolvedValue('single-page');
        const controlManager = { getTargetTabId: () => 42 };
        const builder = new PromptBuilder(controlManager, null);

        const result = await builder.build({
            text: 'go',
            includePageContext: true,
            pageContexts: [],
        });

        expect(getActiveTabContent).toHaveBeenCalledWith(42);
        expect(result.systemInstruction).toContain('Webpage Context (reference only');
        expect(result.systemInstruction).toContain('single-page');
    });
});
