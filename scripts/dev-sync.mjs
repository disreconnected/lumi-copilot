// Dev loop: copy the freshly built dist/ into the extension Lumiverse has installed, so a change can be tested
// without pushing to GitHub. Afterwards restart the extension (POST /api/v1/spindle/<id>/restart from a signed-in
// page) for backend changes, and reload the page for frontend changes.
//
// Before using Lumiverse's own "Update" on this extension, discard the copied files in the installed clone
// (`git -C <installed repo> checkout -- dist`), or the pull will refuse to overwrite them.
import { copyFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const installed = process.argv[2] ?? 'G:/Lumiverse Data/extensions/lumi_copilot/repo';

if (!existsSync(resolve(installed, 'spindle.json'))) {
    console.error(`No installed extension at ${installed}. Pass its repo folder as the first argument.`);
    process.exit(1);
}
for (const file of ['dist/frontend.js', 'dist/backend.js']) {
    copyFileSync(resolve(root, file), resolve(installed, file));
    console.log(`copied ${file} -> ${installed}/${file}`);
}
