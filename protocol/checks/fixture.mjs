// Test-only fixture loader and schema validation for the Veles protocol
// contract (OTP-02 Plan Task 2). Never imported by product code.
//
// loadFixtures(root) expects `root` to be the protocol/v1 directory containing
// manifest.json, limits.json, binary-layouts.json, fixture.schema.json and a
// fixtures/ subdirectory of fixture files.

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import Ajv2020 from "ajv/dist/2020.js";
import { decodeHex } from "./binary.mjs";

export { decodeHex, validateBinary, validateFragmented } from "./binary.mjs";

export const U64_MAX_STRING = "18446744073709551615";
const U64_MAX = 18446744073709551615n;

const ajv = new Ajv2020({ strict: true, allErrors: true });
// Content-addressed: schema TEXT never changes meaning between roots, so this
// cache is safe to share across loadFixtures calls.
const validatorBySchemaText = new Map();
// Per-layout typed field maps are derived from a root's binary-layouts.json:
// two roots may declare the same layoutId differently, so this cache MUST be
// scoped per loadFixtures call (created fresh from `layouts`), never at module
// level keyed by layoutId alone.
const keySchemasByLayouts = new WeakMap();

export { parseJsonStrict };

// ---------- strict JSON parsing (raw-text duplicate-key detection) ----------
// V8 collapses duplicate keys before any JSON.parse reviver runs, so detection
// MUST inspect the original JSON text (Plan: "JSON duplicate detection needs
// raw text; schema alone insufficient").

class DuplicateKeyError extends Error {
  constructor(key) {
    super(`duplicate JSON key "${key}"`);
    this.key = key;
  }
}
class ScanAbort extends Error {}

const WS = " \t\n\r";

function skipWs(text, i) {
  while (i < text.length && WS.includes(text[i])) i++;
  return i;
}

const SIMPLE_ESCAPES = new Map([
  ['"', '"'], ["\\", "\\"], ["/", "/"], ["b", "\b"], ["f", "\f"], ["n", "\n"], ["r", "\r"], ["t", "\t"],
]);

// Decodes the escape sequence that starts at the backslash at `i`; returns
// the character and the index after the sequence.
function scanEscape(text, i) {
  const next = text[i + 1];
  if (next === "u") {
    const hex = text.slice(i + 2, i + 6);
    if (!/^[0-9a-fA-F]{4}$/.test(hex)) throw new ScanAbort();
    return [String.fromCharCode(parseInt(hex, 16)), i + 6];
  }
  const simple = SIMPLE_ESCAPES.get(next);
  if (simple === undefined) throw new ScanAbort();
  return [simple, i + 2];
}

function scanString(text, start) {
  let decoded = "";
  let i = start + 1;
  for (;;) {
    if (i >= text.length) throw new ScanAbort();
    const ch = text[i];
    if (ch === '"') return [decoded, i + 1];
    if (ch === "\\") {
      const [char, after] = scanEscape(text, i);
      decoded += char;
      i = after;
    } else {
      decoded += ch;
      i += 1;
    }
  }
}

function scanValue(text, i) {
  i = skipWs(text, i);
  const ch = text[i];
  if (ch === '"') return scanString(text, i)[1];
  if (ch === "{") return scanObject(text, i);
  if (ch === "[") return scanArray(text, i);
  if (ch === "-" || (ch >= "0" && ch <= "9")) {
    const start = i;
    while (i < text.length && /[0-9.eE+-]/.test(text[i])) i++;
    if (i === start) throw new ScanAbort();
    return i;
  }
  for (const literal of ["true", "false", "null"]) {
    if (text.startsWith(literal, i)) return i + literal.length;
  }
  throw new ScanAbort();
}

