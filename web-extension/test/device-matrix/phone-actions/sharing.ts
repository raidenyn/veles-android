// The switch of Desktop Sharing on a phone.

import { sharingOf, type Action, type PhoneTools } from '../phone.ts';

export function create(phone: PhoneTools): Record<string, Action> {
    const { undo } = phone.options;
    return {
        shareOff: async () => {
            const screen = await phone.openSharing();
            if (sharingOf(screen) !== 'off') await undo.add(phone.step('shareOn'));
            await phone.reach(screen, 'off');
        },
        shareOn: async () => {
            await phone.reach(await phone.openSharing(), 'on');
            await undo.done(phone.step('shareOn'));
        },
    };
}
