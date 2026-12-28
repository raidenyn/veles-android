// The part "Host": the host that is replaced or killed, and Retry.
import { code, shows } from './stage.mjs';

export async function replacement(stage) {
    await stage.launchWithPhones();
    await stage.register('one');
    const page = await stage.connector();
    const first = await stage.signedHost('both phones sign in', 0);

    await stage.register('two');
    stage.push(first, 1, 1, '482913');
    await shows(page, code('482913'));
    console.log('ok: a replaced host leaves the running one alone and serves the next port');

    let before = stage.hosts.length;
    await page.click('#reconnect-button');
    const second = await stage.signedHost('both phones sign in after Retry', before);
    await shows(page, /veles-bridge-two/);
    await stage.until('the replaced host ends', () => first.ended);
    console.log('ok: Retry opens a new port and both phones sign in');

    before = stage.hosts.length;
    process.kill(second.pid, 'SIGKILL');
    const third = await stage.signedHost('both phones sign in after the kill', before);
    stage.push(third, 1, 2, '771204');
    stage.push(third, 2, 3, '665544');
    await shows(page, code('771204'));
    await shows(page, code('665544'));
    console.log('ok: a killed host is replaced and both phones sign in');
}