function scanObject(text, start) {
  const keys = new Set();
  let i = skipWs(text, start + 1);
  if (text[i] === "}") return i + 1;
  for (;;) {
    i = skipWs(text, i);
    if (text[i] !== '"') throw new ScanAbort();
    const [key, afterKey] = scanString(text, i);
    if (keys.has(key)) throw new DuplicateKeyError(key);
    keys.add(key);
    i = skipWs(text, afterKey);
    if (text[i] !== ":") throw new ScanAbort();
    i = skipWs(text, i + 1);
    i = scanValue(text, i);
    i = skipWs(text, i);
    if (text[i] === ",") {
      i += 1;
      continue;
    }
    if (text[i] === "}") return i + 1;
    throw new ScanAbort();
  }
}

function scanArray(text, start) {
  let i = skipWs(text, start + 1);
  if (text[i] === "]") return i + 1;
  for (;;) {
    i = scanValue(text, i);
    i = skipWs(text, i);
    if (text[i] === ",") {
      i += 1;
      continue;
    }
    if (text[i] === "]") return i + 1;
    throw new ScanAbort();
  }
}

function scanJsonDuplicates(text, where) {
  try {
    let i = skipWs(text, 0);
    i = scanValue(text, i);
    i = skipWs(text, i);
    if (i !== text.length) throw new ScanAbort(); // trailing bytes after the JSON document
  } catch (e) {
    if (e instanceof DuplicateKeyError) throw e;
    throw new ScanAbort();
  }
}

function parseJsonStrict(text, where) {
  try {
    scanJsonDuplicates(text, where);
  } catch (e) {
    if (e instanceof DuplicateKeyError) {
      throw new Error(
        `stage=schema: duplicate JSON key "${e.key}" in ${where} (raw text inspected before parsing)`,
      );
    }
    // scanner aborted: ordinary JSON.parse produces the authoritative error
  }
  return JSON.parse(text);
}

function schemaValidator(schemaText, schema) {
  if (!validatorBySchemaText.has(schemaText)) {
    validatorBySchemaText.set(schemaText, ajv.compile(schema));
  }
  return validatorBySchemaText.get(schemaText);
}

// ---------- per-layout typed field maps (derived from binary-layouts.json) ----------

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function keySchemaForLayout(layoutId, layouts, cache) {
  const cached = cache.get(layoutId);
  if (cached) return cached;
  const layout = layouts.layouts[layoutId];
  if (!layout) throw new Error(`stage=unknown_layout: unknown layout id: ${layoutId}`);
  const map = buildKeyMap(layout.fields, layouts, layoutId);
  cache.set(layoutId, map);
  return map;
}

function keySchemasFor(layouts) {
  let cache = keySchemasByLayouts.get(layouts);
  if (!cache) {
    cache = new Map();
    keySchemasByLayouts.set(layouts, cache);
  }
  return cache;
}

const BYTE_STRING_TYPES = new Set(["bytes", "bytes_dynamic", "point", "signature", "literal"]);
const INTEGER_TYPES = new Set(["u8", "u16", "u32", "u64"]);

class KeyMapBuilder {
  constructor(layouts, layoutId) {
    this.layouts = layouts;
    this.layoutId = layoutId;
    this.map = new Map();
    this.errors = [];
  }

  claim(name, cls) {
    const existing = this.map.get(name);
    if (existing !== undefined && existing !== cls) {
      this.errors.push(`field "${name}" declared twice with different classes`);
      return;
    }
    this.map.set(name, cls);
  }

  claimNested(name, layoutRef) {
    const itemLayout = this.layouts.layouts[layoutRef];
    if (!itemLayout) {
      this.errors.push(`layout ${this.layoutId}: unknown layout reference ${layoutRef}`);
      return;
    }
    this.claim(name, { objects: buildKeyMap(itemLayout.fields, this.layouts, layoutRef) });
  }

  claimLengthPrefixed(field) {
    this.claim(`${field.name}_len`, "decimal");
    if (field.value_type === "utf8") this.claim(field.name, "text");
    else if (field.value_type === "caps") this.claim(field.name, "hex_scalar");
    else this.errors.push(`layout ${this.layoutId}: unknown value_type ${field.value_type}`);
  }

