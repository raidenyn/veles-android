// The stored form of the automatic copy setting. The connector page writes it and the service worker
// only reads it, so this module imports nothing.

export const SETTINGS_KEY = 'veles.settings.v1';

export interface SettingsArea {
    get(key: string): Promise<Record<string, unknown>>;
    set(items: Record<string, unknown>): Promise<void>;
}

/** Exactly `{ version: 1, automaticCopy: true }`; anything else is off. */
function isOn(value: unknown): boolean {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
    if (Object.keys(value).sort().join(',') !== 'automaticCopy,version') return false;
    const setting = value as { version: unknown; automaticCopy: unknown };
    return setting.version === 1 && setting.automaticCopy === true;
}

/** False when the setting is missing, damaged or unreadable; never rejects. */
export async function readAutomaticCopy(area: Pick<SettingsArea, 'get'>): Promise<boolean> {
    try {
        return isOn((await area.get(SETTINGS_KEY))[SETTINGS_KEY]);
    } catch {
        return false;
    }
}

/** True when a change of the stored values leaves the setting off. */
export function turnsOff(changes: Record<string, { newValue?: unknown }>): boolean {
    const change = changes[SETTINGS_KEY];
    return change !== undefined && !isOn(change.newValue);
}

export function writeAutomaticCopy(area: Pick<SettingsArea, 'set'>, on: boolean): Promise<void> {
    return area.set({ [SETTINGS_KEY]: { version: 1, automaticCopy: on } });
}
