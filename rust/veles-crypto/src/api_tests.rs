#![allow(clippy::arithmetic_side_effects)]
use crate::api::Registry;
use std::time::Duration;

#[cfg(feature = "conformance")]
#[test]
fn conformance_start_uses_literal_rfc_scalar() {
    let mut r = Registry::default();
    let mut cmd = vec![1, 127, 1];
    cmd.extend([0; 31]);
    cmd.push(1); // w=1
    cmd.extend([0; 31]);
    cmd.push(1); // x=1
    cmd.extend([0, 0]); // nil RFC identities, no AAD
    let result = r.dispatch_at(&cmd, Duration::ZERO);
    assert_eq!(result[0], 0);
    assert_eq!(result.len(), 74);
}

#[cfg(feature = "conformance")]
#[test]
fn conformance_code_transform_matches_fixed_password_scalar() {
    let mut r = Registry::default();
    let mut cmd = vec![1, 128, 1];
    cmd.extend([0; 31]);
    cmd.push(1);
    cmd.extend(b"123456");
    cmd.extend(context());
    let from_code = r.dispatch_at(&cmd, Duration::ZERO);
    assert_eq!(from_code[0], 0);
    let mut raw = vec![1, 127, 1];
    raw.extend(
        crate::spake2::password_scalar(b"123456", &[9; 16])
            .unwrap()
            .as_slice(),
    );
    raw.extend([0; 31]);
    raw.push(1);
    raw.extend([31, 30]);
    raw.extend(b"Veles Android SPAKE2 party A v1");
    raw.extend(b"Veles client SPAKE2 party B v1");
    raw.extend(context());
    assert_eq!(from_code[9..], r.dispatch_at(&raw, Duration::ZERO)[9..]);
}

fn context() -> Vec<u8> {
    let mut ctx = b"Veles SPAKE2 public context v1".to_vec();
    ctx.extend([0, 1, 0, 1, 0, 1]);
    ctx.extend([9; 16]);
    ctx.extend([1, 2]);
    ctx.extend([8; 32]);
    ctx.extend([0, 1, 1, 0, 1, 1]);
    ctx
}
fn start(role: u8) -> Vec<u8> {
    let mut cmd = vec![1, 1, role];
    cmd.extend(b"123456");
    cmd.extend(context());
    cmd
}
fn op(op: u8, handle: &[u8], body: &[u8]) -> Vec<u8> {
    let mut cmd = vec![1, op];
    cmd.extend(handle);
    cmd.extend(body);
    cmd
}

#[test]
fn dispatcher_roundtrip_replay_expiry_and_capacity() {
    let mut r = Registry::default();
    let now = Duration::ZERO;
    let a = r.dispatch_at(&start(1), now);
    let b = r.dispatch_at(&start(2), now);
    assert_eq!(a.len(), 74);
    assert_eq!(b.len(), 74);
    assert_eq!(a[0], 0);
    let ah = &a[1..9];
    let bh = &b[1..9];
    let ca = r.dispatch_at(&op(2, ah, &b[9..]), now);
    assert_eq!(ca.len(), 33);
    assert_eq!(r.dispatch_at(&op(2, bh, &a[9..]), now), [0]);
    let cb = r.dispatch_at(&op(3, bh, &ca[1..]), now);
    assert_eq!(cb.len(), 33);
    assert_eq!(r.dispatch_at(&op(3, ah, &cb[1..]), now), [0]);
    let ka = r.dispatch_at(&op(4, ah, &[]), now);
    let kb = r.dispatch_at(&op(4, bh, &[]), now);
    assert_eq!(ka.len(), 17);
    assert_eq!(ka, kb);
    assert_eq!(r.dispatch_at(&op(4, ah, &[]), now), [1]);
    let a = r.dispatch_at(&start(1), now);
    assert_eq!(
        r.dispatch_at(&op(2, &a[1..9], &b[9..]), Duration::from_secs(300)),
        [1]
    );
    for _ in 0..8 {
        assert_eq!(r.dispatch_at(&start(1), Duration::from_secs(300))[0], 0);
    }
    assert_eq!(r.dispatch_at(&start(1), Duration::from_secs(300)), [4]);
}

#[test]
fn malformed_command_destroys_referenced_state() {
    for opcode in [2, 3, 4, 5, 255] {
        let mut r = Registry::default();
        let a = r.dispatch_at(&start(1), Duration::ZERO);
        assert_eq!(
            r.dispatch_at(&op(opcode, &a[1..9], &[0]), Duration::ZERO),
            [1]
        );
        assert_eq!(r.dispatch_at(&op(5, &a[1..9], &[]), Duration::ZERO), [1]);
    }
}

