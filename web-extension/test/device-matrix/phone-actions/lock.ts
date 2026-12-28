// Locks and unlocks the screen of a phone.

import type { Action, PhoneTools } from '../phone.ts';
import { waitFor } from '../waits.ts';

export function create(phone: PhoneTools): Record<string, Action> {
    const { role, clock, undo } = phone.options;

    /** The keyguard comes and goes later than the command that asks for it returns. */
    const waitLock = async (unlocked: boolean): Promise<void> => {
        await waitFor(async () => (await phone.readTimes())?.unlocked === unlocked || null, {
            what: `the ${unlocked ? 'unlock' : 'lock'} of phone ${role}`,
            clock,
        });
    };

    return {
        lock: async () => {
            await undo.add(phone.step('unlock'));
            await phone.shell('input', 'keyevent', 'KEYCODE_SLEEP');
            await waitLock(false);
        },
        unlock: async () => {
            await phone.wake();
            await waitLock(true);
            await undo.done(phone.step('unlock'));
        },
    };
}
