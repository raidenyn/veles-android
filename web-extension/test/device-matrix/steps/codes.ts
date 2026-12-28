// The steps with a synthetic code: post it, find it on the page and in the clipboard.

import { writeAutomaticCopy } from '../../../src/delivery/copy-setting.ts';
import type { Step } from '../case.ts';
import { shows } from '../codes.ts';
import type { Command, DeviceSteps } from '../device-steps.ts';
import type { Phone } from '../phone.ts';
import type { Run } from '../steps.ts';

export function create(run: Run, device: DeviceSteps): Record<string, Command> {
    const { kept } = device.shared;

    const codeList = (): Promise<string> => run.page.locator('#code-list').innerText();

    const shown = async (step: Step): Promise<boolean> => {
        const code = device.devices.codes.get(step.name ?? 'last');
        return shows(await codeList(), code);
    };

    const eventIds = async (phone: Phone): Promise<Set<string> | null> => {
        const times = await phone.events().catch(() => null);
        return times && new Set(times.events.map((event) => event.id));
    };

    const awaitShown = async (step: Step): Promise<void> => {
        const name = step.name ?? 'last';
        await device.until(step, `the code "${name}" on the page`, () => shown(step));
        run.note({ code: name, state: 'shown' });
    };

    const code = async (step: Step): Promise<void> => {
        const name = step.name ?? 'last';
        const phone = device.phoneOf(step);
        kept.set(name, { before: await eventIds(phone) });
        await phone.post(device.devices.codes.make(name));
        if (step.wait === false) return run.note({ code: name });
        await awaitShown(step);
    };

    const codeAbsent = async (step: Step): Promise<void> => {
        const name = step.name ?? 'last';
        const found = await shown(step);
        if (run.rehearsal && step.needsTime) return run.notJudged();
        if (found) throw new Error(`the page shows the code "${name}"`);
        run.note({ code: name, state: 'absent' });
    };

    const copyCode = async (step: Step): Promise<void> => {
        const code = device.devices.codes.get(step.name ?? 'last');
        const cards = await run.page.locator('#code-list li').all();
        const texts = await Promise.all(cards.map((card) => card.innerText()));
        const index = texts.findIndex((text) => shows(text, code));
        if (index < 0) throw new Error(`no card of the code "${step.name ?? 'last'}"`);
        if (step.fail) {
            await run.page.evaluate(() => {
                const refuse = () => Promise.reject(new DOMException('denied', 'NotAllowedError'));
                navigator.clipboard.writeText = refuse;
                document.execCommand = () => false;
            });
        }
        await cards[index].locator('[data-action="copy_code"]').click();
    };

    const clipboard = async (step: Step): Promise<void> => {
        const code = device.devices.codes.get(step.name ?? 'last');
        const wanted = step.holds ?? true;
        const what = `the clipboard ${wanted ? 'with' : 'without'} the code`;
        await device.until(step, what, async () => {
            return (await device.devices.computer.clipboardHolds(code.digits)) === wanted;
        });
    };

    return {
        code,
        codeShown: awaitShown,
        codeAbsent,
        copyCode,
        clipboard,
        keepCopy: async (_step, button) => {
            if ((await button?.getAttribute('data-handle')) === 'on') {
                await device.devices.undo.add({ do: 'browser', action: 'copyOff' });
            }
        },
        // Writes the setting itself: the button of a page that still loads it looks like "off".
        copyOff: () => writeAutomaticCopy({ set: (items) => device.write(items) }, false),
    };
}
