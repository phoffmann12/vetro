'use strict';

// Fork addition (2026-11-30): puts this tree on a TV without TV-Store and without anyone pressing Install. It builds a
// self-update bundle (release.cjs), signs it with the fork's own key, and sends it to the TV's Vetro, which checks the signature
// against update-key.js, swaps the files as root and restarts; its watchdog puts the old files back if the new version does not
// come up (app/docs/UPDATING.md). Runs on the owner's computer, never on the TV.
//
//   node rooting/fork-update.cjs <TV_IP[:port]> [--check]
//
// --check only asks the TV what would change. The key is read from VETRO_UPDATE_KEY, or ~/.local/share/vetro-fork/update-private.pem.
// With pairing on, VETRO_API_KEY (a key the dashboard made for scripts) is sent as "Authorization: Bearer".
// Each bundle gets the next fork build number of the release in package.json: 0.7.2 -> 0.7.201, 0.7.202, ... 0.7.299, so it is
// newer than what the TV runs, and the first build of 0.7.3 (0.7.301) is newer than every build of 0.7.2.
// What a file swap cannot change (config.xml: privileges, service flags; build-info's shell) still needs one install through
// TV-Store: the TV refuses such a bundle with "needs-reinstall". The launcher DLL is sent as it is in app/native/dock: build it first.

const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const crypto = require('crypto');

const VERSION_RE = /^(\d{1,4})\.(\d{1,4})\.(\d{1,4})$/;
const MAX_BUNDLE = 8 * 1024 * 1024;   // the service reads at most 8 MiB of /update/apply body
const WAIT_MS = 300000;               // the watchdog gives the new version 240 s to confirm itself

function parse(v) { const m = VERSION_RE.exec(v || ''); return m ? [+m[1], +m[2], +m[3]] : null; }
function compare(a, b) { for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1; return 0; }

// The version for the next bundle: the next fork build of `release` (package.json) above what the TV runs (`installed`).
function nextVersion(release, installed) {
    const r = parse(release);
    if (!r) throw new Error('package.json has no x.y.z version: ' + release);
    if (r[2] > 98) throw new Error('Fork build numbers need a release patch below 99: ' + release);
    const first = r[2] * 100 + 1, last = r[2] * 100 + 99, i = parse(installed);
    let patch = first;
    if (i && i[0] === r[0] && i[1] === r[1] && i[2] >= first && i[2] <= last) patch = i[2] + 1;
    if (patch > last) throw new Error('No fork build number left for ' + release + ' (the TV runs ' + installed + ')');
    const next = [r[0], r[1], patch];
    if (i && compare(next, i) <= 0) throw new Error('The TV runs ' + installed + ', newer than this tree (' + release + '): merge or raise the release first');
    return next.join('.');
}