  addField(field) {
    if (BYTE_STRING_TYPES.has(field.type)) {
      if (!field.opaque) this.claim(field.name, "bytes");
    } else if (field.enum !== undefined) {
      this.claim(field.name, "hex_scalar");
    } else if (INTEGER_TYPES.has(field.type)) {
      this.claim(field.name, "decimal");
    } else {
      this.addCompositeField(field);
    }
  }

  addCompositeField(field) {
    switch (field.type) {
      case "currency":
        this.claim(field.name, "text");
        break;
      case "length_prefixed_u16":
        this.claimLengthPrefixed(field);
        break;
      case "count_prefixed_u8":
        this.claim(`${field.name}_count`, "decimal");
        this.claimNested(field.name, field.item_layout);
        break;
      case "inline_layout":
        this.claimNested(field.name, field.layout);
        break;
      default:
        this.errors.push(`layout ${this.layoutId}: unknown field type ${field.type}`);
    }
  }
}

function buildKeyMap(fields, layouts, layoutId) {
  const builder = new KeyMapBuilder(layouts, layoutId);
  for (const field of fields) builder.addField(field);
  if (builder.errors.length > 0) {
    throw new Error(`stage=schema: binary layout ${layoutId}: ${builder.errors.join("; ")}`);
  }
  return builder.map;
}

function checkObjectValue(value, map, errors, at) {
  if (Array.isArray(value)) {
    value.forEach((item, i) => {
      if (isPlainObject(item)) checkFieldTree(item, map, errors, `${at}[${i}]`);
      else errors.push(`field "${at}[${i}]" must be an object`);
    });
  } else if (isPlainObject(value)) {
    checkFieldTree(value, map, errors, at);
  } else {
    errors.push(`field "${at}" must decode to object value(s)`);
  }
}

function checkFieldValue(value, cls, errors, at) {
  if (cls === undefined) {
    errors.push(`field "${at}" is not part of this layout's decoded fields`);
  } else if (isPlainObject(cls) && cls.objects) {
    checkObjectValue(value, cls.objects, errors, at);
  } else if (Array.isArray(value)) {
    for (const item of value) checkScalarValue(item, cls, errors, `${at}[]`);
  } else {
    checkScalarValue(value, cls, errors, at);
  }
}

function checkFieldTree(node, map, errors, path) {
  if (!isPlainObject(node)) {
    errors.push(`fields at ${path} must be an object`);
    return;
  }
  for (const [name, value] of Object.entries(node)) {
    checkFieldValue(value, map.get(name), errors, path === "" ? name : `${path}.${name}`);
  }
}

function checkScalarValue(value, cls, errors, at) {
  switch (cls) {
    case "decimal": {
      if (
        typeof value !== "string" ||
        !/^[0-9]+$/.test(value) ||
        (value.length > 1 && value[0] === "0")
      ) {
        errors.push(
          `field "${at}" must be a canonical unsigned decimal string, got ${JSON.stringify(value)}`,
        );
        return;
      }
      if (BigInt(value) > U64_MAX) {
        errors.push(
          `field "${at}": ${value} exceeds the u64 maximum ${U64_MAX_STRING} (rejected)`,
        );
      }
      break;
    }
    case "hex_scalar":
      if (typeof value !== "string" || !/^0x[0-9a-f]{2}$|^0x[0-9a-f]{4}$/.test(value)) {
        errors.push(
          `field "${at}" must be a 0x-prefixed 2- or 4-digit lowercase hex scalar, got ${JSON.stringify(value)}`,
        );
      }
      break;
    case "bytes":
      if (typeof value !== "string" || !/^0x([0-9a-f]{2})+$/.test(value)) {
        errors.push(
          `field "${at}" must be a 0x-prefixed lowercase even-length hex string, got ${JSON.stringify(value)}`,
        );
      }
      break;
    case "text":
      if (typeof value !== "string") {
        errors.push(`field "${at}" must be a string, got ${JSON.stringify(value)}`);
      }
      break;
    default:
      errors.push(`field "${at}": unexpected value class ${JSON.stringify(cls)}`);
  }
}

// ---------- loadFixtures ----------

