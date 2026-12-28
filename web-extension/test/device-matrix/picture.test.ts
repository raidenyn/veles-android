import { describe, expect, it } from 'vitest';

import { namesToHide, takePicture, type PictureTarget } from './picture';
import { hideTexts, readShown, shownIsHidden } from './page';

/** A page whose names the first captures change, as a render during a capture does. */
function fakePage(renders: string[]) {
    let devices = ['Phone A'];
    const styles: string[] = [];
    let hidden: string[] = [];
    const target: PictureTarget = {
        readNames: () => Promise.resolve(devices),
        hide: (secrets) => {
            hidden = secrets;
            return Promise.resolve(() => Promise.resolve());
        },
        capture: (style) => {
            styles.push(style);
            const added = renders.shift();
            if (added !== undefined) devices = [...devices, added];
            return Promise.resolve(Buffer.from('picture'));
        },
        isHidden: (secrets) => Promise.resolve(secrets.every((name) => hidden.includes(name))),
    };
    return { target, styles, hidden: () => hidden };
}

describe('device-matrix picture', () => {
    it('hides the covered parts by style, so that a new row is hidden too', async () => {
        const { target, styles } = fakePage([]);

        expect(await takePicture(target, new Set())).not.toBeNull();
        expect(styles[0]).toContain('#device-list');
        expect(styles[0]).toContain('#code-list');
        expect(styles[0]).toContain('visibility: hidden');
    });

    it('takes the picture again when a name appeared during the capture', async () => {
        const secrets = new Set<string>();
        const { target, styles, hidden } = fakePage(['Phone B']);

        expect(await takePicture(target, secrets)).not.toBeNull();

        expect(styles).toHaveLength(2);
        expect(hidden()).toContain('Phone B');
        expect(secrets).toContain('Phone B');
    });

    it('takes none while names keep appearing', async () => {
        const { target } = fakePage(['B', 'C', 'D']);

        expect(await takePicture(target, new Set())).toBeNull();
    });

    it('keeps the page functions self-contained', () => {
        for (const fn of [readShown, hideTexts, shownIsHidden]) {
            expect(fn.toString()).not.toContain('__vi_');
        }
    });
});

describe('namesToHide', () => {
    it('never learns what the hiding itself wrote', () => {
        expect(namesToHide(['', 'Desk phone', '[redacted]', '[redacted]s'])).toEqual([
            'Desk phone',
        ]);
    });
});
