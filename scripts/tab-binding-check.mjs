import assert from 'node:assert/strict';
import { saveSidePanelSessionBinding as save } from '../sidepanel/core/bridge_storage.js';
import { StateManager } from '../sidepanel/core/state.js';

globalThis.window = { location: { href: 'https://example.test/' } };
const legacy = { 5: 'old-chat' };
const data = { geminiSidePanelSessionBindings: legacy };
globalThis.chrome = {
    runtime: {},
    storage: {
        session: {
            get(keys, cb) {
                const snapshot = structuredClone(data);
                queueMicrotask(() => cb(snapshot));
            },
            set(values) {
                Object.assign(data, values);
            },
        },
    },
};
const bindings = () => {
    const panel = new StateManager({});
    panel.sessionStorageData = structuredClone(data);
    return panel.getSessionBindings();
};
save({ tabId: 11, sessionId: 'first' });
save({ tabId: 22, sessionId: 'second' });
await Promise.resolve();
assert.equal(bindings()[11], 'first');
assert.equal(bindings()[22], 'second');
assert.equal(bindings()[5], 'old-chat');
save({ tabId: 5, sessionId: null });
save({ tabId: 22, sessionId: 'updated' });
await Promise.resolve();
assert.ok(!bindings()[5]);
assert.equal(bindings()[22], 'updated');
assert.deepEqual(data.geminiSidePanelSessionBindings, legacy);
console.log('Concurrent saves, interleaved unbind and legacy snapshot restore passed.');
