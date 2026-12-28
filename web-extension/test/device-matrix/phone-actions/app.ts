// Stops, starts and ends the app of a phone.

import { sharingOf, type Action, type PhoneTools } from '../phone.ts';

export function create(phone: PhoneTools): Record<string, Action> {
    const { app, undo } = phone.options;
    return {
        startApp: async () => {
            const screen = await phone.openSharing();
            if (sharingOf(screen) === 'stopped') await phone.reach(screen, 'on');
            await undo.done(phone.step('startApp'));
        },
        stopApp: async () => {
            await undo.add(phone.step('startApp'));
            await phone.shell('am', 'force-stop', app);
        },
        killProcess: async () => {
            await undo.add(phone.step('startApp'));
            await phone.shell('am', 'crash', app);
        },
    };
}