#[test]
fn oversized_or_unversioned_command_destroys_only_a_referenced_handle() {
    for malform in [(|cmd| cmd[0] = 2) as fn(&mut Vec<u8>), |cmd| {
        cmd.resize(4106, 0)
    }] {
        for (opcode, survives) in [(1, true), (2, false), (5, false), (127, false)] {
            let mut r = Registry::default();
            let a = r.dispatch_at(&start(1), Duration::ZERO);
            let mut cmd = op(opcode, &a[1..9], &[]);
            malform(&mut cmd);
            assert_eq!(r.dispatch_at(&cmd, Duration::ZERO), [1]);
            let close = r.dispatch_at(&op(5, &a[1..9], &[]), Duration::ZERO);
            assert_eq!(close, [u8::from(!survives)], "opcode {opcode}");
        }
    }
}

fn confirmed_pair(r: &mut Registry) -> [Vec<u8>; 2] {
    let now = Duration::ZERO;
    let a = r.dispatch_at(&start(1), now);
    let b = r.dispatch_at(&start(2), now);
    let ca = r.dispatch_at(&op(2, &a[1..9], &b[9..]), now);
    assert_eq!(r.dispatch_at(&op(2, &b[1..9], &a[9..]), now), [0]);
    let cb = r.dispatch_at(&op(3, &b[1..9], &ca[1..]), now);
    assert_eq!(r.dispatch_at(&op(3, &a[1..9], &cb[1..]), now), [0]);
    [a[1..9].to_vec(), b[1..9].to_vec()]
}

#[test]
fn finish_and_close_end_the_execution() {
    let mut r = Registry::default();
    let [a, b] = confirmed_pair(&mut r);
    assert_eq!(r.dispatch_at(&op(4, &a, &[0]), Duration::ZERO), [1]);
    assert_eq!(r.dispatch_at(&op(4, &a, &[]), Duration::ZERO), [1]);
    assert_eq!(r.dispatch_at(&op(4, &b, &[]), Duration::ZERO).len(), 17);
    assert_eq!(r.dispatch_at(&op(5, &b, &[]), Duration::ZERO), [1]);
    let c = r.dispatch_at(&start(1), Duration::ZERO);
    assert_eq!(r.dispatch_at(&op(5, &c[1..9], &[]), Duration::ZERO), [0]);
    assert_eq!(r.dispatch_at(&op(5, &c[1..9], &[]), Duration::ZERO), [1]);
}

#[test]
fn use_does_not_extend_the_lifetime_and_a_clock_step_back_ends_it() {
    let mut r = Registry::default();
    let begin = Duration::from_secs(10);
    let a = r.dispatch_at(&start(1), begin);
    let b = r.dispatch_at(&start(2), begin);
    let last = Duration::from_millis(309_999);
    let ca = r.dispatch_at(&op(2, &a[1..9], &b[9..]), last);
    assert_eq!(r.dispatch_at(&op(2, &b[1..9], &a[9..]), last), [0]);
    let cb = r.dispatch_at(&op(3, &b[1..9], &ca[1..]), last);
    assert_eq!(r.dispatch_at(&op(3, &a[1..9], &cb[1..]), last), [0]);
    let end = Duration::from_secs(310);
    assert_eq!(r.dispatch_at(&op(4, &a[1..9], &[]), end), [1]);
    let c = r.dispatch_at(&start(1), begin);
    let earlier = Duration::from_secs(9);
    assert_eq!(r.dispatch_at(&op(5, &c[1..9], &[]), earlier), [1]);
}

#[test]
fn refused_start_uses_no_handle_and_capacity_is_checked_before_the_code() {
    let mut r = Registry::default();
    let bad_role = start(3);
    let mut bad_code = start(1);
    bad_code[3] = b'x';
    for cmd in [&bad_role, &bad_code] {
        assert_eq!(r.dispatch_at(cmd, Duration::ZERO), [1]);
    }
    for expected in 1..=8u64 {
        let started = r.dispatch_at(&start(1), Duration::ZERO);
        assert_eq!(started[1..9], expected.to_be_bytes());
    }
    assert_eq!(r.dispatch_at(&bad_code, Duration::ZERO), [4]);
    assert_eq!(r.dispatch_at(&bad_role, Duration::ZERO), [1]);
    let mut short = start(1);
    short.truncate(8);
    assert_eq!(r.dispatch_at(&short, Duration::ZERO), [1]);
}

