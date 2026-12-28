import { describe, expect, it } from 'vitest';

import type { Step } from './case.ts';
import { exec, type Exec } from './exec.ts';
import { PHONE_ACTIONS } from './case.ts';
import { Loader, PHONE_MODULES, Usage } from './load.ts';
import { labels, phone } from './phone.ts';
import type { Clock } from './waits.ts';

// Screens of the debug app as `uiautomator dump` shows them, reduced to what is read.
type Node = [text: string, x: number, y: number];

const xml = (nodes: Node[]) =>
    `<hierarchy>${nodes
        .map(
            ([text, x, y]) =>
                `<node text="${text}" content-desc="" bounds="[${x - 10},${y - 10}][${x + 10},${y + 10}]" />`,
        )
        .join('')}</hierarchy>`;

const TABS: Node[] = [['Home', 170, 2292]];
const sharing = (...rest: Node[]): Node[] => [
    ['Back', 72, 168],
    ['Share with paired devices', 438, 564],
    ...rest,
];
const SCREENS: Record<string, Node[]> = {
    home: [['Notification access', 290, 1227], ...TABS],
    homeDown: [['Desktop Sharing', 283, 1917], ['Off', 132, 1989], ...TABS],
    off: sharing(['Off', 84, 696], ['Pair device', 540, 924]),
    on: sharing(['On. Paired devices nearby can connect.', 500, 696], ['Pair device', 540, 924]),
    stopped: sharing(
        ['Turned on, but not running. This can happen after an app update.', 540, 768],
        ['Start again', 540, 972],
    ),
    testTab: [['Send', 540, 1200], ...TABS],
    unfinished: sharing(
        ['On. Paired devices nearby can connect.', 500, 696],
        ['New code', 540, 960],
    ),
    code: sharing(['123 456', 540, 931], ['Cancel', 540, 1370]),
};

/** What a tap on a label of a screen leads to. */
const TAPS: Record<string, string> = {
    'testTab:Home': 'homeDown',
    'homeDown:Desktop Sharing': 'on',
    'off:Share with paired devices': 'on',
    'on:Share with paired devices': 'off',
    'on:Pair device': 'code',
    'unfinished:New code': 'code',
    'stopped:Start again': 'on',
    'stopped:Share with paired devices': 'off',
    'code:Back': 'homeDown',
    'on:Back': 'homeDown',
};

interface Fake {
    failing?: string;
    screen: string;
    calls: string[];
    exec: Exec;
    answers: Record<string, string>;
}

function tapped(screen: string, x: number, y: number): string {
    const node = SCREENS[screen].find(([, nx, ny]) => nx === x && ny === y);
    return TAPS[`${screen}:${node?.[0]}`] ?? screen;
}

function fake(screen: string): Fake {
    const state: Fake = {
        screen,
        calls: [],
        answers: {},
        exec: async (argv) => {
            const command = argv.slice(3).join(' ');
            state.calls.push(command);
            if (state.failing && command.includes(state.failing)) throw new Error('adb failed');
            if (command.startsWith('exec-out cat')) return xml(SCREENS[state.screen]);
            const tap = /^shell input tap (\d+) (\d+)$/.exec(command);
            if (tap) state.screen = tapped(state.screen, Number(tap[1]), Number(tap[2]));
            if (command.startsWith('shell input swipe') && state.screen === 'home') {
                state.screen = 'homeDown';
            }
            const answer = Object.keys(state.answers).find((key) => command.includes(key));
            return answer ? state.answers[answer] : '';
        },
    };
    return state;
}

function ticking(): Clock {
    let now = 0;
    return { now: () => now, sleep: async (ms) => void (now += ms) };
}

function setup(screen: string) {
    const device = fake(screen);
    const added: Step[] = [];
    const finished: Step[] = [];
    const secrets: string[] = [];
    const clock = ticking();
    const made = phone({
        role: 'a',
        serial: 'SERIAL',
        app: 'me.example.app',
        exec: device.exec,
        clock,
        secret: (text) => secrets.push(text),
        undo: {
            add: async (step) => {
                added.push(step);
                device.calls.push(`undo ${step.action}`);
            },
            done: async (step) => void finished.push(step),
        },
    });
    return { device, added, finished, secrets, clock, phone: made };
}

const dumps = (calls: string[]) => calls.filter((call) => call.startsWith('exec-out cat')).length;
const step = (action: string, value?: string): Step => ({
    do: 'phone',
    phone: 'a',
    action,
    ...(value === undefined ? {} : { value }),
});

