import { copyFile, mkdir, writeFile } from 'node:fs/promises';

const destination = new URL('../artifacts/picker-component/', import.meta.url);
const sidepanel = new URL('sidepanel/', destination);
await mkdir(sidepanel, { recursive: true });
for (const file of ['drive_preview.js', 'drive_preview_payload.js', 'drive_preview_fixtures.js']) {
    await copyFile(new URL('../sidepanel/core/' + file, import.meta.url), new URL(file, sidepanel));
}
await writeFile(
    new URL('manifest.json', destination),
    JSON.stringify({
        manifest_version: 3,
        name: 'Gemini Nexus Picker Component Preview',
        version: '0.0.1',
        permissions: ['tabs', 'scripting', 'sidePanel'],
        host_permissions: ['http://127.0.0.1/*'],
        action: {},
        side_panel: { default_path: 'sidepanel/index.html' },
    })
);
await writeFile(
    new URL('index.html', sidepanel),
    '<meta charset="utf-8"><body><script type="module" src="entry.js"></script></body>'
);
await writeFile(
    new URL('entry.js', sidepanel),
    "import { initDrivePreview } from './drive_preview.js'; initDrivePreview();"
);