#[cfg(feature = "conformance")]
#[test]
fn conformance_start_checks_its_input_before_the_capacity() {
    let mut r = Registry::default();
    for _ in 0..8 {
        assert_eq!(r.dispatch_at(&start(1), Duration::ZERO)[0], 0);
    }
    let mut cmd = vec![1, 127, 1];
    for _ in 0..2 {
        cmd.extend([0; 31]);
        cmd.push(1);
    }
    assert_eq!(r.dispatch_at(&cmd, Duration::ZERO), [1]);
    cmd.extend([0, 0]);
    assert_eq!(r.dispatch_at(&cmd, Duration::ZERO), [4]);
}

#[test]
fn malformed_input_campaign_is_bounded_and_never_panics() {
    let mut r = Registry::default();
    // Deterministic parser-fuzz smoke campaign, not a coverage-guided fuzz claim.
    let mut seed = 0x9382_2026_u64;
    for iteration in 0..20_000 {
        seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1);
        let len = (seed as usize) % 4200;
        let mut input = vec![0; len];
        for byte in &mut input {
            seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1);
            *byte = (seed >> 32) as u8;
        }
        if len >= 2 {
            input[0] = 1;
            input[1] = [1, 2, 3, 4, 5, 126, 255][iteration % 7];
        }
        let out = r.dispatch_at(&input, Duration::from_millis(iteration as u64));
        assert!([1, 2, 4].contains(&out[0]));
        assert_eq!(out.len(), 1);
    }
    // Structured truncation at every valid start boundary, not just random junk.
    let cmd = start(1);
    for n in 0..cmd.len() {
        assert_eq!(r.dispatch_at(&cmd[..n], Duration::from_secs(30)), [1]);
    }
}

#[test]
#[ignore = "explicit release benchmark baseline"]
fn pairing_benchmark_baseline() {
    let begin = std::time::Instant::now();
    for _ in 0..100 {
        let mut r = Registry::default();
        let now = Duration::ZERO;
        let a = r.dispatch_at(&start(1), now);
        let b = r.dispatch_at(&start(2), now);
        let ah = &a[1..9];
        let bh = &b[1..9];
        let ca = r.dispatch_at(&op(2, ah, &b[9..]), now);
        assert_eq!(r.dispatch_at(&op(2, bh, &a[9..]), now), [0]);
        let cb = r.dispatch_at(&op(3, bh, &ca[1..]), now);
        assert_eq!(r.dispatch_at(&op(3, ah, &cb[1..]), now), [0]);
        let ke = r.dispatch_at(&op(4, ah, &[]), now);
        assert_eq!(ke.len(), 17);
        assert_eq!(ke, r.dispatch_at(&op(4, bh, &[]), now));
    }
    eprintln!(
        "100 full A+B exchanges: {:?}; mean {:?}",
        begin.elapsed(),
        begin.elapsed() / 100
    );
}

const CAMPAIGN_SEED: u64 = 0x5645_4C45_5301;
const CHANGED_EXCHANGES: usize = 300;
const RANDOM_COMMANDS: usize = 20_000;

/// A small xorshift generator: the same seed gives the same campaign on every machine.
struct Seeded(u64);

impl Seeded {
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0
    }

    fn below(&mut self, bound: usize) -> usize {
        (self.next() % bound as u64) as usize
    }
}

#[derive(Clone, Copy, Debug)]
enum Change {
    FlippedPoint,
    ShortPoint,
    LongPoint,
    ForeignPoint,
    Confirmation,
    Context,
    Role,
    Handle,
    Order,
}

const CHANGES: [Change; 9] = [
    Change::FlippedPoint,
    Change::ShortPoint,
    Change::LongPoint,
    Change::ForeignPoint,
    Change::Confirmation,
    Change::Context,
    Change::Role,
    Change::Handle,
    Change::Order,
];

fn flip(random: &mut Seeded, bytes: &mut [u8]) {
    if !bytes.is_empty() {
        let at = random.below(bytes.len());
        bytes[at] ^= 1 << random.below(8);
    }
}

fn changed_point(random: &mut Seeded, change: Change, point: &[u8], foreign: &[u8]) -> Vec<u8> {
    let mut point = point.to_vec();
    match change {
        Change::FlippedPoint => flip(random, &mut point),
        Change::ShortPoint => point.truncate(random.below(point.len())),
        Change::LongPoint => point.resize(point.len() + 1 + random.below(8), 4),
        Change::ForeignPoint => point = foreign.to_vec(),
        _ => {}
    }
    point
}

/// Sends a command and takes only a documented answer: an error byte, or zero and a body.
fn documented(r: &mut Registry, command: &[u8], what: &str) -> Vec<u8> {
    let out = r.dispatch_at(command, Duration::ZERO);
    let known = out.first() == Some(&0) || (out.len() == 1 && [1, 2, 4].contains(&out[0]));
    assert!(known, "{what} input={command:02x?}");
    out
}

