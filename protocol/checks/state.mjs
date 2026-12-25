// Test-only state/authorization interpreter for the Veles protocol contract
// (OTP-02 Plan Task 4). Never imported by product code (OTP2-FIX-006).
//
// loadStates(root) parses and validates protocol/v1/states.json against
// protocol/v1/limits.json. checkProtocolTrace(trace, states) walks a trace
// fixture: every step is applied to the declared state-machine instances via
// descriptor transitions; the fixture's declared final state, per-step states
// and required effects are re-derived independently and only accepted on an
// exact match (a fixture can never make the checker "trust" its declared
// outcomes). Validation failures are explicit no-mutation results: rejected
// traces report {accepted:false, error, final_state:null, effects:[]}.
//
// Simulated protocol outcomes in trace steps (tag_ok, hmac_ok, sig_ok,
// act_mac_ok, peer_state, ...) are explicit SIMULATED inputs (OTP2-FIX-004),
// not cryptographic conformance evidence; real crypto vectors are Plan Task 5.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseJsonStrict } from "./fixture.mjs";

export const U64_MAX_STRING = "18446744073709551615";
const U64_MAX = 18446744073709551615n;

const ROLES = new Set(["phone", "client"]);
const DIRECTION_BYTES = {
  phone: { rx: "0x01", tx: "0x02" },
  client: { rx: "0x02", tx: "0x01" },
};

const GUARD_KEYS = new Set([
  "simulate",
  "attempts_below",
  "attempts_exhausted",
  "rolling_attempts_below",
  "rolling_attempts_exhausted",
  "fresh_pa_below",
  "fresh_pa_connection_exhausted",
  "fresh_pa_rolling_exhausted",
  "window_age_below",
  "window_age_at_least",
  "elapsed_at_least",
  "record_state_in",
  "class_allows",
  "class_in",
  "class_is",
  "type_is",
  "type_in_enrollment_allowlist",
  "enrollment_channel_attempt",
  "prepare_verified",
  "sequence_is_next",
  "sequence_mismatched",
  "pull_response_allowed",
  "pull_outstanding_below",
  "peer_reported",
  "push_outstanding_below",
  "push_outstanding_at_least",
  "push_retransmits_below",
  "push_retransmits_exhausted",
  "tx_rate_below",
  "tx_rate_exceeded",
]);

const LIMIT_KEYS = ["limit", "limit_s", "per_id", "max", "window_s", "per_connection", "timeout"];

class StageError extends Error {
  constructor(stage, message) {
    super(`stage=${stage}: ${message}`);
    this.stage = stage;
  }
}

function fail(stage, message) {
  throw new StageError(stage, message);
}

function invalid(message) {
  return { accepted: false, error: message, final_state: null, effects: [] };
}

// ---------- descriptor loading ----------

function machineKind(name) {
  if (name === "session") return "session";
  if (name.startsWith("durable_")) return "durable";
  if (name.endsWith("_pairing")) return "pairing";
  return "plain";
}

const KIND_RANK = { session: 0, pairing: 1, durable: 2, plain: 3 };
function kindRank(inst) {
  return KIND_RANK[inst.kind] ?? 99;
}

export function loadStates(root) {
  const read = (name) => parseJsonStrict(readFileSync(join(root, name), "utf8"), name);
  const descriptor = read("states.json");
  const limits = read("limits.json");
  validateDescriptor(descriptor, limits);
  return { descriptor, limits };
}

function requireType(name, value) {
  if (typeof value !== "string") fail("descriptor", `${name} must be a string`);
  return value;
}

const SESSION_CLASS_NAMES = new Set(["enrollment", "activation_recovery", "full_pending_peer", "full"]);

// The heartbeat-abuse threshold is doc-derived literal text ("more than 4x in
// a rolling minute"), not a limits.json entry; the suite pins the literals
// against the normative sentence.
function checkTxRateLiterals(node) {
  for (const v of [node.max, node.window_s]) {
    if (!Number.isInteger(v) || v <= 0) fail("descriptor", "tx rate guards must carry positive integer max and window_s");
  }
}

function checkLimitReference(value, limitNames) {
  if (typeof value !== "string" || !limitNames.has(value)) {
    fail("descriptor", `guard limit reference ${JSON.stringify(value)} is not defined in limits.json`);
  }
}

function checkLimits(node, limitNames, seen = new Set(), key = null) {
  if (node === null || typeof node !== "object" || seen.has(node)) return;
  seen.add(node);
  if (key === "tx_rate_below" || key === "tx_rate_exceeded") {
    checkTxRateLiterals(node);
    return;
  }
  for (const [childKey, value] of Object.entries(node)) {
    if (LIMIT_KEYS.includes(childKey)) checkLimitReference(value, limitNames);
    else checkLimits(value, limitNames, seen, childKey);
  }
}

function validateSessionClasses(d, knownType) {
  if (d.session_classes === undefined || d.session_classes === null) {
    fail("descriptor", "session_classes missing");
  }
  for (const [cls, list] of Object.entries(d.session_classes)) {
    if (!SESSION_CLASS_NAMES.has(cls)) fail("descriptor", `unknown session class ${cls}`);
    if (!Array.isArray(list)) fail("descriptor", `session class ${cls} must map to a record list`);
    for (const t of list) if (!knownType(t)) fail("descriptor", `class ${cls} references unknown record type ${t}`);
  }
}

function validateRecordTypeDirections(d, knownType) {
  for (const [t, dirs] of Object.entries(d.record_type_directions ?? {})) {
    if (t === "description") continue;
    if (!knownType(t)) fail("descriptor", `record_type_directions key ${t} is not a known record type`);
    for (const dir of dirs) {
      if (dir !== "0x01" && dir !== "0x02") fail("descriptor", `bad direction byte ${dir} for ${t}`);
    }
  }
}

function validateTypeInventories(d, knownType) {
  for (const list of [d.framework_types ?? [], d.connection_types ?? [], d.enrollment_types?.types ?? []]) {
    for (const t of list) if (!knownType(t)) fail("descriptor", `type inventory references unknown type ${t}`);
  }
}

function validateRecordTypeKeys(d, name, knownType) {
  for (const t of Object.keys(d[name] ?? {})) {
    if (t === "description") continue;
    if (!knownType(t)) fail("descriptor", `${name} key ${t} is not a known record type`);
  }
}

function validateFrameDirections(d) {
  for (const [name, direction] of Object.entries(d.frame_directions ?? {})) {
    if (name === "description") continue;
    if (!Array.isArray(direction)) fail("descriptor", "frame_directions values must be arrays");
    for (const b of direction) {
      if (b !== "0x01" && b !== "0x02") fail("descriptor", `bad frame direction ${b}`);
    }
  }
}

function validateRecordStateMachines(d, machineNames) {
  for (const [role, machine] of Object.entries(d.record_state_machines ?? {})) {
    if (!ROLES.has(role)) fail("descriptor", `record_state_machines role ${role} invalid`);
    if (!machineNames.has(machine)) fail("descriptor", `record_state_machines names unknown machine ${machine}`);
  }
}

