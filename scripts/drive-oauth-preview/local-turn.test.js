// @vitest-environment jsdom
import page from './index.html?raw';
import { expect, it, vi } from 'vitest';
import { openLocalTurn } from './local-turn.mjs';
import { exportSelectedExcerpts } from './export-check.mjs';

it('previews exact text, requires fresh consent, drops cancelled sources and the previous reply', async () => {
    document.documentElement.innerHTML = page;
    const fetcher = vi
        .spyOn(globalThis, 'fetch')
        .mockImplementation(
            async () =>
                new Response(
                    'data: {"choices":[{"delta":{"reasoning_content":"thinking"}}]}\n\ndata: {"choices":[{"delta":{"content":"PRIVATE-REPLY"}}]}\n\ndata: [DONE]\n\n',
                    { headers: { 'content-type': 'text/event-stream' } }
                )
        );
    const byId = (id) => document.getElementById(id);
    const close = openLocalTurn('offline-model', [
        { label: 'A', text: 'CHECK-A', length: 7 },
        { label: 'B', text: 'CHECK-B', length: 17 },
    ]);
    try {
        byId('question').value = 'Compare';
        byId('question').dispatchEvent(new Event('input'));
        expect(byId('sources').textContent).toContain('7 / 17');
        byId('send').click();
        expect(fetcher).not.toHaveBeenCalled();
        for (const round of [1, 2]) {
            if (round === 2) byId('sources').querySelectorAll('input')[1].click();
            byId('confirm').click();
            byId('send').click();
            await vi.waitFor(() => expect(byId('answer').textContent).toBe('PRIVATE-REPLY'));
            const [url, init] = fetcher.mock.calls.at(-1);
            expect(url).toBe('http://127.0.0.1:8080/v1/chat/completions');
            const payload = JSON.parse(init.body);
            expect(payload.stream).toBe(true);
            expect(byId('latency').textContent).toMatch(/首个正文字符/);
            expect(payload.messages).toEqual([
                { role: 'user', content: byId('scope').textContent },
            ]);
            expect(init.body).not.toContain('PRIVATE-REPLY');
            expect(init.body.includes('CHECK-B')).toBe(round === 1);
            expect(byId('send').disabled).toBe(true);
        }
        expect(fetcher).toHaveBeenCalledTimes(2);
    } finally {
        close();
        fetcher.mockRestore();
    }
    expect(byId('scope').textContent).toBe('');
    expect(byId('joint').hidden).toBe(true);
});

it('allocates the same excerpt limit per file and counts complete Unicode characters', async () => {
    const text = '🌱'.repeat(4002);
    const reports = await exportSelectedExcerpts(
        ['synthetic-doc-A', 'synthetic-doc-B'],
        'synthetic-token',
        async (url) =>
            new Response(url.includes('doc-A') ? text : 'CHECK-B', {
                headers: { 'content-type': 'text/plain' },
            })
    );
    expect(reports[0]).toMatchObject({ ok: true, length: 4002, text: '🌱'.repeat(4000) });
    expect(reports[1]).toMatchObject({ ok: true, length: 7, text: 'CHECK-B' });
});
