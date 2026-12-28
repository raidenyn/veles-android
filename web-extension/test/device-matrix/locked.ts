// The record of the locked-phone case, in the form `docs/checks/gate_c_timing.py` judges.

export interface Sample {
    sample: string;
    at: number;
    unlocked: boolean;
    pull: boolean;
    event: { received: number; expires: number } | null;
    onPhone: boolean;
    shown: boolean;
    blocked: boolean;
    connected: boolean;
}

const result = (sample: Sample): string => {
    if (sample.shown) return 'event';
    return sample.blocked ? 'blocked' : 'empty';
};

function pulls(samples: Sample[]): { at: number; result: string }[] {
    return samples
        .filter((sample) => sample.pull)
        .map((sample) => {
            if (!sample.connected) {
                throw new Error(`the page was not connected at ${sample.sample}`);
            }
            return { at: sample.at, result: result(sample) };
        });
}

export function lockedRecord(samples: Sample[]): object {
    const unlock = samples.find((sample) => sample.sample === 'unlock')?.at;
    const event = samples.find((sample) => sample.event !== null)?.event;
    const after = samples.filter((sample) => event && sample.at >= event.expires);
    const retrieved = samples.find(
        (sample) => sample.pull && sample.shown && unlock !== undefined && sample.at >= unlock,
    );
    const early = samples.filter(
        (sample) => sample.shown && (unlock === undefined || sample.at < unlock),
    );
    return {
        start: samples.find((sample) => sample.sample === 'start')?.at,
        states: samples.map(({ at, unlocked }) => ({ at, unlocked })),
        event,
        pulls: pulls(samples),
        pushes: early.map(({ at }) => ({ at })),
        unlock,
        retrieved: retrieved?.at,
        gone: {
            phone: after.find((sample) => !sample.onPhone)?.at,
            page: after.find((sample) => !sample.shown)?.at,
        },
    };
}