function validateTransitionGuards(name, guards, limitNames) {
  for (const key of Object.keys(guards)) {
    if (!GUARD_KEYS.has(key)) fail("descriptor", `machine ${name}: unknown guard ${key}`);
  }
  checkLimits(guards, limitNames);
  for (const cls of guards.class_in ?? []) {
    if (!SESSION_CLASS_NAMES.has(cls)) fail("descriptor", `machine ${name}: unknown class in class_in: ${cls}`);
  }
}

function validateTransitionRoles(name, t) {
  for (const r of t.roles) {
    if (r !== "C" && r !== "P") fail("descriptor", `machine ${name}: bad role tag ${r}`);
  }
}

function validateTransition(name, t, stateSet, limitNames) {
  if (!stateSet.has(t.from)) fail("descriptor", `machine ${name}: transition from unknown state ${t.from}`);
  if (!stateSet.has(t.to)) fail("descriptor", `machine ${name}: transition to unknown state ${t.to}`);
  if (typeof t.event !== "string" || t.event.length === 0) {
    fail("descriptor", `machine ${name}: transition event invalid`);
  }
  if (!Array.isArray(t.effects)) fail("descriptor", `machine ${name}: transition effects missing`);
  for (const e of t.effects) {
    if (typeof e !== "string") fail("descriptor", `machine ${name}: effect must be a string`);
  }
  if (t.guard !== undefined) fail("descriptor", `machine ${name}: use "guards" (object) not "guard"`);
  if (t.guards !== undefined) validateTransitionGuards(name, t.guards, limitNames);
  if (t.roles !== undefined) validateTransitionRoles(name, t);
}

function validateMachine(name, machine, limitNames) {
  const stateList = machine.states;
  if (!Array.isArray(stateList) || stateList.length === 0) {
    fail("descriptor", `machine ${name}: states missing`);
  }
  const stateSet = new Set(stateList);
  if (!stateSet.has(machine.initial)) {
    fail("descriptor", `machine ${name}: initial state ${machine.initial} not declared`);
  }
  if (!Array.isArray(machine.trans)) fail("descriptor", `machine ${name}: trans missing`);
  for (const t of machine.trans) validateTransition(name, t, stateSet, limitNames);
}

function validateDescriptor(d, limits) {
  if (d.version !== 1 || d.schema !== "veles.protocol.states") {
    fail("descriptor", "states.json must declare version 1 and schema veles.protocol.states");
  }
  const limitNames = new Set(limits?.limits?.map((l) => l.name) ?? []);
  const machineNames = new Set(Object.keys(d.machines ?? {}));
  if (machineNames.size === 0) fail("descriptor", "no machines declared");

  const typeNames = new Set(Object.keys(d.record_types ?? {}));
  const knownType = (t) => typeof t === "string" && /^0x[0-9a-f]{4}$/.test(t) && typeNames.has(t);

  validateSessionClasses(d, knownType);
  validateRecordTypeDirections(d, knownType);
  validateTypeInventories(d, knownType);
  validateRecordTypeKeys(d, "record_effects", knownType);
  validateRecordTypeKeys(d, "record_flow", knownType);
  validateFrameDirections(d);
  validateRecordStateMachines(d, machineNames);
  for (const [name, machine] of Object.entries(d.machines)) validateMachine(name, machine, limitNames);

  const persisted = d.public_persisted_fields ?? {};
  if (!Array.isArray(persisted.fields)) fail("descriptor", "public_persisted_fields.fields missing");
}

// ---------- small parsing helpers ----------

function parseSequence(value) {
  if (typeof value !== "string") return null;
  if (!/^(0|[1-9][0-9]{0,19})$/.test(value)) fail("bounds", `sequence number ${JSON.stringify(value)} is not a canonical unsigned decimal string`);
  const n = BigInt(value);
  if (n > U64_MAX) fail("bounds", `sequence number ${value} exceeds the u64 maximum ${U64_MAX_STRING}`);
  return n;
}

function parseRecordType(value) {
  if (typeof value !== "string" || !/^0x[0-9a-f]{4}$/.test(value)) {
    fail("bounds", `record type ${JSON.stringify(value)} is not a 4-digit lowercase hex scalar`);
  }
  return value;
}

function limitMs(states, nameOrNumber) {
  // Numeric guards are written in SECONDS (field names *_window_s/limit_s);
  // raw numbers are scaled like named limits.
  if (typeof nameOrNumber === "number") return nameOrNumber * 1000;
  const entry = states.limits.limits.find((l) => l.name === nameOrNumber);
  if (!entry || typeof entry.value !== "number") fail("descriptor", `limits.json has no numeric limit ${JSON.stringify(nameOrNumber)}`);
  return entry.value * 1000;
}

function limitValue(states, name) {
  const entry = states.limits.limits.find((l) => l.name === name);
  if (!entry || typeof entry.value !== "number") fail("descriptor", `limits.json has no numeric limit ${JSON.stringify(name)}`);
  return entry.value;
}

// ---------- trace validation ----------

function validateSimulateShape(simulate, i) {
  if (!simulate || typeof simulate !== "object" || Array.isArray(simulate)) {
    fail("trace", `step ${i}: simulate must be an object`);
  }
  for (const [k, v] of Object.entries(simulate)) {
    if (!["string", "number", "boolean"].includes(typeof v)) {
      fail("trace", `step ${i}: simulate.${k} must be a string/number/boolean`);
    }
  }
}

function validateExpectShape(expect, i) {
  if (!expect || typeof expect !== "object" || Array.isArray(expect)) {
    fail("trace", `step ${i}: expect must be an object`);
  }
  for (const v of Object.values(expect)) {
    if (typeof v !== "string") fail("trace", `step ${i}: expect values must be strings`);
  }
}

function validateStepTarget(step, i) {
  for (const key of ["peer", "pairing_id", "connection"]) {
    if (step[key] !== undefined && (typeof step[key] !== "string" || step[key].length === 0)) {
      fail("trace", `step ${i}: ${key} must be a non-empty string`);
    }
  }
}

function validateStepShape(step, i) {
  if (!step || typeof step !== "object" || Array.isArray(step)) fail("trace", `step ${i} must be an object`);
  if (!Number.isInteger(step.t_ms) || step.t_ms < 0) fail("trace", `step ${i}: t_ms must be a non-negative integer`);
  if (typeof step.event !== "string" || step.event.length === 0 || step.event.length > 64) {
    fail("trace", `step ${i}: event must be a 1..64 character string`);
  }
  validateStepTarget(step, i);
  if (step.simulate !== undefined) validateSimulateShape(step.simulate, i);
  if (step.expect !== undefined) validateExpectShape(step.expect, i);
}

function validateTraceShape(trace) {
  if (!trace || typeof trace !== "object" || Array.isArray(trace)) fail("trace", "trace must be an object");
  if (!ROLES.has(trace.role)) fail("trace", `trace role ${JSON.stringify(trace.role)} must be "phone" or "client"`);
  if (!Array.isArray(trace.steps) || trace.steps.length === 0) fail("trace", "trace must carry a non-empty steps array");
  trace.steps.forEach((step, i) => validateStepShape(step, i));
}

// ---------- instances ----------