/// Starts both sides; the change of the context or of the role goes into the second start.
fn changed_start(
    r: &mut Registry,
    random: &mut Seeded,
    change: Change,
    what: &str,
) -> [Vec<u8>; 2] {
    let mut second = start(2);
    match change {
        Change::Context => flip(random, &mut second[9..]),
        Change::Role => second[2] = 1,
        _ => {}
    }
    [documented(r, &start(1), what), documented(r, &second, what)]
}

fn handle(started: &[u8]) -> &[u8] {
    started.get(1..9).unwrap_or(&[0; 8])
}

/// One exchange with one change. It returns the second side's public point for a later run.
fn changed_exchange(r: &mut Registry, random: &mut Seeded, foreign: &[u8], what: &str) -> Vec<u8> {
    let change = CHANGES[random.below(CHANGES.len())];
    let what = &format!("{what} change={change:?}");
    let [a, b] = changed_start(r, random, change, what);
    let (ah, mut bh) = (handle(&a).to_vec(), handle(&b).to_vec());
    let point = changed_point(random, change, b.get(9..).unwrap_or(&[]), foreign);
    let a_point = a.get(9..).unwrap_or(&[]).to_vec();
    if matches!(change, Change::Order) {
        documented(r, &op([3, 4][random.below(2)], &ah, &[]), what);
    }
    if matches!(change, Change::Handle) {
        bh.clone_from(&ah);
    }
    let ca = documented(r, &op(2, &ah, &point), what);
    documented(r, &op(2, &bh, &a_point), what);
    let mut confirmation = ca.get(1..).unwrap_or(&[]).to_vec();
    if matches!(change, Change::Confirmation) {
        flip(random, &mut confirmation);
    }
    let cb = documented(r, &op(3, &bh, &confirmation), what);
    documented(r, &op(3, &ah, cb.get(1..).unwrap_or(&[])), what);
    let keys = [
        documented(r, &op(4, &ah, &[]), what),
        documented(r, &op(4, &bh, &[]), what),
    ];
    assert!(
        keys.iter().any(|key| key == &[1]),
        "{what} gave both keys after a change"
    );
    for started in [&a, &b] {
        documented(r, &op(5, handle(started), &[]), what);
    }
    b.get(9..).unwrap_or(&[]).to_vec()
}

/// A random command; one in 64 names the live execution, which it may end.
fn random_command(random: &mut Seeded, live: &[u8]) -> Vec<u8> {
    let length = random.below(200);
    let mut command: Vec<u8> = (0..length).map(|_| random.next() as u8).collect();
    if length >= 10 {
        command[0] = 1;
        command[1] = [2, 3, 4, 5, 126, 255][random.below(6)];
        if random.below(64) == 0 {
            command[2..10].copy_from_slice(live);
        }
    }
    command
}

fn random_commands(r: &mut Registry, random: &mut Seeded, count: usize) {
    let what = "campaign random_commands seed=0x56454c455301";
    let mut live = handle(&documented(r, &start(1), what)).to_vec();
    for run in 0..count {
        let command = random_command(random, &live);
        let what = &format!("{what} run={run}");
        documented(r, &command, what);
        if command.get(2..10) == Some(live.as_slice()) {
            documented(r, &op(5, &live, &[]), what);
            live = handle(&documented(r, &start(1), what)).to_vec();
        }
    }
    documented(r, &op(5, &live, &[]), what);
}

#[test]
fn changed_exchanges_never_give_a_key() {
    let times = std::env::var("VELES_CAMPAIGN_RUNS")
        .ok()
        .and_then(|runs| runs.parse::<usize>().ok())
        .unwrap_or(1);
    let mut r = Registry::default();
    let mut random = Seeded(CAMPAIGN_SEED);
    let mut foreign = vec![4; 65];
    for run in 0..CHANGED_EXCHANGES * times {
        let what = format!("campaign changed_exchanges seed={CAMPAIGN_SEED:#x} run={run}");
        foreign = changed_exchange(&mut r, &mut random, &foreign, &what);
    }
    random_commands(&mut r, &mut random, RANDOM_COMMANDS * times);
    // No execution stayed open: all eight places are free.
    for _ in 0..8 {
        assert_eq!(r.dispatch_at(&start(1), Duration::ZERO)[0], 0);
    }
    eprintln!(
        "campaign changed_exchanges seed={CAMPAIGN_SEED:#x} runs={}",
        (CHANGED_EXCHANGES + RANDOM_COMMANDS) * times
    );
}
