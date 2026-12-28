// The actions on one phone of a device case, over adb.

import { createHash } from 'node:crypto';

import type { PhoneRole, StateField, Step } from './case.ts';
import { Codes, type Code } from './codes.ts';
import type { Exec } from './exec.ts';
import { waitFor, type Clock } from './waits.ts';

export interface Label {
    text: string;
    x: number;
    y: number;
}

/** The opposite of a change, as a step; `done` takes it off the list again. */
export interface Undo {
    add(step: Step): Promise<void>;
    done(step: Step): Promise<void>;
}

export interface TraceEvent {
    peer: string;
    kind: string;
    epoch_ms: number;
}

interface Events {
    at: number;
    unlocked: boolean;
    events: { id: string; received: number; expires: number }[];
}

/** What a phone holds, as hashes; null for what is not known, such as the process of a stopped app. */
export type PhoneFields = Record<Exclude<StateField, 'session'>, string | null>;

export interface Phone {
    run(action: string, value?: string): Promise<unknown>;
    post(code: Code): Promise<void>;
    pairingCode(): Promise<string>;
    /** Takes a computer off the phone's list; a phone that keeps it refuses a new pairing. */
    forget(computerId: string): Promise<void>;
    events(): Promise<Events>;
    state(): Promise<PhoneFields>;
    clock(): Promise<number>;
    traceStart(run: string): Promise<void>;
    traceKinds(): Promise<TraceEvent[]>;
    facts(): Promise<{ version: string; updated: string }>;
    /** Screen on and past a swipe lock, which would hold back every delivery. */
    wake(): Promise<void>;
    keepAwake(): Promise<void>;
    /** Ends when the codes of a `burst` are all posted. */
    settled(): Promise<void>;
}

interface Options {
    role: PhoneRole;
    serial: string;
    app: string;
    exec: Exec;
    clock: Clock;
    secret(text: string): void;
    undo: Undo;
}

const ENTITIES: Record<string, string> = {
    '&amp;': '&',
    '&lt;': '<',
    '&gt;': '>',
    '&quot;': '"',
    '&apos;': "'",
    '&#10;': '\n',
};

const attribute = (node: string, name: string): string =>
    (new RegExp(` ${name}="([^"]*)"`).exec(node)?.[1] ?? '').replace(
        /&(amp|lt|gt|quot|apos|#10);/g,
        (entity) => ENTITIES[entity],
    );

export function labels(xml: string): Label[] {
    return (xml.match(/<node [^>]*>/g) ?? []).flatMap((node) => {
        const text = attribute(node, 'text') || attribute(node, 'content-desc');
        const [left, top, right, bottom] = (attribute(node, 'bounds').match(/\d+/g) ?? []).map(
            Number,
        );
        return text ? [{ text, x: (left + right) / 2, y: (top + bottom) / 2 }] : [];
    });
}

const SWITCH = 'Share with paired devices';
const START_AGAIN = 'Start again';
const STOPPED = 'Turned on, but not running';
const BLUETOOTH = 'android.permission.BLUETOOTH_CONNECT';
const DUMP = '/data/local/tmp/veles-case.xml';
const PROBE = 'me.nagaev.veles.debugprobe';
const BURST_CODES = 30;
const BURST_GAP = 1500;

type Sharing = 'on' | 'off' | 'stopped';

function sharingOf(screen: Label[]): Sharing | null {
    const has = (start: string) => screen.some((label) => label.text.startsWith(start));
    if (has(STOPPED)) return 'stopped';
    if (has('On.')) return 'on';
    return has('Off') ? 'off' : null;
}

const hash = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 16);

class AdbPhone implements Phone {
    private readonly options: Options;
    private burst: Promise<unknown> = Promise.resolve(null);
    private traceRun = '';

    constructor(options: Options) {
        this.options = options;
    }

    private adb(...args: string[]): Promise<string> {
        return this.options.exec(['adb', '-s', this.options.serial, ...args]);
    }

    private shell(...args: string[]): Promise<string> {
        return this.adb('shell', ...args);
    }