class Instance {
  constructor(machine, peer, state) {
    this.machine = machine;
    this.name = machine.name;
    this.peer = peer;
    this.kind = machineKind(machine.name);
    this.state = state;
    this.lastActivityT = null;
    if (this.kind === "pairing") {
      this.pairingCounter = 0;
      this.pairingId = null;
      this.windowCreatedT = null;
    this.attempts = []; // {t, id}
    this.attemptsPerId = new Map();
    this.paEmissions = []; // {t, connection}
    this.paPerConnection = new Map();
  }
  if (this.kind === "durable") {
    this.pendingCreatedT = null;
  }
  if (this.kind === "session") {
    this.class = null;
    this.nextRx = 1n; // reconnect_confirm consumed sequence 0 in each direction
    this.nextTx = 1n;
    this.outstandingPull = 0;
    this.pushOutstanding = 0;
    this.pushSentT = null;
    this.pushRetransmits = 0;
    this.prepareVerified = false; // OTP2-STA-010a/010b step 0: this session's verified prepare
    this.peerReported = null; // peer_state byte the peer's reconnect_confirm reported (OTP2-SID-001)
    this.txTimes = new Map(); // record_type hex -> [t, ...] for tx-rate guards
  }
}

  key() {
    return `${this.name}:${this.peer}`;
  }
}

function instantiateMachines(trace, descriptor) {
  const declared = trace.machines ?? [
    { machine: `${trace.role}_pairing` },
    { machine: trace.role === "phone" ? "durable_phone_record" : "durable_client_record" },
  ];
  const instances = [];
  const seen = new Set();
  for (const entry of declared) {
    if (!entry || typeof entry !== "object") fail("trace", "machines entries must be objects");
    const name = entry.machine;
    const machine = descriptor.machines[name];
    if (!machine) fail("trace", `unknown machine ${JSON.stringify(name)}`);
    const peer = entry.peer ?? "main";
    const key = `${name}:${peer}`;
    if (seen.has(key)) fail("trace", `machine instance ${key} declared twice`);
    seen.add(key);
    instances.push(new Instance({ name, ...machine }, peer, machine.initial));
  }
  return instances;
}

function overrideMachineState(key, value, instances, descriptor) {
  const machineName = key.slice(0, key.indexOf(":"));
  const machine = descriptor.machines[machineName];
  const peer = key.slice(key.indexOf(":") + 1);
  if (!machine) fail("persisted_state", `persisted state override names unknown machine ${machineName}`);
  const inst = instances.find((i) => i.name === machineName && i.peer === peer);
  if (!inst) fail("persisted_state", `persisted state override for ${key} has no declared instance`);
  if (!machine.states.includes(value)) {
    fail("persisted_state", `persisted state ${key}=${value} is not a state of ${machineName}`);
  }
  inst.state = value;
}

function requirePublicField(key, descriptor) {
  const publicFields = descriptor.public_persisted_fields?.fields ?? [];
  const publicPrefixes = descriptor.public_persisted_fields?.prefixes ?? [];
  const publicAllowed = publicFields.includes(key) || publicPrefixes.some((p) => key.startsWith(p));
  if (!publicAllowed) {
    fail(
      "persisted_state",
      `persisted state key ${JSON.stringify(key)} is not a public durable field (OTP2-CRY-019g: only public values are persisted; enrollment/activation secrets are never persisted)`,
    );
  }
}

function overridePendingCreation(target, value, instances) {
  const inst = instances.find((i) => i.key() === target);
  if (!inst) fail("persisted_state", `created_monotonic_ms override for ${target} has no declared instance`);
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0) fail("persisted_state", `created_monotonic_ms value for ${target} must be a non-negative integer string`);
  inst.pendingCreatedT = n;
}

function applyPersistedState(trace, instances, descriptor) {
  const persisted = trace.persisted_state ?? {};
  for (const [key, value] of Object.entries(persisted)) {
    if (typeof value !== "string") fail("persisted_state", `persisted state value for ${key} must be a string`);
    const isOverride = /^[a-z_]+:[a-z0-9_-]+$/.test(key);
    if (isOverride) {
      overrideMachineState(key, value, instances, descriptor);
      continue;
    }
    requirePublicField(key, descriptor);
    if (key.startsWith("created_monotonic_ms:")) {
      overridePendingCreation(key.slice("created_monotonic_ms:".length), value, instances);
    }
  }
}

// ---------- guard evaluation ----------

function guardContext(step) {
  return {
    t: step.t_ms,
    simulate: step.simulate ?? {},
    pairingId: step.pairing_id ?? null,
    connection: step.connection ?? "default",
  };
}

// Every guard check gets the guard's own value (or, for a check that covers
// several keys, the whole guards object) and the evaluation scope
// {inst, ctx, states, trace, descriptor, reasons}.

function simulateMatches(expected, { ctx, reasons }) {
  for (const [k, v] of Object.entries(expected ?? {})) {
    if (!(k in ctx.simulate) || ctx.simulate[k] !== v) {
      reasons.add("simulate");
      return false;
    }
  }
  return true;
}

function attemptsFor({ inst, ctx }) {
  return inst.attemptsPerId.get(ctx.pairingId ?? inst.pairingId ?? "unknown") ?? 0;
}

function rollingAttempts(g, { inst, ctx, states }) {
  const windowMs = limitMs(states, g.window_s);
  return inst.attempts.filter((a) => ctx.t - a.t < windowMs).length;
}

function offersOnConnection({ inst, ctx }) {
  return inst.paPerConnection.get(ctx.connection) ?? 0;
}

function rollingOffers(g, { inst, ctx, states }) {
  const windowMs = limitMs(states, g.window_s);
  return inst.paEmissions.filter((a) => ctx.t - a.t < windowMs).length;
}

function freshOfferAllowed(g, scope) {
  if (!(offersOnConnection(scope) < limitValue(scope.states, g.per_connection))) return false;
  return rollingOffers(g, scope) < limitValue(scope.states, g.max);
}

function isMissing(value) {
  return value === null || value === undefined;
}

function windowAgeBelow(g, { inst, ctx, states, reasons }) {
  if (!isMissing(inst.windowCreatedT) && ctx.t - inst.windowCreatedT < limitMs(states, g.limit_s)) return true;
  reasons.add("window_age_below");
  return false;
}

function windowAgeAtLeast(g, { inst, ctx, states, reasons }) {
  if (!isMissing(inst.windowCreatedT) && ctx.t - inst.windowCreatedT >= limitMs(states, g.limit_s)) return true;
  reasons.add("window_age_at_least");
  return false;
}

const ELAPSED_SINCE = new Map([
  ["window_created", "windowCreatedT"],
  ["last_activity", "lastActivityT"],
  ["pending_created", "pendingCreatedT"],
  ["push_sent", "pushSentT"],
]);

function elapsedAtLeast(g, { inst, ctx, states, reasons }) {
  const sinceT = inst[ELAPSED_SINCE.get(g.since)];
  if (!isMissing(sinceT) && ctx.t - sinceT >= limitMs(states, g.limit_s)) return true;
  reasons.add("elapsed_at_least");
  return false;
}

function recordStateIn(allowed, { inst, trace, descriptor }) {
  const recordMachine = descriptor.record_state_machines?.[trace.role];
  const recordInst = recordMachine
    ? inst.parent?.find((i) => i.name === recordMachine && i.peer === inst.peer)
    : null;
  if (!recordInst) return false;
  return allowed.includes(recordInst.state);
}

