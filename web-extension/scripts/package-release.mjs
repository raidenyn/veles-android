// The release package: build the production channel, check that folder, zip it and compare the
// new ZIP with the folder. The first step that fails ends the run.
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const release = '../build/web-extension-release';
const tool = (name) => resolve(root, 'node_modules', '.bin', name);

const steps = [
    [tool('vite'), ['build', '--outDir', release]],
    [tool('vitest'), ['run', 'test/release-bundle.test.ts']],
    [process.execPath, ['scripts/package.mjs', release]],
    [process.execPath, ['scripts/check-package.mjs', release]],
];

for (const [command, args] of steps) {
    const { status } = spawnSync(command, args, {
        cwd: root,
        stdio: 'inherit',
        env: { ...process.env, VELES_RELEASE_CHANNEL: 'production' },
    });
    if (status !== 0) process.exit(status ?? 1);
}
