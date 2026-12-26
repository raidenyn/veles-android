//! The committed SPAKE2 fixtures, run through the pairing commands.

use serde_json::Value;

use crate::api::{Session, ROLE_A, ROLE_B};

const FIXTURES: &str = include_str!("../../../../protocol/v1/fixtures/crypto.json");
const PHONE_ID: &[u8] = b"Veles Android SPAKE2 party A v1";
const CLIENT_ID: &[u8] = b"Veles client SPAKE2 party B v1";

pub fn fixtures() -> Value {
    let mut file: Value = serde_json::from_str(FIXTURES).expect("the committed fixtures parse");
    file["fixtures"].take()
}

fn kind(fixture: &Value) -> &str {
    fixture["input"]["kind"].as_str().unwrap_or_default()
}

/// Every SPAKE2 fixture by id, with the reason for each one that did not behave.
pub fn run_all(fixtures: &Value) -> Vec<(String, Result<(), String>)> {
    let all = fixtures.as_array().map(Vec::as_slice).unwrap_or_default();
    all.iter()
        .filter(|f| matches!(kind(f), "rfc9382_anchor" | "spake2_pairing"))
        .map(|f| {
            let id = f["id"].as_str().unwrap_or_default().to_string();
            (id, run_fixture(f, all))
        })
        .collect()
}

fn run_fixture(fixture: &Value, all: &[Value]) -> Result<(), String> {
    let Some(deviation) = fixture["input"].get("deviation") else {
        return positive(fixture);
    };
    let base = all
        .iter()
        .find(|f| f["id"] == deviation["negates"])
        .ok_or("the positive base is missing")?;
    negative(&fixture["input"]["deviation"], base)
}

fn unhex(value: &Value) -> Result<Vec<u8>, String> {
    let text = value.as_str().and_then(|t| t.strip_prefix("0x"));
    let text = text.filter(|t| t.len() % 2 == 0 && t.is_ascii());
    let text = text.ok_or("not a hex string")?;
    (0..text.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&text[i..i + 2], 16).map_err(|_| "bad hex".to_string()))
        .collect()
}

pub fn output(fixture: &Value, name: &str) -> Result<Vec<u8>, String> {
    unhex(&fixture["expected"]["outputs"][name])
}

/// What both parties of a positive fixture start from.
struct Material {
    w: Vec<u8>,
    x: Vec<u8>,
    y: Vec<u8>,
    ids: (Vec<u8>, Vec<u8>),
    context: Vec<u8>,
}

impl Material {
    fn of(fixture: &Value) -> Result<Self, String> {
        let input = &fixture["input"];
        let text = |name: &str| input[name].as_str().unwrap_or_default().as_bytes().to_vec();
        let (w, ids, context) = if kind(fixture) == "rfc9382_anchor" {
            (unhex(&input["w"])?, (text("id_a"), text("id_b")), vec![])
        } else {
            let ids = (PHONE_ID.to_vec(), CLIENT_ID.to_vec());
            (output(fixture, "w")?, ids, output(fixture, "ctx")?)
        };
        Ok(Self {
            w,
            x: unhex(&input["x"])?,
            y: unhex(&input["y"])?,
            ids,
            context,
        })
    }

    fn start(&self, role: u8, scalar: &[u8]) -> Result<Session, String> {
        let ids = (self.ids.0.as_slice(), self.ids.1.as_slice());
        Session::fixed(role, &self.w, scalar, ids, &self.context)
    }
}

fn same(name: &str, got: &[u8], fixture: &Value) -> Result<(), String> {
    if got == output(fixture, name)? {
        Ok(())
    } else {
        Err(format!("{name} differs"))
    }
}

fn finishes_once(session: &Session, fixture: &Value) -> Result<(), String> {
    same("ke", &session.finish()?, fixture)?;
    if session.finish().is_ok() {
        return Err("a second finish succeeded".into());
    }
    Ok(())
}

fn positive(fixture: &Value) -> Result<(), String> {
    let m = Material::of(fixture)?;
    let a = m.start(ROLE_A, &m.x)?;
    let b = m.start(ROLE_B, &m.y)?;
    same("p_a", &a.point, fixture)?;
    same("p_b", &b.point, fixture)?;
    let c_a = a.exchange(&b.point)?;
    same("c_a", &c_a, fixture)?;
    b.exchange(&a.point)?;
    let c_b = b.confirm(&c_a)?;
    same("c_b", &c_b, fixture)?;
    a.confirm(&c_b)?;
    finishes_once(&a, fixture)?;
    finishes_once(&b, fixture)
}

fn dead(client: &Session) -> Result<(), String> {
    match client.finish() {
        Ok(_) => Err("the client's handle survived".into()),
        Err(_) => Ok(()),
    }
}

/// The client takes the server's point and must then refuse its confirmation.
fn refuses_confirmation(client: &Session, server: &Session) -> Result<(), String> {
    let confirmation = server.exchange(&client.point)?;
    client.exchange(&server.point)?;
    if client.confirm(&confirmation).is_ok() {
        return Err("the client accepted the confirmation".into());
    }
    dead(client)
}

/// The client must refuse this point at `exchange`.
fn refuses_point(m: &Material, point: &[u8]) -> Result<(), String> {
    let client = m.start(ROLE_B, &m.y)?;
    if client.exchange(point).is_ok() {
        return Err("the client accepted the point".into());
    }
    dead(&client)
}