// The session machine reads its own class; other machines read the class
// fixed on the session instance of the same peer (OTP2-SID-001).
function sessionClassFor(inst) {
  const sessionInst =
    inst.kind === "session" ? inst : (inst.parent ?? []).find((i) => i.kind === "session" && i.peer === inst.peer);
  return sessionInst?.class ?? null;
}

function classAllowsType(sessionClass, type, origin, descriptor) {
  if (type === null) return false;
  if ((descriptor.framework_types ?? []).includes(type)) return true;
  if ((descriptor.connection_types ?? []).includes(type)) return true;
  return (
    (descriptor.session_classes?.[sessionClass] ?? []).includes(type) &&
    (descriptor.record_type_directions?.[type] ?? []).includes(origin)
  );
}

function classMatches(guards, { inst, ctx, trace, descriptor }) {
  const sessionClass = sessionClassFor(inst);
  if (!sessionClass) return guards.class_allows !== true;
  const origin = DIRECTION_BYTES[trace.role][inst.pendingOrientation === "tx" ? "tx" : "rx"];
  const allowed = classAllowsType(sessionClass, recordTypeOf(ctx.simulate), origin, descriptor);
  if (guards.class_allows !== undefined && guards.class_allows !== allowed) return false;
  if (guards.class_in !== undefined && !guards.class_in.includes(sessionClass)) return false;
  return guards.class_is === undefined || guards.class_is === sessionClass;
}

function typeIs(expected, { ctx }) {
  const type = recordTypeOf(ctx.simulate);
  return type !== null && type === expected;
}

// True only when the endpoint's pairing machine is mid-enrollment on the
// original enrollment connection (OTP2-CRY-020a); session-machine traces
// never satisfy it, so recovery-session records cannot erase pending
// trust material.
function inEnrollmentChannel(attemptStates, { inst }) {
  const pairInst = (inst.parent ?? []).find((i) => i.kind === "pairing" && i.peer === inst.peer);
  const statesList = Array.isArray(attemptStates) ? attemptStates : [];
  return !!pairInst && statesList.includes(pairInst.state);
}

function enrollmentAllowlistMatches(expected, { ctx, descriptor }) {
  const type = recordTypeOf(ctx.simulate);
  if (type === null) return false;
  return (descriptor.enrollment_types?.types ?? []).includes(type) === expected;
}

function simulatedSequence(ctx) {
  return ctx.simulate.sequence === undefined ? null : parseSequence(ctx.simulate.sequence);
}

function nextSequence(inst) {
  return inst.pendingOrientation === "tx" ? inst.nextTx : inst.nextRx;
}

function sequenceIsNext(_, { inst, ctx }) {
  const seq = simulatedSequence(ctx);
  return seq !== null && seq === nextSequence(inst);
}

function sequenceMismatched(_, { inst, ctx }) {
  const seq = simulatedSequence(ctx);
  return seq !== null && seq !== nextSequence(inst);
}

function txRateMatches(guards, { inst, ctx, states }) {
  const type = recordTypeOf(ctx.simulate);
  const prior = type === null ? [] : (inst.txTimes.get(type) ?? []);
  const windowMs = limitMs(
    states,
    guards.tx_rate_below?.window_s ?? guards.tx_rate_exceeded?.window_s,
  );
  const rolling = prior.filter((t0) => ctx.t - t0 < windowMs).length;
  const maxKey = guards.tx_rate_below?.max ?? guards.tx_rate_exceeded?.max;
  if (guards.tx_rate_below !== undefined && !(rolling < maxKey)) return false;
  return guards.tx_rate_exceeded === undefined || rolling >= maxKey;
}

// The order is the evaluation order: a guard that fails ends the evaluation,
// so it decides which reasons are recorded and which malformed input is seen.
const GUARD_CHECKS = [
  ["simulate", simulateMatches],
  ["attempts_below", (g, s) => attemptsFor(s) < limitValue(s.states, g)],
  ["attempts_exhausted", (g, s) => attemptsFor(s) >= limitValue(s.states, g)],
  ["rolling_attempts_below", (g, s) => rollingAttempts(g, s) < limitValue(s.states, g.max)],
  ["rolling_attempts_exhausted", (g, s) => rollingAttempts(g, s) >= limitValue(s.states, g.max)],
  ["fresh_pa_below", freshOfferAllowed],
  ["fresh_pa_connection_exhausted", (g, s) => offersOnConnection(s) >= limitValue(s.states, g)],
  ["fresh_pa_rolling_exhausted", (g, s) => rollingOffers(g, s) >= limitValue(s.states, g.max)],
  ["window_age_below", windowAgeBelow],
  ["window_age_at_least", windowAgeAtLeast],
  ["elapsed_at_least", elapsedAtLeast],
  ["record_state_in", recordStateIn],
  [["class_allows", "class_in", "class_is"], classMatches],
  ["type_is", typeIs],
  ["enrollment_channel_attempt", inEnrollmentChannel],
  ["type_in_enrollment_allowlist", enrollmentAllowlistMatches],
  // OTP2-STA-010a/010b: a commit may be sent only after this session's
  // enrollment_prepare MAC verified (session-kind instances carry the flag;
  // other instances have no flag and can never satisfy it).
  ["prepare_verified", (g, { inst }) => inst.prepareVerified === g],
  // OTP2-SID-001/STA-010b step 0: the exact peer-reported byte observed on
  // this session's reconnect_confirm (e.g. the phone prepares only for a
  // client that reported below-active).
  ["peer_reported", (g, { inst }) => (inst.peerReported ?? null) === g],
  ["sequence_is_next", sequenceIsNext],
  ["sequence_mismatched", sequenceMismatched],
  ["pull_response_allowed", (_, { inst }) => inst.outstandingPull > 0],
  ["pull_outstanding_below", (g, { inst, states }) => inst.outstandingPull < limitValue(states, g)],
  ["push_outstanding_below", (g, { inst, states }) => inst.pushOutstanding < limitValue(states, g)],
  ["push_outstanding_at_least", (_, { inst }) => inst.pushOutstanding > 0],
  ["push_retransmits_below", (g, { inst, states }) => inst.pushRetransmits < limitValue(states, g)],
  ["push_retransmits_exhausted", (g, { inst, states }) => inst.pushRetransmits >= limitValue(states, g)],
  [["tx_rate_below", "tx_rate_exceeded"], txRateMatches],
];

function guardHolds([keys, check], guards, scope) {
  if (Array.isArray(keys)) {
    return keys.every((key) => guards[key] === undefined) || check(guards, scope);
  }
  return guards[keys] === undefined || check(guards[keys], scope);
}

function evaluateGuards(guards, scope) {
  return GUARD_CHECKS.every((entry) => guardHolds(entry, guards, scope));
}

function recordTypeOf(sim) {
  if (sim.record_type === undefined) return null;
  return parseRecordType(sim.record_type);
}

// ---------- transition application ----------

function resetSessionSlot(inst) {
  inst.class = null;
  inst.nextRx = 1n;
  inst.nextTx = 1n;
  inst.outstandingPull = 0;
  inst.pushOutstanding = 0;
  inst.pushSentT = null;
  inst.pushRetransmits = 0;
  inst.prepareVerified = false;
  inst.peerReported = null;
  inst.txTimes = new Map();
}

