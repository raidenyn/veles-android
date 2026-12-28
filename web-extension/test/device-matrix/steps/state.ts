// The steps that read the state of a phone or of the codes it holds.

import { createHash } from 'node:crypto';

import type { PhoneRole, StateField, Step } from '../case.ts';
import { shows } from '../codes.ts';
import { connected, type Command, type DeviceSteps } from '../device-steps.ts';
import type { Sample } from '../locked.ts';
import { openSession, sessionChange } from '../observed.ts';
import type { Phone } from '../phone.ts';
import type { Run } from '../steps.ts';

const BLOCKED = 'does not share codes while locked';

const hash = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 16);
const stateKey = (step: Step): string => `${step.phone ?? 'a'}/${step.name ?? 'last'}`;

interface PhoneState {
    fields: Awaited<ReturnType<Phone['state']>>;
    sessions: string[] | null;
}

export function create(run: Run, device: DeviceSteps): Record<string, Command> {
    const states = new Map<string, PhoneState>();

    /** The sessions of the codes that the phone's link holds; null without a link. */
    const sessions = async (role: PhoneRole): Promise<string[] | null> => {
        const row = await device.row(role);
        // The page keeps the button and hides it; without a link its handle is empty.
        const button = row.locator('[data-action="disconnect"]');
        const handle = await button.first().getAttribute('data-handle');
        if (!handle) return null;
        const joined = await openSession(
            run.page.evaluate(async (connection) => {
                const events = await globalThis.velesDebug?.pullAll(connection ?? undefined);
                return (events ?? []).map((e) => Array.from(e.sessionIdPrefix).join('.')).join();
            }, handle),
        );
        if (joined === null) return null;
        return joined === '' ? [] : joined.split(',').map(hash);
    };

    const stateOf = async (step: Step): Promise<PhoneState> => {
        const fields = await device.phoneOf(step).state();
        return { fields, sessions: await sessions(step.phone ?? 'a') };
    };

    const phoneState = async (step: Step): Promise<void> => {
        states.set(stateKey(step), await stateOf(step));
    };

    const expectState = async (step: Step): Promise<void> => {
        const before = states.get(stateKey(step));
        const now = await stateOf(step);
        const change = sessionChange(before?.sessions ?? null, now.sessions);
        const holds = (field: StateField, wanted: 'same' | 'other'): boolean => {
            if (field === 'session') return change === wanted;
            const [old, current] = [before?.fields[field] ?? null, now.fields[field]];
            if (old === null || current === null) return false;
            return (current === old) === (wanted === 'same');
        };
        const failed = (fields: StateField[] | undefined, wanted: 'same' | 'other') =>
            (fields ?? [])
                .filter((field) => !holds(field, wanted))
                .map((field) => `${field} is not ${wanted}`);
        const wrong = [...failed(step.same, 'same'), ...failed(step.other, 'other')];
        if (wrong.length > 0) throw new Error(wrong.join(', '));
        run.note({ state: step.name ?? 'last', as: 'expected' });
    };

    // The locked case.
    const sample = async (step: Step): Promise<void> => {
        const times = await device.phoneOf(step).events();
        const name = step.name ?? 'last';
        const kept = device.shared.kept.get(name);
        if (kept?.before === null) throw new Error(`the codes before "${name}" are not known`);
        if (kept) kept.event ??= times.events.find((e) => !kept.before?.has(e.id))?.id;
        const event = times.events.find((e) => e.id === kept?.event);
        const rows = await device.rows();
        const shown = async (): Promise<boolean> => {
            const code = device.devices.codes.get(name);
            return shows(await run.page.locator('#code-list').innerText(), code);
        };
        const taken: Sample = {
            sample: step.text ?? '',
            at: times.at,
            unlocked: times.unlocked,
            pull: step.pull === true,
            event: event ? { received: event.received, expires: event.expires } : null,
            onPhone: event !== undefined,
            shown: kept !== undefined && (await shown()),
            blocked: (await run.page.innerText('body')).includes(BLOCKED),
            connected: connected(rows[await device.rowIndex(step.phone ?? 'a')] ?? ''),
        };
        run.note({ sample: taken });
        if (run.rehearsal && step.needsTime) run.notJudged();
    };

    return { phoneState, expectState, sample };
}
