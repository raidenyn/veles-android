// A screenshot of the connector page without names, ids and codes.

/** The page, as far as a picture needs it. */
export interface PictureTarget {
    /** The names that the page shows in its lists now. */
    readNames(): Promise<string[]>;
    /** Overwrites the texts, and returns what puts them back. */
    hide(secrets: string[]): Promise<() => Promise<void>>;
    capture(style: string): Promise<Buffer>;
    /** False when a name or a long id is shown outside the covered parts. */
    isHidden(secrets: string[], covered: string): Promise<boolean>;
}

const COVERED = [
    '#code-list',
    '[data-testid^="veles-"]',
    '#device-list',
    '#phone-list li > :nth-child(-n+2)',
].join(', ');

/** A style, not a mask: it also covers what the page adds or moves during the capture. */
const STYLE = `:is(${COVERED}), :is(${COVERED}) * { visibility: hidden !important; }`;

/** The names of a page that are to be hidden: not the mark that hiding wrote over one. */
export function namesToHide(names: string[]): string[] {
    return names.filter((name) => name !== '' && !name.includes('[redacted]'));
}

async function learn(page: PictureTarget, secrets: Set<string>): Promise<void> {
    for (const name of namesToHide(await page.readNames())) secrets.add(name);
}

async function attempt(page: PictureTarget, secrets: Set<string>): Promise<Buffer | null> {
    await learn(page, secrets);
    const restore = await page.hide([...secrets]);
    try {
        const picture = await page.capture(STYLE);
        // A name that appeared during the capture is known only now.
        await learn(page, secrets);
        return (await page.isHidden([...secrets], COVERED)) ? picture : null;
    } finally {
        await restore();
    }
}

/** The picture, or null when the page kept writing names. Learns the names it sees. */
export async function takePicture(
    page: PictureTarget,
    secrets: Set<string>,
): Promise<Buffer | null> {
    for (let count = 0; count < 3; count += 1) {
        const picture = await attempt(page, secrets);
        if (picture !== null) return picture;
    }
    return null;
}