    private step(action: string, value?: string): Step {
        const step: Step = { do: 'phone', phone: this.options.role, action };
        return value === undefined ? step : { ...step, value };
    }

    private async screen(): Promise<Label[]> {
        try {
            await this.shell('rm', '-f', DUMP);
            await this.shell('uiautomator', 'dump', DUMP);
            return labels(await this.adb('exec-out', 'cat', DUMP));
        } catch {
            return []; // A screen that moves has no dump; the next read tries again.
        }
    }

    private async tap(label: Label): Promise<void> {
        await this.shell('input', 'tap', String(label.x), String(label.y));
    }

    private async tapIn(screen: Label[], text: string): Promise<boolean> {
        const label = screen.find((other) => other.text === text);
        if (label) await this.tap(label);
        return label !== undefined;
    }

    /** Waits for a screen; a failure names only what was looked for. */
    private async waitScreen<T>(wanted: string, read: (screen: Label[]) => Promise<T | null>) {
        try {
            return await waitFor(async () => read(await this.screen()), {
                what: wanted,
                clock: this.options.clock,
            });
        } catch {
            throw new Error(`"${wanted}" is not on the screen of phone ${this.options.role}`);
        }
    }

    async wake(): Promise<void> {
        await this.shell('input', 'keyevent', 'KEYCODE_WAKEUP');
        await this.shell('wm', 'dismiss-keyguard');
    }

    private async launch(): Promise<void> {
        const activity = `${this.options.app}/me.nagaev.veles.permissions.PermissionsActivity`;
        await this.shell('am', 'start', '-n', activity);
    }

    /** The Desktop Sharing screen, from wherever the app is. */
    private async openSharing(): Promise<Label[]> {
        await this.wake();
        await this.launch();
        let scrolls = 0;
        let atHome = false;
        return this.waitScreen(SWITCH, async (screen) => {
            if (screen.some((label) => label.text === SWITCH)) return screen;
            if (await this.tapIn(screen, 'Desktop Sharing')) return null;
            // A scroll did not show it, so this may be another tab: go to Home, once.
            if (scrolls === 1 && !atHome && (await this.tapIn(screen, 'Home'))) {
                atHome = true;
                return null;
            }
            if (screen.some((label) => label.text === 'Home') && scrolls < 3) {
                scrolls += 1;
                await this.shell('input', 'swipe', '500', '1800', '500', '700', '300');
                return null;
            }
            await this.tapIn(screen, 'Back');
            return null;
        });
    }

    /** Taps what leads to the wanted state, each control once, and waits for the state. */
    private async reach(screen: Label[], wanted: Sharing): Promise<void> {
        const tapped = new Set<string>();
        const next = async (seen: Label[]): Promise<true | null> => {
            const now = sharingOf(seen);
            if (now === wanted) return true;
            if (now === null) return null;
            const control = now === 'stopped' && wanted === 'on' ? START_AGAIN : SWITCH;
            if (!tapped.has(control) && (await this.tapIn(seen, control))) tapped.add(control);
            return null;
        };
        if (await next(screen)) return;
        await this.waitScreen(wanted === 'on' ? 'On.' : 'Off', next);
    }

    private async shareOff(): Promise<void> {
        const screen = await this.openSharing();
        if (sharingOf(screen) !== 'off') await this.options.undo.add(this.step('shareOn'));
        await this.reach(screen, 'off');
    }

    private async shareOn(): Promise<void> {
        await this.reach(await this.openSharing(), 'on');
        await this.options.undo.done(this.step('shareOn'));
    }

    private async startApp(): Promise<void> {
        const screen = await this.openSharing();
        if (sharingOf(screen) === 'stopped') await this.reach(screen, 'on');
        await this.options.undo.done(this.step('startApp'));
    }

    private async stopApp(): Promise<void> {
        await this.options.undo.add(this.step('startApp'));
        await this.shell('am', 'force-stop', this.options.app);
    }

    private async killProcess(): Promise<void> {
        await this.options.undo.add(this.step('startApp'));
        await this.shell('am', 'crash', this.options.app);
    }