/// The point of a peer that blinds with N instead of M.
pub fn swapped_point(base: &Value) -> Result<Vec<u8>, String> {
    let m = Material::of(base)?;
    Ok(m.start(ROLE_B, &m.x)?.point.clone())
}

/// Whether the client accepts `confirmation` after it took `point`.
pub fn client_accepts(base: &Value, point: &[u8], confirmation: &[u8]) -> Result<bool, String> {
    let m = Material::of(base)?;
    let client = m.start(ROLE_B, &m.y)?;
    client.exchange(point)?;
    if client.confirm(confirmation).is_ok() {
        return Ok(true);
    }
    dead(&client).map(|()| false)
}

fn swap_roles(base: &Value) -> Result<(), String> {
    let confirmation = output(base, "c_a")?;
    if client_accepts(base, &swapped_point(base)?, &confirmation)? {
        return Err("the client accepted the confirmation".into());
    }
    Ok(())
}

fn context_with_pairing_id(base: &Value, value: &Value) -> Result<Vec<u8>, String> {
    let mut context = output(base, "ctx")?;
    let old = unhex(&base["input"]["pairing_id"])?;
    let new = unhex(value)?;
    let at = context
        .windows(old.len().max(1))
        .position(|w| w == old)
        .filter(|_| old.len() == new.len())
        .ok_or("the pairing id cannot be replaced")?;
    context[at..at + new.len()].copy_from_slice(&new);
    Ok(context)
}

fn confirmation_case(kind: &str, value: &Value, base: &Value) -> Result<(), String> {
    let mut m = Material::of(base)?;
    let server = m.start(ROLE_A, &m.x)?;
    let client = match kind {
        "wrong_code" => {
            let code = value.as_str().ok_or("no code")?.as_bytes();
            Session::fixed_code(ROLE_B, &m.y, code, &m.context)?
        }
        "context_mismatch" => {
            m.context = context_with_pairing_id(base, value)?;
            m.start(ROLE_B, &m.y)?
        }
        _ => m.start(ROLE_A, &m.y)?,
    };
    refuses_confirmation(&client, &server)
}

fn negative(deviation: &Value, base: &Value) -> Result<(), String> {
    let value = &deviation["value"];
    match deviation["type"].as_str().unwrap_or_default() {
        kind @ ("wrong_code" | "context_mismatch" | "role_mismatch") => {
            confirmation_case(kind, value, base)
        }
        "swap_roles" => swap_roles(base),
        "off_curve_point" | "zero_point" | "identity_point" | "compressed_point" => {
            refuses_point(&Material::of(base)?, &unhex(value)?)
        }
        "shared_secret_identity" => {
            refuses_point(&Material::of(base)?, &unhex(&deviation["value2"])?)
        }
        other => Err(format!("unknown deviation {other}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_support::serial;

    fn by_id<'a>(fixtures: &'a Value, id: &str) -> &'a Value {
        fixtures
            .as_array()
            .unwrap()
            .iter()
            .find(|f| f["id"] == id)
            .unwrap()
    }

    fn failed(results: &[(String, Result<(), String>)]) -> Vec<String> {
        results
            .iter()
            .filter_map(|(id, r)| r.as_ref().err().map(|e| format!("{id}: {e}")))
            .collect()
    }

    #[test]
    fn all_committed_fixtures_pass() {
        let _guard = serial();
        let results = run_all(&fixtures());
        assert_eq!(results.len(), 13);
        assert_eq!(failed(&results), Vec::<String>::new());
    }

    #[test]
    fn a_wrong_expected_value_is_reported() {
        let _guard = serial();
        let mut all = fixtures();
        let list = all.as_array_mut().unwrap();
        let target = list
            .iter_mut()
            .find(|f| f["id"] == "veles-pairing-code-000000")
            .unwrap();
        let c_b = target["expected"]["outputs"]["c_b"].as_str().unwrap();
        let last = if c_b.ends_with('0') { "1" } else { "0" };
        let changed = format!("{}{last}", &c_b[..c_b.len() - 1]);
        target["expected"]["outputs"]["c_b"] = changed.into();
        assert!(failed(&run_all(&all))
            .iter()
            .any(|p| p.starts_with("veles-pairing-code-000000")));
    }

    #[test]
    fn an_unknown_deviation_is_a_failure() {
        let _guard = serial();
        let mut all = fixtures();
        let list = all.as_array_mut().unwrap();
        let target = list
            .iter_mut()
            .find(|f| f["id"] == "veles-neg-wrong-code")
            .unwrap();
        target["input"]["deviation"]["type"] = "something_new".into();
        let problems = failed(&run_all(&all));
        assert_eq!(problems.len(), 1);
        assert!(problems[0].starts_with("veles-neg-wrong-code: unknown deviation"));
    }

    #[test]
    fn handles_do_not_leak() {
        let _guard = serial();
        let all = fixtures();
        for _ in 0..2 {
            assert_eq!(failed(&run_all(&all)), Vec::<String>::new());
        }
    }

    #[test]
    fn swap_roles_control_accepts_the_unswapped_point() {
        let _guard = serial();
        let all = fixtures();
        let base = by_id(&all, "veles-pairing-code-000000");
        let c_a = output(base, "c_a").unwrap();
        let p_a = output(base, "p_a").unwrap();
        assert!(client_accepts(base, &p_a, &c_a).unwrap());
        let swapped = swapped_point(base).unwrap();
        assert!(!client_accepts(base, &swapped, &c_a).unwrap());
    }
}