describe('labels', () => {
    it('takes the text or the description and the middle of the bounds', () => {
        const dump =
            '<node text="" content-desc="Back" bounds="[36,132][108,204]" />' +
            '<node text="A &amp; B" content-desc="" bounds="[0,0][10,20]" />';
        expect(labels(dump)).toEqual([
            { text: 'Back', x: 72, y: 168 },
            { text: 'A & B', x: 5, y: 10 },
        ]);
    });
});

describe('sharing', () => {
    it('finds the way from another tab', async () => {
        const { phone: a, device } = setup('testTab');
        await a.run('shareOff');
        expect(device.screen).toBe('off');
    });

    it('switches off from Home with one dump per screen and keeps the opposite', async () => {
        const { phone: a, device, added } = setup('home');
        await a.run('shareOff');
        expect(device.screen).toBe('off');
        expect(dumps(device.calls)).toBe(4);
        expect(added).toEqual([step('shareOn')]);
    });

    it('switches on, adds no opposite and takes its own off the list', async () => {
        const { phone: a, device, added, finished } = setup('off');
        await a.run('shareOn');
        expect(device.screen).toBe('on');
        expect(added).toEqual([]);
        expect(finished).toEqual([step('shareOn')]);
    });

    it('adds no opposite when sharing is off already', async () => {
        const { phone: a, added } = setup('off');
        await a.run('shareOff');
        expect(added).toEqual([]);
    });

    it('names only the label that is not there', async () => {
        const { phone: a, device } = setup('code');
        device.screen = 'code';
        SCREENS.empty = [['987 654', 1, 1]];
        device.screen = 'empty';
        const failure = await a.run('shareOn').then(
            () => '',
            (error: Error) => error.message,
        );
        expect(failure).toBe('"Share with paired devices" is not on the screen of phone a');
    });
});

describe('outside actions', () => {
    it.each([
        ['killProcess', undefined, 'startApp', undefined, 'am crash me.example.app'],
        ['stopApp', undefined, 'startApp', undefined, 'am force-stop me.example.app'],
        ['lock', undefined, 'unlock', undefined, 'input keyevent KEYCODE_SLEEP'],
        [
            'revokePermission',
            undefined,
            'grantPermission',
            'android.permission.BLUETOOTH_CONNECT',
            'pm revoke me.example.app android.permission.BLUETOOTH_CONNECT',
        ],
    ])('%s keeps its opposite before it acts', async (action, _, opposite, value, command) => {
        const { phone: a, device, added } = setup('on');
        device.answers.DELIVERY_TIMES = 'elapsed=1 policy=x unlocked=false events=';
        await a.run(action);
        // A revoked permission ends the process, so the app is started too, after the grant.
        const first = action === 'revokePermission' ? [step('startApp')] : [];
        expect(added).toEqual([...first, step(opposite, value)]);
        const acted = device.calls.indexOf(`shell ${command}`);
        expect(acted).toBeGreaterThan(device.calls.indexOf(`undo ${opposite}`));
    });

    it('starts the app and chooses "Start again" when it is there', async () => {
        const { phone: a, device, finished } = setup('stopped');
        await a.run('startApp');
        expect(device.screen).toBe('on');
        expect(finished).toEqual([step('startApp')]);
    });

    it('keeps the phone awake and keeps the old setting as the opposite', async () => {
        const { phone: a, device, added } = setup('on');
        device.answers['settings get global stay_on'] = '0\n';
        await a.keepAwake();
        expect(added).toEqual([step('stayOn', '0')]);
        expect(device.calls).toContain('shell svc power stayon usb');
    });

    it('wakes a sleeping phone and passes its swipe lock', async () => {
        const { phone: a, device } = setup('on');
        await a.wake();
        expect(device.calls).toEqual([
            'shell input keyevent KEYCODE_WAKEUP',
            'shell wm dismiss-keyguard',
        ]);
    });

    it('posts thirty codes beside the next steps and waits for the last', async () => {
        const { phone: a, device, secrets, clock } = setup('on');
        device.answers['enabled_notification_listeners'] = 'me.example.app/x.Listener';
        await a.run('burst');
        await a.settled();
        expect(device.calls.filter((call) => call.includes('cmd notification post'))).toHaveLength(
            30,
        );
        expect(secrets).toHaveLength(60);
        expect(clock.now()).toBe(29 * 1500);
    });
});