    private async lock(): Promise<void> {
        await this.options.undo.add(this.step('unlock'));
        await this.shell('input', 'keyevent', 'KEYCODE_SLEEP');
        await this.waitLock(false);
    }

    /** The keyguard comes and goes later than the command that asks for it returns. */
    private async waitLock(unlocked: boolean): Promise<void> {
        await waitFor(async () => (await this.readTimes())?.unlocked === unlocked || null, {
            what: `the ${unlocked ? 'unlock' : 'lock'} of phone ${this.options.role}`,
            clock: this.options.clock,
        });
    }

    private async unlock(): Promise<void> {
        await this.wake();
        await this.waitLock(true);
        await this.options.undo.done(this.step('unlock'));
    }

    private async revokePermission(permission: string = BLUETOOTH): Promise<void> {
        // Restored in reverse order: the grant first, then the app that the revoke ended.
        await this.options.undo.add(this.step('startApp'));
        await this.options.undo.add(this.step('grantPermission', permission));
        await this.shell('pm', 'revoke', this.options.app, permission);
    }

    private async grantPermission(permission: string = BLUETOOTH): Promise<void> {
        await this.shell('pm', 'grant', this.options.app, permission);
        await this.options.undo.done(this.step('grantPermission', permission));
    }

    private async stayOn(value = '0'): Promise<void> {
        await this.shell('settings', 'put', 'global', 'stay_on_while_plugged_in', value);
        await this.options.undo.done(this.step('stayOn', value));
    }

    async keepAwake(): Promise<void> {
        const old = (await this.shell('settings', 'get', 'global', 'stay_on_while_plugged_in'))
            .trim()
            .replace('null', '0');
        await this.options.undo.add(this.step('stayOn', old));
        await this.shell('svc', 'power', 'stayon', 'usb');
    }

    private async postBurst(): Promise<null> {
        const codes = new Codes(Math.random, this.options.secret);
        for (let n = 0; n < BURST_CODES; n += 1) {
            if (n > 0) await this.options.clock.sleep(BURST_GAP);
            await this.post(codes.make('burst'));
        }
        return null;
    }

    private startBurst(): Promise<void> {
        // The error is kept for `settled`, which the run awaits before it restores.
        this.burst = this.postBurst().catch((error: unknown) => error);
        return Promise.resolve();
    }

    async settled(): Promise<void> {
        const failure = await this.burst;
        if (failure) throw failure;
    }

    run(action: string, value?: string): Promise<unknown> {
        const actions: Record<string, () => Promise<unknown>> = {
            shareOn: () => this.shareOn(),
            shareOff: () => this.shareOff(),
            stopApp: () => this.stopApp(),
            startApp: () => this.startApp(),
            killProcess: () => this.killProcess(),
            burst: () => this.startBurst(),
            lock: () => this.lock(),
            unlock: () => this.unlock(),
            revokePermission: () => this.revokePermission(value),
            grantPermission: () => this.grantPermission(value),
            stayOn: () => this.stayOn(value),
        };
        if (!Object.hasOwn(actions, action)) throw new Error(`unknown action "${action}"`);
        return actions[action]();
    }

    async post(code: Code): Promise<void> {
        const listeners = await this.shell(
            'settings',
            'get',
            'secure',
            'enabled_notification_listeners',
        );
        if (!listeners.includes(`${this.options.app}/`)) {
            throw new Error(`notification access is off on phone ${this.options.role}`);
        }
        const text = `For purchase THB250.00 (OTP=${code.digits}) at ${code.merchant}: Ref-AbCd.`;
        const tag = `dc-${code.merchant.slice(-6).toLowerCase()}`;
        await this.shell(`cmd notification post -S bigtext -t 'UOB' ${tag} '${text}'`);
    }

    async pairingCode(): Promise<string> {
        const screen = await this.openSharing();
        const open = screen.find((label) =>
            /^(Pair (a|another )?device|New code)$/.test(label.text),
        );
        if (open) await this.tap(open);
        const code = await this.waitScreen('the pairing code', async (seen) => {
            const found = seen.find((label) => /^\d{3} \d{3}$/.test(label.text));
            return found ? found.text.replace(' ', '') : null;
        });
        this.options.secret(code);
        return code;
    }

