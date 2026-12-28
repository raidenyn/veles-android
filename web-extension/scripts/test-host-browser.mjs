// The extension in Chromium against a Native Messaging host that the browser starts itself. Each
// part has its own profile and hosts, and all parts run at once.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { registration } from './host-browser/registration.mjs';
import { replacement } from './host-browser/replacement.mjs';
import { restarts } from './host-browser/restarts.mjs';
import { Stage, prepare } from './host-browser/stage.mjs';
import { toolbar } from './host-browser/toolbar.mjs';

const temporary = await mkdtemp(join(tmpdir(), 'vhb-'));

async function run(built, part) {
    const stage = await Stage.create(built, temporary);
    try {
        await part(stage);
    } finally {
        await stage.close();
    }
}

try {
    const built = await prepare(temporary);
    const parts = [registration, replacement, restarts, toolbar];
    const results = await Promise.allSettled(parts.map((part) => run(built, part)));
    const failed = results.filter((result) => result.status === 'rejected');
    for (const result of failed) console.error(result.reason);
    if (failed.length > 0) process.exitCode = 1;
} finally {
    await rm(temporary, { recursive: true, force: true });
}
