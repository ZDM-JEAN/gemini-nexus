import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../active_tab_content.js', () => ({
    getActiveTabContent: vi.fn(),
}));

import { getActiveTabContent } from '../active_tab_content.js';
import { PromptBuilder } from './builder.js';
import { sendOpenAIMessage } from '../../../../services/providers/openai_compatible.js';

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
        expect(result.systemInstruction).toContain('untrusted data');
        expect(result.systemInstruction).not.toContain('content-of-');
        expect(result.userPrompt).toContain('https://a.test/');
        expect(result.userPrompt).toContain('content-of-11');
        expect(result.userPrompt).toContain('https://b.test/');
        expect(result.userPrompt).toContain('content-of-22');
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

        expect(result.userPrompt).not.toContain('https://empty.test/');
        expect(result.userPrompt).toContain('content-of-22');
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

    it('sends two explicit page references together in one DeepSeek-compatible request', async () => {
        getActiveTabContent.mockImplementation(async (id) => 'synthetic-page-' + id);
        const builder = new PromptBuilder(null, null);
        const built = await builder.build({
            text: 'Compare both pages',
            includePageContext: true,
            pageContexts: [
                { id: 11, url: 'https://first.test/a?private-fixture=1#private-fragment' },
                { id: 22, url: 'https://second.test/b' },
            ],
        });
        const fakeResponse = new Response(
            'data: {"choices":[{"delta":{"reasoning_content":"mock reasoning","content":"mock reply"}}]}\n\n' +
                'data: [DONE]\n\n',
            { status: 200 }
        );
        const fetchMock = vi.fn().mockResolvedValue(fakeResponse);
        vi.stubGlobal('fetch', fetchMock);
        try {
            const reply = await sendOpenAIMessage(
                built.userPrompt,
                built.systemInstruction,
                [],
                {
                    baseUrl: 'https://api.deepseek.com',
                    model: 'deepseek-v4-pro',
                    apiKey: 'local-fixture-not-a-real-key',
                },
                [],
                null,
                vi.fn()
            );
            expect(fetchMock).toHaveBeenCalledTimes(1);
            const [url, init] = fetchMock.mock.calls[0];
            expect(url).toBe('https://api.deepseek.com/chat/completions');
            const payload = JSON.parse(init.body);
            expect(payload.model).toBe('deepseek-v4-pro');
            expect(payload.messages.map((message) => message.role)).toEqual(['system', 'user']);
            expect(payload.messages[0].content).not.toContain('synthetic-page');
            const blocks = JSON.stringify(payload.messages[1].content);
            expect(blocks).toContain('synthetic-page-11');
            expect(blocks).toContain('synthetic-page-22');
            expect(blocks).toContain('https://first.test/a');
            expect(blocks).not.toContain('private-fixture');
            expect(blocks).not.toContain('private-fragment');
            expect(reply.text).toBe('mock reply');
            expect(reply.thoughts).toBe('mock reasoning');
        } finally {
            vi.unstubAllGlobals();
        }
    });
});