function consumeAttempt(inst, ctx) {
  const id = ctx.pairingId ?? inst.pairingId ?? "unknown";
  inst.attempts.push({ t: ctx.t, id });
  inst.attemptsPerId.set(id, (inst.attemptsPerId.get(id) ?? 0) + 1);
}

function recordPairingOffer(inst, ctx) {
  inst.paEmissions.push({ t: ctx.t, connection: ctx.connection });
  inst.paPerConnection.set(ctx.connection, (inst.paPerConnection.get(ctx.connection) ?? 0) + 1);
}

function setSessionClass(inst, ctx, effect) {
  inst.class = effect.slice("set_class_".length);
}

// OTP2-SID-001: bookkeeping of the peer's reported byte on class-fix rows;
// the byte itself is also stored by observePeerState (a fixture may rely on
// either encoding).
function setPeerReported(inst, ctx, effect) {
  if (inst.kind === "session") {
    inst.peerReported = effect.endsWith("0x01") ? "0x01" : "0x02";
  }
}

function seekCounters(inst, ctx) {
  if (ctx.simulate.rx_next !== undefined) inst.nextRx = parseSequence(ctx.simulate.rx_next);
  if (ctx.simulate.tx_next !== undefined) inst.nextTx = parseSequence(ctx.simulate.tx_next);
}

// Effects that change the instance; every other effect is only reported.
const EFFECT_HANDLERS = new Map([
  ["generate_pairing_id_and_code", (inst, ctx) => {
    inst.pairingCounter += 1;
    inst.pairingId = `pid${inst.pairingCounter}`;
    inst.windowCreatedT = ctx.t;
  }],
  ["consume_attempt", consumeAttempt],
  ["emit_pairing_offer", recordPairingOffer],
  ["reset_session_slot", resetSessionSlot],
  ["advance_rx_sequence", (inst, ctx) => {
    inst.nextRx = parseSequence(ctx.simulate.sequence) + 1n;
  }],
  ["advance_tx_sequence", (inst, ctx) => {
    inst.nextTx = parseSequence(ctx.simulate.sequence) + 1n;
  }],
  ["set_class_full", setSessionClass],
  ["set_class_activation_recovery", setSessionClass],
  ["set_class_full_pending_peer", setSessionClass],
  ["set_class_enrollment", setSessionClass],
  // OTP2-STA-010a/010b step 0: the enrollment_prepare MAC of the CURRENT
  // session verified — the commit gate is open for this session only
  // (cleared with its slot on reset/teardown).
  ["prepare_verified", (inst) => {
    if (inst.kind === "session") inst.prepareVerified = true;
  }],
  ["peer_state_reported_0x01", setPeerReported],
  ["peer_state_reported_0x02", setPeerReported],
  ["test_probe_counter_seek", seekCounters],
  ["push_retransmitted", (inst, ctx) => {
    inst.pushRetransmits += 1;
    inst.pushSentT = ctx.t;
  }],
  ["push_queue_dropped", (inst) => {
    inst.pushOutstanding = 0;
    inst.pushRetransmits = 0;
    inst.pushSentT = null;
  }],
]);

// OTP2-SID-001 bookkeeping: the peer's reported peer_state byte is observed
// from ANY received reconnect_confirm on a session instance (independent of
// the matched row's declared effects, so class-fix rows and later send-time
// guards agree).
function observePeerState(inst, step, ctx) {
  if (
    inst.kind === "session" &&
    (step.event === "reconnect_confirm" ||
      (step.event === "protected_record" && recordTypeOf(ctx.simulate) === "0x0001"))
  ) {
    inst.peerReported = typeof ctx.simulate.peer_state === "string" ? ctx.simulate.peer_state : null;
  }
}

function isRecordEvent(step) {
  return step.event === "protected_record" || step.event === "send_protected_record";
}

function pushMissing(effects, names) {
  for (const name of names) {
    if (name && !effects.includes(name)) effects.push(name);
  }
}

// Effect mapping is either a plain string or an object with an `always`
// effect plus flag-conditional extras (OTP2-REC-031: the canonical
// response_to_pull flag adds the blocked-response/settle effects only when
// the flag is set).
function applyMappedEffects(mapped, ctx, effects) {
  if (!mapped) return;
  pushMissing(effects, typeof mapped === "string" ? [mapped] : [mapped.always]);
  if (!mapped.on_flag || typeof mapped.on_flag !== "object") return;
  if (ctx.simulate[mapped.on_flag.flag] !== true) return;
  for (const name of mapped.on_flag.effects ?? []) {
    if (!effects.includes(name)) effects.push(name);
  }
}

function incrementCounter(inst, counter, t) {
  if (counter === "outstanding_pull") inst.outstandingPull += 1;
  if (counter === "outstanding_push") {
    inst.pushOutstanding += 1;
    inst.pushSentT = t;
  }
}

// The dec never underflows (stale reports keep bookkeeping intact).
function decrementCounter(inst, counter) {
  if (counter === "outstanding_pull") inst.outstandingPull = Math.max(0, inst.outstandingPull - 1);
  if (counter === "outstanding_push") inst.pushOutstanding = Math.max(0, inst.pushOutstanding - 1);
}

function applyRecordFlow(inst, flow, step, ctx) {
  if (!flow) return;
  incrementCounter(inst, flow.inc, ctx.t);
  decrementCounter(inst, flow.dec);
  // Conditional settlement (OTP2-REC-031): a descriptor flow may dec a
  // counter only when a declared simulate flag is boolean true
  // (e.g. phone_policy_state's canonical response_to_pull flag).
  if (flow.dec_if_flag) {
    const { flag, counter } = flow.dec_if_flag;
    if (ctx.simulate[flag] === true) decrementCounter(inst, counter);
  }
  if (flow.event_known_settles && step.event === "protected_record" && ctx.simulate.event_known !== false) {
    inst.pushOutstanding = 0;
    inst.pushRetransmits = 0; // settled push ends its retransmission cycle
  }
}

// Tx-rate bookkeeping (heartbeat threshold pinning): record accepted tx times
// per record type.
function recordTxTime(inst, type, t) {
  const times = inst.txTimes.get(type) ?? [];
  times.push(t);
  inst.txTimes.set(type, times);
}

function requireBooleanEventKnown(type, simulate) {
  if (type === "0x0204" && simulate.event_known !== undefined && typeof simulate.event_known !== "boolean") {
    fail("bounds", "simulate.event_known must be a boolean");
  }
}

// Accepted session records: descriptor-declared per-type effect, flow
// bookkeeping (pull/push outstanding), and event-ack settlement semantics.
function applySessionRecord(inst, t, step, ctx, descriptor, effects) {
  const type = recordTypeOf(ctx.simulate);
  if (type === null) return;
  applyMappedEffects(descriptor.record_effects?.[type], ctx, effects);
  applyRecordFlow(inst, descriptor.record_flow?.[type], step, ctx);
  if (t.effects.includes("record_sent")) recordTxTime(inst, type, ctx.t);
  requireBooleanEventKnown(type, ctx.simulate);
}

