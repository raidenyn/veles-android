//! The pairing commands of `protocol/docs/otp-03-api.md`, through the core's only public entry.

use veles_crypto::api::pairing_command;

pub const ROLE_A: u8 = 1;
pub const ROLE_B: u8 = 2;

fn command(opcode: u8, parts: &[&[u8]]) -> Result<Vec<u8>, String> {
    let mut input = vec![1, opcode];
    parts.iter().for_each(|part| input.extend_from_slice(part));
    let mut response = std::mem::take(&mut *pairing_command(&input));
    match response.first() {
        Some(0) => {
            response.remove(0);
            Ok(response)
        }
        status => Err(format!("command {opcode} answered {status:?}")),
    }
}

/// One live execution in the core; dropping it closes the handle.
pub struct Session {
    handle: [u8; 8],
    pub point: Vec<u8>,
}

impl Session {
    fn open(opcode: u8, parts: &[&[u8]]) -> Result<Self, String> {
        let response = command(opcode, parts)?;
        let (handle, point) = response
            .split_first_chunk::<8>()
            .ok_or("short start response")?;
        Ok(Self {
            handle: *handle,
            point: point.to_vec(),
        })
    }

    /// The production start: the code transform and a random scalar.
    pub fn start(role: u8, code: &[u8], context: &[u8]) -> Result<Self, String> {
        Self::open(1, &[&[role], code, context])
    }

    /// Conformance start with the password scalar, the secret scalar and both identities.
    pub fn fixed(
        role: u8,
        w: &[u8],
        scalar: &[u8],
        ids: (&[u8], &[u8]),
        context: &[u8],
    ) -> Result<Self, String> {
        let lengths = [length(ids.0)?, length(ids.1)?];
        Self::open(127, &[&[role], w, scalar, &lengths, ids.0, ids.1, context])
    }

    /// Conformance start that derives `w` from a code.
    pub fn fixed_code(
        role: u8,
        scalar: &[u8],
        code: &[u8],
        context: &[u8],
    ) -> Result<Self, String> {
        Self::open(128, &[&[role], scalar, code, context])
    }

    pub fn exchange(&self, peer: &[u8]) -> Result<Vec<u8>, String> {
        command(2, &[&self.handle, peer])
    }

    pub fn confirm(&self, peer: &[u8]) -> Result<Vec<u8>, String> {
        command(3, &[&self.handle, peer])
    }

    pub fn finish(&self) -> Result<Vec<u8>, String> {
        command(4, &[&self.handle])
    }
}

impl Drop for Session {
    fn drop(&mut self) {
        // A finished or failed execution is already gone, so the answer does not matter.
        let _ = command(5, &[&self.handle]);
    }
}

fn length(id: &[u8]) -> Result<u8, String> {
    u8::try_from(id.len()).map_err(|_| "identity too long".to_string())
}