function request(target, method, urlPath, body, headers) {
    return new Promise((resolve, reject) => {
        const [host, port] = target.split(':');
        const req = http.request({host, port: +(port || 8099), method, path: urlPath, timeout: 60000,
            headers: Object.assign({}, headers, process.env.VETRO_API_KEY ? {Authorization: 'Bearer ' + process.env.VETRO_API_KEY} : {},
                body ? {'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body)} : {})}, res => {
            const chunks = [];
            res.on('data', c => chunks.push(c));
            res.on('end', () => {
                const text = Buffer.concat(chunks).toString('utf8');
                let json = null;
                try { json = JSON.parse(text); } catch (e) { /* reported below */ }
                if (res.statusCode === 401 || res.statusCode === 403) reject(new Error('The TV wants a paired key: set VETRO_API_KEY (HTTP ' + res.statusCode + ')'));
                else if (!json) reject(new Error('The TV answered HTTP ' + res.statusCode + ': ' + text.slice(0, 200)));
                else resolve(json);
            });
        });
        req.on('timeout', () => req.destroy(new Error('The TV did not answer in time')));
        req.on('error', reject);
        if (body) req.write(body);
        req.end();
    });
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function main(argv) {
    const target = argv.find(a => !a.startsWith('--'));
    if (!target || !/^[A-Za-z0-9.-]+(:\d+)?$/.test(target)) throw new Error('Usage: node rooting/fork-update.cjs <TV_IP[:port]> [--check]');
    const checkOnly = argv.includes('--check');
    const keyFile = process.env.VETRO_UPDATE_KEY || path.join(os.homedir(), '.local', 'share', 'vetro-fork', 'update-private.pem');
    const privatePem = fs.readFileSync(keyFile, 'utf8');
    const publicPem = crypto.createPublicKey(privatePem).export({type: 'spki', format: 'pem'});
    if (String(require('../app/service/update-key.js')).trim() !== publicPem.trim()) throw new Error(keyFile + ' does not match app/service/update-key.js');

    const status = await request(target, 'GET', '/update');
    if (!status.configured) throw new Error('The TV\'s Vetro has no update key');
    if (status.busy || status.pending) throw new Error('The TV is still busy with an update (' + JSON.stringify(status.pending || 'busy') + ')');
    const release = require('../app/package.json').version;
    const version = nextVersion(release, status.version);

    process.env.VETRO_VERSION = version;
    const updater = require('../app/service/updater.js');
    const built = require('./release.cjs').buildBundle(privatePem);
    updater.verifyBundle(built.raw, publicPem);
    const size = Buffer.byteLength(built.raw);
    if (size > MAX_BUNDLE) throw new Error('The bundle is ' + size + ' bytes; the TV takes ' + MAX_BUNDLE + ' at most');
    const sha = crypto.createHash('sha256').update(built.raw).digest('hex');
    const rev = built.info.sourceRevision ? built.info.sourceRevision.slice(0, 7) + (built.info.sourceDirty ? ' + local changes' : '') : 'unknown';
    console.log('TV runs ' + status.version + '; bundle ' + version + ' from ' + rev + ' (' + Math.round(size / 1024) + ' KiB)');

    const check = await request(target, 'POST', '/update/check', built.raw, {'x-vetro-sha256': sha});
    if (!check.ok) {
        if (check.code === 'bad-signature' || /signature|not signed/i.test(check.error || '')) throw new Error('The TV refused the signature: it still has another update key. Install this tree once through TV-Store (Partner sign), then updates go this way.');
        throw new Error('The TV refused the bundle: ' + check.error + (check.code ? ' (' + check.code + ')' : ''));
    }
    console.log(check.changed + ' file(s) differ from the TV');
    if (checkOnly) return;
    if (!check.changed) { console.log('Nothing to send'); return; }

    const applied = await request(target, 'POST', '/update/apply', built.raw, {'x-vetro-sha256': sha});
    if (!applied.ok) throw new Error('The TV did not apply it: ' + applied.error + (applied.code ? ' (' + applied.code + ')' : ''));
    console.log('Applied; Vetro restarts and confirms itself (up to 4 minutes)…');

    const until = Date.now() + WAIT_MS;
    await sleep(8000);
    while (Date.now() < until) {
        let s = null;
        try { s = await request(target, 'GET', '/update'); } catch (e) { /* restarting */ }
        if (s && !s.pending && s.last && s.last.to === version && s.last.state === 'updated') {
            console.log('Done: the TV runs ' + version + (s.last.dock && s.last.dock !== 'off' ? ' (launcher: ' + s.last.dock + ')' : ''));
            return;
        }
        if (s && !s.pending && s.last && s.last.state === 'rolled-back') throw new Error('The new version did not come up; the TV went back to ' + s.last.to);
        await sleep(3000);
    }
    throw new Error('No confirmation within ' + WAIT_MS / 1000 + ' s; look at http://' + target + '/update');
}

module.exports = {nextVersion};
if (require.main === module) {
    main(process.argv.slice(2)).catch(error => { console.error(error.message); process.exit(1); });
}