export function loadFixtures(root) {
  const readJson = (name) =>
    parseJsonStrict(readFileSync(join(root, name), "utf8"), name);
  const manifest = readJson("manifest.json");
  const requirementIds = new Set(manifest.entries.map((e) => e.id));
  const schemaText = readFileSync(join(root, "fixture.schema.json"), "utf8");
  const schema = parseJsonStrict(schemaText, "fixture.schema.json");
  const validate = schemaValidator(schemaText, schema);
  const layouts = readJson("binary-layouts.json");

  const fixturesDir = join(root, "fixtures");
  let names;
  try {
    names = readdirSync(fixturesDir).filter((n) => n.endsWith(".json")).sort();
  } catch {
    throw new Error(`stage=schema: no fixtures directory at ${fixturesDir}`);
  }
  if (names.length === 0) {
    throw new Error(`stage=schema: no fixture files found in ${fixturesDir}`);
  }

  const fixtures = [];
  const ids = new Map();
  const keySchemaCache = keySchemasFor(layouts);
  for (const name of names) {
    const envelope = parseJsonStrict(readFileSync(join(fixturesDir, name), "utf8"), name);
    if (!validate(envelope)) {
      throw new Error(
        `stage=schema: fixture file ${name}: ${ajv.errorsText(validate.errors)}`,
      );
    }
    for (const fixture of envelope.fixtures) {
      checkFixture(fixture, name, requirementIds, layouts, keySchemaCache);
      if (ids.has(fixture.id)) {
        throw new Error(
          `stage=duplicate_id: fixture id "${fixture.id}" in ${name} duplicates ${ids.get(fixture.id)}`,
        );
      }
      ids.set(fixture.id, name);
      fixtures.push(fixture);
    }
  }
  return fixtures;
}

function layoutKeyMapFor(fixture, name, layouts, keySchemaCache) {
  try {
    return keySchemaForLayout(fixture.input.layout, layouts, keySchemaCache);
  } catch (e) {
    throw new Error(
      `stage=unknown_layout: fixture "${fixture.id}" (${name}): ${e.message}`,
    );
  }
}

function checkEncodingRejection(expected, errors) {
  if (expected.stage === undefined) {
    errors.push("rejected encoding fixture must name its validation stage");
  }
  if (expected.no_state_mutation !== true) {
    errors.push("rejected encoding fixture must carry no_state_mutation: true");
  }
}

function checkEncodingFixture(fixture, errors, { name, layouts, keySchemaCache }) {
  const { input, expected } = fixture;
  const layoutKeyMap = layoutKeyMapFor(fixture, name, layouts, keySchemaCache);
  try {
    decodeHex(input.bytes);
  } catch (e) {
    throw new Error(`stage=hex: fixture "${fixture.id}" (${name}): ${e.message}`);
  }
  if (expected.accepted === false) {
    checkEncodingRejection(expected, errors);
  } else if (expected.accepted !== true) {
    errors.push("encoding expected.accepted must be a boolean");
  } else if (expected.fields === undefined) {
    errors.push("accepted encoding fixture must carry exact fields");
  } else {
    checkFieldTree(expected.fields, layoutKeyMap, errors, "expected.fields");
  }
}

function checkFragmentHex(tx, errors) {
  for (const fragment of tx.fragments) {
    try {
      decodeHex(fragment);
    } catch {
      errors.push(`transaction ${tx.transaction_id}: malformed fragment hex`);
    }
  }
}

function lacksMutationStatement(outcome) {
  return (
    outcome.completed === false &&
    outcome.stage !== undefined &&
    outcome.no_state_mutation !== true &&
    outcome.peer_partials_discarded !== true
  );
}

function checkFragmentationFixture(fixture, errors) {
  for (const tx of fixture.input.transactions) checkFragmentHex(tx, errors);
  if (fixture.expected.accepted !== false) return;
  for (const outcome of fixture.expected.transactions) {
    if (lacksMutationStatement(outcome)) {
      errors.push(
        "rejected fragment outcomes must carry no_state_mutation: true (or the explicit peer_partials_discarded: true for frames that discard every partial)",
      );
    }
  }
}

