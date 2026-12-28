// The part "Registration": the host that is missing, removed and restored.
import { code, shows } from './stage.mjs';

const MISSING = /Native bridge not installed/;
const READY = /Connector ready\./;

export async function registration(stage) {
    await stage.launchWithPhones();
    const page = await stage.connector();
    await shows(page, MISSING);
    await stage.register('one');
    await page.click('#reconnect-button');
    const host = await stage.signedHost('both phones sign in after Retry', 0);
    await shows(page, READY);
    console.log('ok: a missing host is named and Retry connects after the registration');

    await stage.unregister();
    stage.push(host, 1, 1, '482913');
    await shows(page, code('482913'));
    console.log('ok: a removed registration leaves the running host alone');

    await page.close();
    const second = await stage.connector();
    await shows(second, MISSING);
    await stage.register('one');
    const before = stage.hosts.length;
    await second.click('#reconnect-button');
    await stage.signedHost('both phones sign in on the restored host', before);
    console.log('ok: a new page names the removed host, and the restored one works');
}