describe('a burst that failed', () => {
    it('is reported once, so that the next case is not blamed for it', async () => {
        const { phone: a, device } = setup('on');
        device.answers['enabled_notification_listeners'] = 'me.example.app/x.Listener';
        device.failing = 'cmd notification post';
        await a.run('burst');
        await expect(a.settled()).rejects.toThrow();
        await expect(a.settled()).resolves.toBeUndefined();
    });
});

describe('codes and reads', () => {
    it('reads the pairing code as six digits and hides it', async () => {
        const { phone: a, secrets } = setup('on');
        expect(await a.pairingCode()).toBe('123456');
        expect(secrets).toEqual(['123456']);
    });

    it('asks for a new pairing code after a pairing that did not finish', async () => {
        const { phone: a } = setup('unfinished');
        expect(await a.pairingCode()).toBe('123456');
    });

    it('posts a bank notification', async () => {
        const { phone: a, device } = setup('on');
        device.answers['enabled_notification_listeners'] = 'me.example.app/x.Listener';
        await a.post({ digits: '123456', merchant: 'DEVCABCDEF' });
        expect(device.calls.at(-1)).toBe(
            "shell cmd notification post -S bigtext -t 'UOB' dc-abcdef " +
                "'For purchase THB250.00 (OTP=123456) at DEVCABCDEF: Ref-AbCd.'",
        );
    });

    it('refuses to post when the app may not read notifications', async () => {
        const { phone: a } = setup('on');
        await expect(a.post({ digits: '123456', merchant: 'DEVCABCDEF' })).rejects.toThrow(
            'notification access is off on phone a',
        );
    });

    const TIMES =
        'Broadcast completed: result=0, data="times wall=9 elapsed=500 policy=unlocked ' +
        'interactive=true unlocked=false events=aa11:100:400,bb22:200:600"';

    it('locks only when the phone says that it is locked', async () => {
        const { phone: a, device } = setup('on');
        device.answers.DELIVERY_TIMES = TIMES.replace('unlocked=false', 'unlocked=true');
        await expect(a.run('lock')).rejects.toThrow('did not happen');
        device.answers.DELIVERY_TIMES = TIMES;
        await expect(a.run('lock')).resolves.toBeUndefined();
    });

    it('unlocks only when the phone says that it is unlocked', async () => {
        const { phone: a, device } = setup('on');
        device.answers.DELIVERY_TIMES = TIMES;
        await expect(a.run('unlock')).rejects.toThrow('did not happen');
        device.answers.DELIVERY_TIMES = TIMES.replace('unlocked=false', 'unlocked=true');
        await expect(a.run('unlock')).resolves.toBeUndefined();
    });

    it('reads the times of the held events', async () => {
        const { phone: a, device } = setup('on');
        device.answers.DELIVERY_TIMES = TIMES;
        expect(await a.events()).toEqual({
            at: 500,
            unlocked: false,
            events: [
                { id: 'aa11', received: 100, expires: 400 },
                { id: 'bb22', received: 200, expires: 600 },
            ],
        });
    });

    it('gives the state as hashes that change with what they stand for', async () => {
        const { phone: a, device } = setup('on');
        device.answers.DELIVERY_TIMES = TIMES;
        device.answers.pidof = '123\n';
        device.answers['dumpsys notification'] =
            'NotificationRecord(0x1: pkg=com.android.shell user=0 id=2 tag=dc-abcdef importance=3 key=k: Notification(channel=c))';
        const before = await a.state();
        device.answers.pidof = '456\n';
        const after = await a.state();
        expect(Object.keys(before)).toEqual(['process', 'bank', 'local', 'codes']);
        expect(Object.values(before).every((value) => /^[0-9a-f]{16}$/.test(value ?? ''))).toBe(
            true,
        );
        expect(after.process).not.toBe(before.process);
        expect(after.bank).toBe(before.bank);
    });

    it('counts the notifications of codes as local, not the one of sharing', async () => {
        const { phone: a, device } = setup('on');
        device.answers.DELIVERY_TIMES = TIMES;
        const note = (id: number, channel: string) =>
            `NotificationRecord(0x1: pkg=me.example.app user=0 id=${id} tag=null importance=3 key=k: Notification(channel=${channel}))`;
        device.answers['dumpsys notification'] = note(7, 'Codes');
        const before = await a.state();
        device.answers['dumpsys notification'] =
            `${note(7, 'Codes')}\n${note(204, 'VelesSharing')}`;
        expect((await a.state()).local).toBe(before.local);
    });

    it('tells codes that it cannot read from no codes', async () => {
        const { phone: a, device } = setup('on');
        expect((await a.state()).codes).toBeNull();
        device.answers.DELIVERY_TIMES = 'elapsed=1 policy=x unlocked=false events=""';
        expect((await a.state()).codes).toMatch(/^[0-9a-f]{16}$/);
    });

    it('tells a process that does not run from a known one', async () => {
        const { phone: a, device } = setup('on');
        expect((await a.state()).process).toBeNull();
        device.answers.pidof = '123\n';
        expect((await a.state()).process).toMatch(/^[0-9a-f]{16}$/);
    });

    it('removes a computer from the phone by its id', async () => {
        const { phone: a, device } = setup('on');
        await a.forget('abc');
        expect(device.calls).toContain(
            'shell am broadcast -n me.example.app/me.nagaev.veles.debugprobe.ProbeReceiver -a me.nagaev.veles.debug.REVOKE_PEER --es id abc',
        );
    });

    it('reads the clock, the version and the trace', async () => {
        const { phone: a, device } = setup('on');
        device.answers['date +%s%3N'] = '1700\n';
        device.answers['dumpsys package'] =
            '    versionCode=7 minSdk=31\n    lastUpdateTime=2000-01-01 00:00:00\n';
        device.answers['files/peer-trace/r1.json'] =
            '{"transport_events":[{"peer":"p","kind":"disconnected","epoch_ms":5,"x":1}]}';
        expect(await a.clock()).toBe(1700);
        expect(await a.facts()).toEqual({ version: '7', updated: '2000-01-01 00:00:00' });
        await a.traceStart('r1');
        expect(await a.traceKinds()).toEqual([{ peer: 'p', kind: 'disconnected', epoch_ms: 5 }]);
    });
});

