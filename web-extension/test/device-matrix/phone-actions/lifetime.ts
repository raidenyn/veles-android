// Shortens the lifetime of new codes of a debug build, for the short expiry cases.

import type { Action, PhoneTools } from '../phone.ts';

const NORMAL = '600';

export function create(phone: PhoneTools): Record<string, Action> {
    const { role, undo } = phone.options;
    return {
        lifetime: async (value = NORMAL) => {
            const restore = phone.step('lifetime', NORMAL);
            if (value !== NORMAL) await undo.add(restore);
            const answer = await phone.probe(
                'DeliveryDebugReceiver',
                'DELIVERY_LIFETIME',
                '--es',
                'seconds',
                value,
            );
            if (!new RegExp(`VelesLifetime seconds=${value}\\b`).test(answer)) {
                throw new Error(
                    `the app on phone ${role} has no shorter lifetime: ` +
                        'install the debug app of this version',
                );
            }
            if (value === NORMAL) await undo.done(restore);
        },
    };
}
