import { execFileSync } from 'node:child_process';
import { cp, mkdir, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const path = (file) => fileURLToPath(new URL(`../${file}`, import.meta.url));

await rm(path('dist'), { recursive: true, force: true });
await mkdir(path('dist'), { recursive: true });
execFileSync(process.execPath, [path('node_modules/typescript/bin/tsc'), '-p', path('tsconfig.json')], {
  stdio: 'inherit',
});
await cp(path('public'), path('dist'), { recursive: true });
await cp(path('manifest.json'), path('dist/manifest.json'));