    async forget(computerId: string): Promise<void> {
        await this.probe('ProbeReceiver', 'REVOKE_PEER', '--es', 'id', computerId);
    }

    private probe(receiver: string, action: string, ...extra: string[]): Promise<string> {
        const component = `${this.options.app}/${PROBE}.${receiver}`;
        const name = `me.nagaev.veles.debug.${action}`;
        return this.shell('am', 'broadcast', '-n', component, '-a', name, ...extra);
    }

    private async readTimes(): Promise<Events | null> {
        const reply = await this.probe('DeliveryDebugReceiver', 'DELIVERY_TIMES');
        const times = /elapsed=(\d+) .*unlocked=(\S+) events=([^"]*)/.exec(reply);
        if (!times) return null;
        const events = times[3]
            .split(',')
            .filter((entry) => entry.trim() !== '')
            .map((entry) => {
                const [id, received, expires] = entry.trim().split(':');
                return { id, received: Number(received), expires: Number(expires) };
            });
        return { at: Number(times[1]), unlocked: times[2] === 'true', events };
    }

    async events(): Promise<Events> {
        const times = await this.readTimes();
        if (!times) throw new Error(`no delivery times from phone ${this.options.role}`);
        return times;
    }

    async state(): Promise<PhoneFields> {
        const pid = await this.shell('pidof', this.options.app).catch(() => '');
        const notes = await this.shell('dumpsys', 'notification', '--noredact');
        const records = [
            ...notes.matchAll(
                /NotificationRecord\(\S+ pkg=(\S+) .*? id=(-?\d+) tag=(\S+) .*?channel=(\S+)/g,
            ),
        ];
        const bank = records.filter((r) => r[1] === 'com.android.shell' && r[3].startsWith('dc-'));
        // The sharing service's own notification comes and goes with the process.
        const local = records.filter(
            (r) => r[1] === this.options.app && !r[4].startsWith('VelesSharing'),
        );
        const codes = (await this.readTimes())?.events;
        return {
            process: pid.trim() === '' ? null : hash(pid.trim()),
            bank: hash(
                bank
                    .map((r) => r[3])
                    .sort()
                    .join(),
            ),
            local: hash(
                local
                    .map((r) => `${r[2]}/${r[4]}`)
                    .sort()
                    .join(),
            ),
            // A stopped app does not answer, which is not the same as an app without codes.
            codes: codes
                ? hash(
                      codes
                          .map((event) => event.id)
                          .sort()
                          .join(),
                  )
                : null,
        };
    }

    async clock(): Promise<number> {
        return Number((await this.shell('date', '+%s%3N')).trim());
    }

    async traceStart(run: string): Promise<void> {
        await this.probe('MultiPeerDebugReceiver', 'PEER_TRACE_START', '--es', 'run', run);
        this.traceRun = run;
    }

    async traceKinds(): Promise<TraceEvent[]> {
        await this.probe('MultiPeerDebugReceiver', 'PEER_TRACE_SAVE');
        const file = `files/peer-trace/${this.traceRun}.json`;
        const text = await waitFor(
            async () =>
                (await this.shell('run-as', this.options.app, 'cat', file).catch(() => '')) || null,
            { what: 'the peer trace', clock: this.options.clock },
        );
        const events = (JSON.parse(text) as { transport_events: TraceEvent[] }).transport_events;
        return events.map(({ peer, kind, epoch_ms }) => ({ peer, kind, epoch_ms }));
    }

    async facts(): Promise<{ version: string; updated: string }> {
        const dump = await this.shell('dumpsys', 'package', this.options.app);
        return {
            version: /versionCode=(\d+)/.exec(dump)?.[1] ?? '',
            updated: /lastUpdateTime=(.+)/.exec(dump)?.[1].trim() ?? '',
        };
    }
}

export function phone(options: Options): Phone {
    return new AdbPhone(options);
}