function applyTransition(inst, t, step, ctx, descriptor, effects) {
  observePeerState(inst, step, ctx);
  for (const effect of t.effects) {
    EFFECT_HANDLERS.get(effect)?.(inst, ctx, effect);
    effects.push(effect);
  }
  const isSessionRecord =
    inst.kind === "session" &&
    isRecordEvent(step) &&
    (t.effects.includes("record_accepted") || t.effects.includes("record_sent"));
  if (isSessionRecord) applySessionRecord(inst, t, step, ctx, descriptor, effects);

  if (inst.kind === "durable" && t.to === "pending" && inst.pendingCreatedT === null) {
    inst.pendingCreatedT = ctx.t;
  }
  inst.lastActivityT = ctx.t;
  inst.state = t.to;
}

// ---------- main entry point ----------

export function checkProtocolTrace(trace, states) {
  try {
    return runTrace(trace, states);
  } catch (e) {
    if (e instanceof StageError) return invalid(e.message);
    return invalid(`stage=trace: ${e?.message ?? String(e)}`);
  }
}

function groupByPeer(instances) {
  const byPeer = new Map();
  for (const inst of instances) {
    if (!byPeer.has(inst.peer)) byPeer.set(inst.peer, []);
    byPeer.get(inst.peer).push(inst);
  }
  return byPeer;
}

// Deterministic application order: session state (which reads the durable
// record state to fix the session class) is evaluated before the durable
// record machines update, so a class decision and a same-step record
// upgrade can never leak into each other.
function orderedTargets(byPeer, step, stepIndex) {
  const peer = step.peer ?? "main";
  const targets = byPeer.get(peer);
  if (!targets || targets.length === 0) {
    fail("trace", `step ${stepIndex}: event targets peer ${JSON.stringify(peer)} which has no declared instance`);
  }
  return [...targets].sort(
    (a, b) => kindRank(a) - kindRank(b) || a.peer.localeCompare(b.peer) || a.name.localeCompare(b.name),
  );
}

function requireEventCount(n) {
  if (typeof n !== "number" || !Number.isInteger(n) || n < 0 || n > 5) {
    fail("bounds", `pull_events event_count must be an integer 0..5 (otp_events_global), got ${JSON.stringify(n)}`);
  }
}

// Bound checks for simulated record bodies (stage=bounds).
function checkRecordBounds(step) {
  if (!isRecordEvent(step) || step.simulate?.record_type === undefined) return;
  const type = parseRecordType(step.simulate.record_type);
  if (type === "0x0202" && step.simulate.event_count !== undefined) requireEventCount(step.simulate.event_count);
  requireBooleanEventKnown(type, step.simulate);
}

// Cross-check declared per-step states against the recomputation.
function checkStepExpectations(step, stepIndex, instances) {
  if (step.expect === undefined) return;
  for (const [key, declared] of Object.entries(step.expect)) {
    const inst = instances.find((x) => x.key() === key);
    if (!inst) fail("trace", `step ${stepIndex}: expect names undeclared instance ${key}`);
    if (inst.state !== declared) {
      fail(
        "expectation",
        `step ${stepIndex}: declared state ${key}=${declared} contradicts the descriptor-derived state ${inst.state}`,
      );
    }
  }
}

function finalStateOf(instances) {
  const ordered = [...instances].sort(
    (a, b) => (a.peer === b.peer ? a.name.localeCompare(b.name) : a.peer.localeCompare(b.peer)),
  );
  return ordered.map((i) => `${i.key()}=${i.state}`).join(";");
}

function runTrace(trace, states) {
  const descriptor = states.descriptor;
  validateTraceShape(trace);
  const instances = instantiateMachines(trace, descriptor);
  applyPersistedState(trace, instances, descriptor);

  const byPeer = groupByPeer(instances);
  for (const inst of instances) inst.parent = instances;

  const effects = [];
  let prevT = null;

  for (let i = 0; i < trace.steps.length; i++) {
    const step = trace.steps[i];
    if (prevT !== null && step.t_ms < prevT) {
      fail("time", `step ${i}: t_ms ${step.t_ms} precedes the previous step's ${prevT} (monotonic trace times)`);
    }
    prevT = step.t_ms;

    const ordered = orderedTargets(byPeer, step, i);
    checkRecordBounds(step);
    for (const inst of ordered) {
      applyStepToInstance(inst, step, i, states, trace, descriptor, effects);
    }
    checkStepExpectations(step, i, instances);
  }

  return { accepted: true, error: null, final_state: finalStateOf(instances), effects };
}

// Role/context mismatch: a frame that can never arrive at this endpoint's
// inbound direction is rejected, never ignored. Pairing machines apply their
// declared generic pre-auth policy and, while a pairing execution is in
// flight, disconnect the current connection (ephemeral state erased, window
// and attempt budget persist); the session machine tears the (possibly
// authenticated) session down (OTP2-ENC-004).
function isDirectionMismatch(inst, step, trace, descriptor) {
  const frameDirs = descriptor.frame_directions?.[step.event];
  if (frameDirs === undefined || (inst.kind !== "pairing" && inst.kind !== "session")) return false;
  return !frameDirs.includes(DIRECTION_BYTES[trace.role].rx);
}

function applyDirectionMismatch(inst, step, descriptor, effects) {
  const policy = descriptor.machines[inst.name]?.on_direction_mismatch;
  inst.lastActivityT = step.t_ms;
  if (!policy) return;
  for (const e of policy.effects) effects.push(e);
  if (!policy.to) return;
  const inFlight = (policy.flight_states ?? []).includes(inst.state);
  if (inst.kind === "session" || inFlight) inst.state = policy.to;
}

// Record events must declare their type once it matters for authorization.
function requireDeclaredType(inst, step, stepIndex) {
  if (!isRecordEvent(step)) return;
  const type = recordTypeOf(step.simulate ?? {});
  if (inst.kind === "session" && type === null) {
    fail("trace", `step ${stepIndex}: record event on the session machine must declare simulate.record_type`);
  }
  if (inst.kind === "pairing" && type === null && needsType(step)) {
    fail("trace", `step ${stepIndex}: enrollment-channel record event must declare simulate.record_type`);
  }
}

// A dead session slot (closed or terminated) ignores process/timer events
// (pending_expiry, revoke, ...) — the slot itself is gone — but still
// surfaces protocol messages, handshake frames and self-actions, so
// post-teardown records and mis-modeled actions reject loudly.
const DEAD_SLOT_IGNORED = new Set([
  "pending_expiry", "window_expired", "process_load", "inactivity_timeout",
  "idle_timeout", "cancel_pairing", "connection_lost", "revoke", "close_connection",
]);

function isIgnoredByDeadSlot(inst, step) {
  return (
    inst.kind === "session" &&
    (inst.state === "closed" || inst.state === "terminated") &&
    DEAD_SLOT_IGNORED.has(step.event)
  );
}

const TIME_GUARDS = new Set(["elapsed_at_least", "window_age_below"]);

