import { fixtureDocuments, fixturePages } from '../sidepanel/core/drive_preview_fixtures.js';
import assert from 'node:assert/strict';
import { makeMockPayload, sendMockTurn } from '../sidepanel/core/drive_preview_payload.js';

const pageA = { id: '/pages/a', text: fixturePages.get('/pages/a') };
const pageB = { id: '/pages/b', text: fixturePages.get('/pages/b') };
const docA = { id: 'TEST-DOC-A', text: fixtureDocuments.get('TEST-DOC-A') };
const docB = { id: 'TEST-DOC-B', text: fixtureDocuments.get('TEST-DOC-B') };
const sample = {
    pages: [pageA, pageB],
    documents: [docA, docB],
    question: 'Compare',
    consent: true,
};

let calls = 0;
const endpointMock = async (url, options) => {
    calls++;
    assert.equal(url, 'http://127.0.0.1:18761/mock/v1/chat/completions');
    assert.equal(options.redirect, 'error');
    assert.equal(options.credentials, 'omit');
    assert.equal(options.cache, 'no-store');
    assert.equal(options.referrerPolicy, 'no-referrer');
    assert.deepEqual(options.headers, { 'Content-Type': 'application/json' });
    const payload = JSON.parse(options.body);
    assert.deepEqual(Object.keys(payload).sort(), ['messages', 'model', 'stream']);
    assert.equal(payload.messages.length, 1);
    const content = JSON.parse(payload.messages[0].content);
    assert.deepEqual(
        content.sources.map((x) => x.id),
        calls === 1
            ? ['/pages/a', '/pages/b', 'TEST-DOC-A', 'TEST-DOC-B']
            : ['/pages/a', 'TEST-DOC-A']
    );
    assert.equal(content.sources[0].text, pageA.text);
    assert.equal(content.sources.at(-1).text, calls === 1 ? docB.text : docA.text);
    return Response.json({ choices: [{ message: { content: 'neutral mock response' } }] });
};
assert.equal(await sendMockTurn(sample, endpointMock), 'neutral mock response');
assert.equal(
    await sendMockTurn({ ...sample, pages: [pageA], documents: [docA] }, endpointMock),
    'neutral mock response'
);
assert.equal(calls, 2);
await assert.rejects(sendMockTurn({ ...sample, consent: false }, endpointMock));
assert.throws(() => makeMockPayload({ ...sample, pages: [pageA, pageA] }));
assert.throws(() =>
    makeMockPayload({ ...sample, documents: [{ id: 'REAL_DRIVE_ID', text: 'do not send' }] })
);
assert.throws(() =>
    makeMockPayload({ ...sample, pages: [{ id: 'https://example.com', text: 'do not send' }] })
);
assert.throws(() =>
    makeMockPayload({ ...sample, documents: [{ ...docA, text: 'x'.repeat(16001) }] })
);
assert.equal(
    JSON.parse(makeMockPayload({ ...sample, documents: [] }).messages[0].content).sources.length,
    2
);
assert.throws(() => makeMockPayload({ ...sample, pages: [], documents: [] }));
await assert.rejects(sendMockTurn(sample, async () => ({ ok: false })));
assert.equal(calls, 2);
assert.throws(() =>
    makeMockPayload({ ...sample, documents: [{ ...docA, text: 'unexpected private text' }] })
);
await assert.rejects(sendMockTurn(sample, async () => new Response('x'.repeat(24001))));
console.log(
    '12 isolated payload checks passed; immutable loopback destination; no prior prompt history.'
);