// Shape/typing is enforced by fixture.schema.json's bridge input/expected
// branches; semantic interpretation (validateEnvelope/validateEvent/
// selectApi/checkBridgeTrace) happens in checks/bridge.test.mjs so the
// loader stays a schema gate and never becomes a second bridge validator.
function checkBridgeFixture({ input }, errors) {
  if (input.kind === "envelope" && input.direction === "request" && input.phase === undefined) {
    errors.push("request envelope fixtures must carry phase");
  }
  if (input.kind === "trace" && input.steps.length === 0) {
    errors.push("trace fixtures must carry at least one step");
  }
}

function expectedEffectCount(effects) {
  return (effects.require?.length ?? 0) + (effects.forbid?.length ?? 0) + (effects.order?.length ?? 0);
}

function checkAcceptedState(expected, errors) {
  if (expected.final_state === undefined) {
    errors.push("accepted state fixtures must declare their expected final state");
  }
  if (expected.effects !== undefined && expectedEffectCount(expected.effects) === 0) {
    errors.push("state effect expectations must require, forbid, or order at least one effect");
  }
}

// Shape/typing is enforced by fixture.schema.json's state input/expected
// branches; semantic interpretation (loadStates/checkProtocolTrace) happens
// in checks/state.test.mjs so the loader stays a schema gate and never
// becomes a second state validator (OTP2-FIX-006).
function checkStateFixture({ input, expected }, errors) {
  if (input.kind !== "trace" || input.steps.length === 0) {
    errors.push("state fixtures must carry a non-empty state trace");
  }
  if (expected.accepted === true) {
    checkAcceptedState(expected, errors);
  } else if (expected.accepted !== false) {
    errors.push("state expected.accepted must be a boolean");
  } else if (expected.no_state_mutation !== true) {
    errors.push("rejected state fixtures must carry no_state_mutation: true");
  }
}

function checkRejectedCrypto({ input, expected }, errors) {
  if (input.deviation?.negates === undefined) {
    errors.push("rejected crypto fixtures must reference their positive base (deviation.negates)");
  }
  if (expected.proof === "confirmation_mismatch" && !(expected.distinguishes?.length > 0)) {
    errors.push("confirmation-mismatch crypto fixtures must list distinguishing outputs");
  }
}

// Shape/typing is enforced by fixture.schema.json's crypto input/expected
// branches; semantic verification (derive-and-compare, rejection proofs,
// independent oracle/OpenSSL report coverage) happens in checks/crypto.mjs
// so the loader stays a schema gate and never becomes a crypto verifier
// (OTP2-FIX-006).
function checkCryptoFixture(fixture, errors) {
  const { input, expected } = fixture;
  if (expected.rejected === true) {
    checkRejectedCrypto(fixture, errors);
    return;
  }
  if (!input.kind || input.deviation) {
    errors.push("positive crypto fixtures must carry kind and no deviation");
  }
  if (Object.keys(expected.outputs ?? {}).length === 0) {
    errors.push("verified crypto fixtures must carry outputs");
  }
}

const CATEGORY_CHECKS = new Map([
  ["encoding", checkEncodingFixture],
  ["fragmentation", checkFragmentationFixture],
  ["bridge", checkBridgeFixture],
  ["state", checkStateFixture],
  ["crypto", checkCryptoFixture],
]);

function checkFixture(fixture, name, requirementIds, layouts, keySchemaCache) {
  for (const requirementId of fixture.requirement_ids) {
    if (!requirementIds.has(requirementId)) {
      throw new Error(
        `stage=unknown_requirement: fixture "${fixture.id}" (${name}) references unknown requirement id ${requirementId}`,
      );
    }
  }

  const errors = [];
  const check = CATEGORY_CHECKS.get(fixture.category);
  if (check) check(fixture, errors, { name, layouts, keySchemaCache });
  else errors.push(`unknown category ${fixture.category}`);

  if (errors.length > 0) {
    throw new Error(`stage=schema: fixture "${fixture.id}" (${name}): ${errors.join("; ")}`);
  }
}
