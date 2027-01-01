// The record of the pairing benchmark names the WebAssembly it measured: the git commit alone
// does not, because the package under rust-wasm/pkg is built output that git does not track.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

/** The SHA-256 of the core in the built benchmark page. */
export async function wasmDigest(folder) {
    const bytes = await readFile(join(folder, 'assets', 'veles_crypto_bg.wasm'));
    return createHash('sha256').update(bytes).digest('hex');
}
