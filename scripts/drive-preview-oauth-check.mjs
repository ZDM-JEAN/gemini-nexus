import assert from 'node:assert/strict';
import { exportSelectedSizes } from './drive-oauth-preview/export-check.mjs';
let calls = 0;
const id = 'synthetic-file-A';
const mock = async (url, init) => {
    calls++;
    assert.equal(
        url,
        'https://www.googleapis.com/drive/v3/files/' + id + '/export?mimeType=text%2Fplain'
    );
    assert.equal(init.method, 'GET');
    assert.equal(init.redirect, 'error');
    assert.equal(init.credentials, 'omit');
    assert.deepEqual(init.headers, { Authorization: 'Bearer private-test-token' });
    return new Response('test', { headers: { 'Content-Type': 'text/plain' } });
};
assert.deepEqual(await exportSelectedSizes([id], 'private-test-token', mock), [
    { ok: true, size: 4 },
]);
assert.equal(calls, 1);
await assert.rejects(exportSelectedSizes([id, id], 'private-test-token', mock));
await assert.rejects(exportSelectedSizes(['../elsewhere'], 'private-test-token', mock));
await assert.rejects(exportSelectedSizes([id], '', mock));
assert.deepEqual(
    await exportSelectedSizes(
        [id],
        'private-test-token',
        () => new Response('secret diagnostic', { status: 403 })
    ),
    [{ ok: false }]
);
assert.deepEqual(
    await exportSelectedSizes(
        [id],
        'private-test-token',
        () =>
            new Response('x'.repeat(1024 * 1024 + 1), { headers: { 'Content-Type': 'text/plain' } })
    ),
    [{ ok: false }]
);
console.log('6 OAuth helper contract checks passed; mocked GET only, no file body returned.');