// Returns the first transition whose guards hold, else null and whether time
// guards alone refused every candidate.
function matchTransition(candidates, inst, step, scope) {
  const roleTag = scope.trace.role === "phone" ? "P" : "C";
  let allTimeOnly = true;
  for (const t of candidates) {
    if (t.roles !== undefined && !t.roles.includes(roleTag)) {
      allTimeOnly = false;
      continue;
    }
    inst.pendingOrientation =
      step.event === "send_protected_record" || step.event === "push_retransmit" ? "tx" : "rx";
    const reasons = new Set();
    if (evaluateGuards(t.guards ?? {}, { ...scope, inst, reasons })) return { matched: t, allTimeOnly };
    if (reasons.size === 0 || ![...reasons].every((k) => TIME_GUARDS.has(k))) allTimeOnly = false;
  }
  return { matched: null, allTimeOnly };
}

function applyStepToInstance(inst, step, stepIndex, states, trace, descriptor, effects) {
  const ctx = guardContext(step);

  if (isDirectionMismatch(inst, step, trace, descriptor)) {
    applyDirectionMismatch(inst, step, descriptor, effects);
    return;
  }
  requireDeclaredType(inst, step, stepIndex);
  if (isIgnoredByDeadSlot(inst, step)) return;

  const candidates = descriptor.machines[inst.name].trans.filter(
    (t) => t.from === inst.state && t.event === step.event,
  );
  if (candidates.length === 0) {
    if (inst.kind === "durable") return; // passive state container: events it does not model leave it untouched
    fail(
      "transition",
      `step ${stepIndex}: no protocol transition for event ${JSON.stringify(step.event)} from state ${inst.name}:${inst.peer}=${inst.state} (OTP2-ENC-004: never silent continuation)`,
    );
  }

  const { matched, allTimeOnly } = matchTransition(candidates, inst, step, { ctx, states, trace, descriptor });
  if (matched) {
    applyTransition(inst, matched, step, ctx, descriptor, effects);
    return;
  }
  // Passive state container: candidate transitions exist but none matched —
  // the durable record is simply untouched by this event. Cross-checks come
  // from declared final states and per-step expects.
  if (inst.kind === "durable") return;
  if (allTimeOnly) {
    fail(
      "time",
      `step ${stepIndex}: declared timer event ${JSON.stringify(step.event)} at ${inst.name}:${inst.peer}=${inst.state} fires before its monotonic bound (t_ms=${step.t_ms})`,
    );
  }
  fail(
    "transition",
    `step ${stepIndex}: every candidate transition for ${JSON.stringify(step.event)} at ${inst.name}:${inst.peer}=${inst.state} failed its guards`,
  );
}

function needsType(step) {
  // On the enrollment channel only authorization-relevant record events need a
  // type; other named frame events do not.
  return (
    step.event === "protected_record" ||
    step.event === "send_protected_record"
  );
}
// ---------- checkResourceTrace: multi-peer resource-ceiling accounting ----------
// Test-only trace utility for the phone-side GATT/record resource ceilings of
// veles-v1.md section 9 (OTP2-GAT-004, OTP2-GAT-012, OTP2-REC-032) plus the
// record-size bound (OTP2-CRY-016c). All numeric ceilings come from
// limits.json; allocation is bounded BEFORE buffers are accounted: an offer
// that would exceed a ceiling is refused (the NEWEST offer; existing
// allocations and other peers are never disturbed) and recorded in
// `refusals`. Release accounting: completion, discard and disconnect free
// their allocations back to the peer and global pools. A structurally
// impossible step (completing an unknown/already-freed transaction,
// disconnecting an unknown peer, draining an empty queue) rejects the trace
// with stage=resource. This checker does NOT model fragment framing itself
// (protocol/v1/binary-layouts.json + contract.test.mjs cover the wire format).

const RESOURCE_EVENTS = new Set([
  "client_connect",
  "client_disconnect",
  "fragment_open",
  "fragment_complete",
  "fragment_discard",
  "queue_offer",
  "queue_pop",
]);

export function checkResourceTrace(trace, states) {
  try {
    return runResourceTrace(trace, states);
  } catch (e) {
    if (e instanceof StageError) return { accepted: false, error: e.message, accounting: null, refusals: null };
    return { accepted: false, error: `stage=resource: ${e?.message ?? String(e)}`, accounting: null, refusals: null };
  }
}

function resourceFail(message) {
  fail("resource", message);
}

function resourceCaps(states) {
  const cap = (name) => limitValue(states, name);
  return {
    clients: cap("gatt_max_clients"),
    incompletePerPeer: cap("reassembly_incomplete_max_per_peer"),
    bytesPerPeer: cap("reassembly_bytes_max_per_peer"),
    incompleteGlobal: cap("reassembly_incomplete_max_global"),
    bytesGlobal: cap("reassembly_bytes_max_global"),
    queueMessagesPerPeer: cap("deliver_queue_messages_max_per_peer"),
    queueBytesPerPeer: cap("deliver_queue_bytes_max_per_peer"),
    queueMessagesGlobal: cap("deliver_queue_messages_max_global"),
    queueBytesGlobal: cap("deliver_queue_bytes_max_global"),
    recordBytes: cap("record_max_bytes"),
  };
}

function incompleteBytes(p) {
  return [...p.incomplete.values()].reduce((a, b) => a + b, 0);
}

function requirePositiveBytes(step, i) {
  if (!Number.isInteger(step.bytes) || step.bytes <= 0) resourceFail(`step ${i}: ${step.event} bytes must be a positive integer`);
}

class ResourceLedger {
  constructor() {
    this.peers = new Map(); // peer -> {incomplete: Map(tx_id -> bytes), queue: [bytes], queueBytes, connected}
    this.incomplete = 0;
    this.bytes = 0;
    this.queueMessages = 0;
    this.queueBytes = 0;
    this.refusals = [];
    this.releases = [];
  }

  peerState(peer) {
    if (typeof peer !== "string" || peer.length === 0) resourceFail("peer must be a non-empty string");
    let p = this.peers.get(peer);
    if (!p) {
      p = { incomplete: new Map(), queue: [], queueBytes: 0, connected: false };
      this.peers.set(peer, p);
    }
    return p;
  }

  connectedClients() {
    return [...this.peers.values()].filter((p) => p.connected).length;
  }

  connect(step, i, caps) {
    const connected = this.connectedClients();
    if (connected >= caps.clients) {
      this.refusals.push(`step ${i}: client_connect ${JSON.stringify(step.peer)} refused: ${connected} clients already connected (gatt_max_clients=${caps.clients}), no allocation`);
      return;
    }
    this.peerState(step.peer).connected = true;
  }

  disconnect(step, i) {
    const { peer } = step;
    const p = this.peers.get(peer);
    if (!p || !p.connected) resourceFail(`step ${i}: disconnect for unknown or unconnected peer ${JSON.stringify(peer)}`);
    const bytes = incompleteBytes(p);
    this.incomplete -= p.incomplete.size;
    this.bytes -= bytes;
    this.queueMessages -= p.queue.length;
    this.queueBytes -= p.queueBytes;
    this.releases.push(
      `step ${i}: disconnect ${JSON.stringify(peer)} released ${p.incomplete.size} incomplete tx (${bytes} B) and ${p.queue.length} queued msgs (${p.queueBytes} B)`,
    );
    this.peers.delete(peer);
  }

  // Refusals that need no look at the peer's allocations.
  oversizeRefusal(step, caps) {
    if (step.bytes > caps.recordBytes) return `${step.bytes} B exceeds record_max_bytes=${caps.recordBytes}`;
    if (step.bytes > caps.bytesPerPeer) return `${step.bytes} B exceeds reassembly_bytes_max_per_peer=${caps.bytesPerPeer}`;
    return null;
  }

