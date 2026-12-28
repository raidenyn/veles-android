// The steps that act on the browser itself or on the tap of the page.

import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import type { Page } from 'playwright-core';

import type { Step } from '../case.ts';
import type { Command, DeviceSteps } from '../device-steps.ts';
import { replayIndexes } from '../judge.ts';
import { hideTexts, readShown, shownIsHidden } from '../page.ts';
import { takePicture, type PictureTarget } from '../picture.ts';
import type { Run } from '../steps.ts';
import type { TapControls } from '../tap.ts';

type TapWindow = Window & { __velesTap?: TapControls };

function replayArgs(run: Run, step: Step): Parameters<TapControls['replay']> {
    const old = step.oldPort ?? 1;
    const local = run.localPort(run.page, old);
    if (local === undefined) throw new Error(`the page has no port ${old}`);
    const indexes = replayIndexes(run.entries, old, step.events ?? 'all');
    return [local, indexes, step.target ?? 'current'];
}

async function control(run: Run, step: Step): Promise<void> {
    const name = step.name as keyof TapControls;
    const replay = name === 'replay' ? replayArgs(run, step) : null;
    await run.page.evaluate(
        ({ name, replay }) => {
            const tap = (window as unknown as TapWindow).__velesTap;
            if (tap === undefined) throw new Error('the tap is not installed');
            if (name !== 'replay') tap[name]();
            else if (replay !== null) tap.replay(...replay);
        },
        { name, replay },
    );
}

async function stopWorkers(run: Run): Promise<void> {
    const session = await run.pageSession();
    const stopped = new Promise<void>((done) => {
        session.on('ServiceWorker.workerVersionUpdated', ({ versions }) => {
            if (versions.some((version) => version.runningStatus === 'stopped')) done();
        });
    });
    await session.send('ServiceWorker.enable');
    await session.send('ServiceWorker.stopAllWorkers');
    const limit = delay(5_000, 'timeout', { ref: false });
    if ((await Promise.race([stopped, limit])) === 'timeout') {
        throw new Error('the worker did not stop');
    }
    await session.detach();
}

function pictureTarget(page: Page): PictureTarget {
    return {
        readNames: async () => (await page.evaluate(readShown)).names,
        hide: async (secrets) => {
            const restore = await page.evaluateHandle(hideTexts, secrets);
            return () => restore.evaluate((undo) => undo());
        },
        capture: (style) => page.screenshot({ fullPage: true, style }),
        isHidden: async (secrets, covered) => {
            const args = `${JSON.stringify(secrets)}, ${JSON.stringify(covered)}`;
            const call = `(${shownIsHidden.toString()})(${args})`;
            return (await page.evaluate(call)) === true;
        },
    };
}

/** Takes the picture without names, ids and codes, or takes none. */
async function screenshot(run: Run, step: Step): Promise<void> {
    const picture = await takePicture(pictureTarget(run.page), run.secrets);
    if (picture === null) throw new Error('the page kept writing names: no picture was taken');
    if (run.rehearsal) return;
    await writeFile(join(run.output, `${step.name}.png`), picture);
}

async function toolbar(run: Run, step: Step): Promise<void> {
    const session = await run.browserSession();
    const { targetInfos } = await session.send('Target.getTargets', {
        filter: [{ type: 'tab', exclude: false }],
    });
    const id = run.extensionId;
    const tab = targetInfos.find((t) => t.url.includes(id)) ?? targetInfos[0];
    for (let n = 0; n < (step.count ?? 1); n += 1) {
        // Not in the typed commands of playwright-core.
        const send = session.send.bind(session) as unknown as (
            method: string,
            params: object,
        ) => Promise<unknown>;
        await send('Extensions.triggerAction', { id, targetId: tab.targetId });
    }
    await session.detach();
}

export function create(run: Run, device: DeviceSteps): Record<string, Command> {
    return {
        control: (step) => control(run, step),
        stopWorkers: () => stopWorkers(run),
        screenshot: (step) => screenshot(run, step),
        toolbar: (step) => toolbar(run, step),
        tabs: (step) =>
            device.until(step, `${step.count ?? 1} connector tabs`, async () => {
                return run.connectorTabs() === (step.count ?? 1);
            }),
    };
}