describe('exec', () => {
    it('gives the output and takes an input', async () => {
        expect(await exec(['cat'], { input: 'through' })).toBe('through');
    });

    it('names the program and the exit code, never the arguments', async () => {
        const failure = await exec(['sh', '-c', 'exit 3 # hidden']).then(
            () => '',
            (error: Error) => error.message,
        );
        expect(failure).toBe('sh exited with 3');
    });

    it('reports the exit code of a program that ends without reading its input', async () => {
        const input = 'x'.repeat(8 * 1024 * 1024);
        await expect(exec(['sh', '-c', 'exit 3'], { input })).rejects.toThrow('sh exited with 3');
    });
});

describe('the modules of the actions', () => {
    it('has every phone action of a case in its module', async () => {
        const loader = new Loader(new Usage());
        for (const action of Object.keys(PHONE_ACTIONS)) {
            const module = await loader.module<{ create(tools: unknown): object }>(
                PHONE_MODULES[action],
            );
            expect(Object.keys(module.create({ options: {} })), action).toContain(action);
        }
    });
});

describe('lifetime', () => {
    const PROBE = 'me.example.app/me.nagaev.veles.debugprobe.DeliveryDebugReceiver';
    const sent = (value: string) =>
        `shell am broadcast -n ${PROBE} -a me.nagaev.veles.debug.DELIVERY_LIFETIME --es seconds ${value}`;
    const answering = (answer: string) => {
        const made = setup('on');
        made.device.answers.DELIVERY_LIFETIME = answer;
        return made;
    };

    it('notes the opposite before it sends the seconds', async () => {
        const { phone: a, device, added, finished } = answering('data="VelesLifetime seconds=30"');
        await a.run('lifetime', '30');
        expect(added).toEqual([step('lifetime', '600')]);
        expect(device.calls).toEqual(['undo lifetime', sent('30')]);
        expect(finished).toEqual([]);
    });

    it.each(['data="VelesLifetime refused"', ''])('fails on the answer "%s"', async (answer) => {
        const { phone: a } = answering(answer);
        await expect(a.run('lifetime', '30')).rejects.toThrow(
            'the app on phone a has no shorter lifetime: install the debug app of this version',
        );
    });

    it('ends the opposite with 600, also in a fresh process', async () => {
        const { phone: a, added, finished } = answering('data="VelesLifetime seconds=600"');
        await a.run('lifetime', '600');
        expect(added).toEqual([]);
        expect(finished).toEqual([step('lifetime', '600')]);
    });
});