  reassemblyRefusal(p, step, caps) {
    const peerBytes = incompleteBytes(p);
    if (p.incomplete.size >= caps.incompletePerPeer) {
      return `${p.incomplete.size} incomplete tx already (reassembly_incomplete_max_per_peer=${caps.incompletePerPeer})`;
    }
    if (peerBytes + step.bytes > caps.bytesPerPeer) {
      return `${peerBytes}+${step.bytes} B would exceed reassembly_bytes_max_per_peer=${caps.bytesPerPeer}`;
    }
    if (this.incomplete >= caps.incompleteGlobal) {
      return `${this.incomplete} incomplete tx globally (reassembly_incomplete_max_global=${caps.incompleteGlobal})`;
    }
    if (this.bytes + step.bytes > caps.bytesGlobal) {
      return `${this.bytes}+${step.bytes} B would exceed reassembly_bytes_max_global=${caps.bytesGlobal}`;
    }
    return null;
  }

  openFragment(step, i, caps) {
    const where = `step ${i}: fragment_open ${JSON.stringify(step.peer)}`;
    const p = this.peerState(step.peer);
    requirePositiveBytes(step, i);
    const oversize = this.oversizeRefusal(step, caps);
    if (oversize !== null) {
      this.refusals.push(`${where} tx ${JSON.stringify(step.tx_id)} refused: ${oversize}, no allocation`);
      return;
    }
    if (!p.connected) resourceFail(`step ${i}: fragment_open for unconnected peer ${JSON.stringify(step.peer)}`);
    const refusal = this.reassemblyRefusal(p, step, caps);
    if (refusal !== null) {
      this.refusals.push(`${where} refused: ${refusal}, no allocation`);
      return;
    }
    p.incomplete.set(String(step.tx_id), step.bytes);
    this.incomplete += 1;
    this.bytes += step.bytes;
  }

  closeFragment(step, i) {
    const { peer } = step;
    const p = this.peers.get(peer);
    const key = String(step.tx_id);
    if (!p || !p.incomplete.has(key)) resourceFail(`step ${i}: ${step.event} for unknown or already-freed tx ${JSON.stringify(step.tx_id)} of peer ${JSON.stringify(peer)}`);
    const bytes = p.incomplete.get(key);
    p.incomplete.delete(key);
    this.incomplete -= 1;
    this.bytes -= bytes;
    this.releases.push(`step ${i}: ${step.event} ${JSON.stringify(peer)} tx ${JSON.stringify(step.tx_id)} freed ${bytes} B`);
  }

  queueRefusal(p, step, caps) {
    if (p.queue.length >= caps.queueMessagesPerPeer) {
      return `${p.queue.length} msgs queued (deliver_queue_messages_max_per_peer=${caps.queueMessagesPerPeer})`;
    }
    if (p.queueBytes + step.bytes > caps.queueBytesPerPeer) {
      return `${p.queueBytes}+${step.bytes} B would exceed deliver_queue_bytes_max_per_peer=${caps.queueBytesPerPeer}`;
    }
    if (this.queueMessages >= caps.queueMessagesGlobal) {
      return `${this.queueMessages} msgs queued globally (deliver_queue_messages_max_global=${caps.queueMessagesGlobal})`;
    }
    if (this.queueBytes + step.bytes > caps.queueBytesGlobal) {
      return `${this.queueBytes}+${step.bytes} B would exceed deliver_queue_bytes_max_global=${caps.queueBytesGlobal}`;
    }
    return null;
  }

  offer(step, i, caps) {
    const p = this.peerState(step.peer);
    requirePositiveBytes(step, i);
    if (!p.connected) resourceFail(`step ${i}: queue_offer for unconnected peer ${JSON.stringify(step.peer)}`);
    const refusal = this.queueRefusal(p, step, caps);
    if (refusal !== null) {
      this.refusals.push(`step ${i}: queue_offer ${JSON.stringify(step.peer)} refused: ${refusal}, newest not enqueued`);
      return;
    }
    p.queue.push(step.bytes);
    p.queueBytes += step.bytes;
    this.queueMessages += 1;
    this.queueBytes += step.bytes;
  }

  pop(step, i) {
    const { peer } = step;
    const p = this.peers.get(peer);
    if (!p || !p.connected) resourceFail(`step ${i}: queue_pop for unknown or unconnected peer ${JSON.stringify(peer)}`);
    if (p.queue.length === 0) resourceFail(`step ${i}: queue_pop for empty queue of ${JSON.stringify(peer)}`);
    const bytes = p.queue.shift();
    p.queueBytes -= bytes;
    this.queueMessages -= 1;
    this.queueBytes -= bytes;
    this.releases.push(`step ${i}: queue_pop ${JSON.stringify(peer)} drained ${bytes} B`);
  }

  apply(step, i, caps) {
    switch (step.event) {
      case "client_connect":
        return this.connect(step, i, caps);
      case "client_disconnect":
        return this.disconnect(step, i);
      case "fragment_open":
        return this.openFragment(step, i, caps);
      case "fragment_complete":
      case "fragment_discard":
        return this.closeFragment(step, i);
      case "queue_offer":
        return this.offer(step, i, caps);
      case "queue_pop":
        return this.pop(step, i);
      default:
        return resourceFail(`step ${i}: unhandled resource event ${JSON.stringify(step.event)}`);
    }
  }

  accounting() {
    const perPeer = {};
    for (const [peer, p] of this.peers) {
      perPeer[peer] = {
        connected: p.connected,
        incomplete_tx: p.incomplete.size,
        reassembly_bytes: incompleteBytes(p),
        queued_msgs: p.queue.length,
        queued_bytes: p.queueBytes,
      };
    }
    return {
      connected_clients: this.connectedClients(),
      totals: {
        reassembly_incomplete_global: this.incomplete,
        reassembly_bytes_global: this.bytes,
        queued_msgs_global: this.queueMessages,
        queued_bytes_global: this.queueBytes,
      },
      per_peer: perPeer,
    };
  }
}

function runResourceTrace(trace, states) {
  if (!trace || typeof trace !== "object" || Array.isArray(trace)) resourceFail("trace must be an object");
  if (!Array.isArray(trace.steps) || trace.steps.length === 0) resourceFail("trace must carry a non-empty steps array");
  const ledger = new ResourceLedger();
  let prevT = null;

  for (let i = 0; i < trace.steps.length; i++) {
    const step = trace.steps[i];
    if (!step || typeof step !== "object") resourceFail(`step ${i} must be an object`);
    if (prevT !== null && (typeof step.t_ms !== "number" || step.t_ms < prevT)) {
      resourceFail(`step ${i}: t_ms must be a non-decreasing number (monotonic resource trace)`);
    }
    prevT = step.t_ms ?? 0;
    if (!RESOURCE_EVENTS.has(step.event)) resourceFail(`step ${i}: unknown resource event ${JSON.stringify(step.event)}`);
    ledger.apply(step, i, resourceCaps(states));
  }

  return {
    accepted: true,
    error: null,
    refusals: ledger.refusals,
    releases: ledger.releases,
    accounting: ledger.accounting(),
  };
}
