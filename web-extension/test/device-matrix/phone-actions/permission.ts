// Takes a permission of the app away and gives it back.

import type { Action, PhoneTools } from '../phone.ts';

const BLUETOOTH = 'android.permission.BLUETOOTH_CONNECT';

export function create(phone: PhoneTools): Record<string, Action> {
    const { app, undo } = phone.options;
    return {
        revokePermission: async (permission = BLUETOOTH) => {
            // Restored in reverse order: the grant first, then the app that the revoke ended.
            await undo.add(phone.step('startApp'));
            await undo.add(phone.step('grantPermission', permission));
            await phone.shell('pm', 'revoke', app, permission);
        },
        grantPermission: async (permission = BLUETOOTH) => {
            await phone.shell('pm', 'grant', app, permission);
            await undo.done(phone.step('grantPermission', permission));
        },
    };
}
