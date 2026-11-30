'use strict';
// "Reset picture" (fork addition 2026-11-28): the pill in the launcher row, and the service's switch to Intelligent and back to
// Filmmaker Mode. Every root command the service sends runs in a real shell against a fake busctl and vconftool that keep the TV's
// state in files and answer like the QN90A: GetPictureMode gives two numbers, 589824 is not a picture mode Vetro can set there
// (CheckPictureModeByMode 2, SetPictureMode -1), and Intelligent comes from the Intelligent Mode switch db/aitech/enable: while it is
// True avocd reads 589824, back to False it reads the mode from before.
const assert = require('assert').strict, fs = require('fs'), os = require('os'), path = require('path');
const {execFileSync} = require('child_process');
const catalog = require('../service/dock-catalog.js');
const {Dock} = require('../service/dock.js');

const decode = cmd => Buffer.from(cmd.split(' ')[1], 'base64').toString('utf8');
function dock(execute) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vetro-picture-'));
    return new Dock({execute, dir: tmp, stateFile: path.join(tmp, 'state.json'), appsFile: path.join(tmp, 'apps.tsv'), sleep: async () => {}, now: () => 1234, uptime: () => 9999});
}

// A fake TV. opts: offered (choosable picture modes), refuse (modes SetPictureMode answers -1 to), start (the mode), aitech ('react':
// avocd follows the key, as on the QN90A; 'deaf': the key is written but the picture does not change; 'missing': no such key),
// aitech0 (the key's value before), stuck (the first write of False does not take).
function tv(opts) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vetro-avoc-')), bin = path.join(dir, 'bin'), mode = path.join(dir, 'mode'), key = path.join(dir, 'aitech'), log = path.join(dir, 'calls');
    fs.mkdirSync(bin);
    const o = Object.assign({offered: [65536, 655360, 65537], refuse: [589824, 589825], aitech: 'react', aitech0: 'False', stuck: false}, opts);
    const has = list => 'case " ' + list.join(' ') + ' " in *" $9 "*) ';
    fs.writeFileSync(path.join(bin, 'busctl'), '#!/bin/sh\n' +
        'case "$7" in\n' +
        '  CheckPictureModeByMode) ' + has(o.offered) + 'echo "i 1";; *) echo "i 2";; esac;;\n' +
        '  GetPictureMode) if [ "' + o.aitech + '" = react ] && [ "$(cat ' + key + ')" = True ]; then echo "ii 589824 0"; else echo "ii $(cat ' + mode + ') 0"; fi;;\n' +
        '  SetPictureMode) echo "setm $9" >> ' + log + '; ' + has(o.refuse) + 'echo "i -1"; exit 0;; esac; echo "$9" > ' + mode + '; echo "i 0";;\n' +
        'esac\n', {mode: 0o755});
    fs.writeFileSync(path.join(bin, 'vconftool'), '#!/bin/sh\n' +
        '[ "$2" = db/aitech/enable ] || [ "$5" = db/aitech/enable ] || exit 1\n' +
        (o.aitech === 'missing' ? 'echo "Error: Get: No such file or directory" >&2; exit 1\n' : '') +
        'case "$1" in\n' +
        '  get) echo "db/aitech/enable, value = $(cat ' + key + ') (Boolean)";;\n' +
        '  set) echo "seten $6" >> ' + log + '; v=False; [ "$6" = 1 ] && v=True\n' +
        '       if [ "$v" = False ] && [ "' + o.stuck + '" = true ] && [ ! -e ' + key + '.once ]; then : > ' + key + '.once; exit 0; fi\n' +
        '       echo $v > ' + key + ';;\n' +
        'esac\n', {mode: 0o755});
    fs.writeFileSync(mode, String(o.start || 655360)); fs.writeFileSync(key, o.aitech0);
    const scripts = [];
    const execute = async cmd => {
        const script = decode(cmd).replace(/sleep \d+/g, 'sleep 0');
        scripts.push(script);
        return {exit_code: 0, stdout: execFileSync('/bin/sh', ['-c', script], {env: {PATH: bin + ':' + process.env.PATH}}).toString()};
    };
    const calls = () => { try { return fs.readFileSync(log, 'utf8').trim().split('\n'); } catch (e) { return []; } };
    return {execute, scripts, calls, mode: () => +fs.readFileSync(mode, 'utf8'), aitech: () => fs.readFileSync(key, 'utf8').trim()};
}

(async () => {
    // --- the pill in the row ---------------------------------------------------------------------------------
    const parsed = {order: ['d/webapp@aaa'], registry: {aaa: {title: 'Netflix', appId: 'org.tizen.netflix-app', hidden: false}}, icons: {}, packageIcons: {}};
    const off = catalog.tsv(catalog.build(parsed)), on = catalog.tsv(catalog.build(parsed, {pictureRefresh: true}));
    assert.ok(!/picture-refresh/.test(off), 'no pill unless switched on');
    const lines = on.trim().split('\n');
    assert.equal(lines[lines.length - 1], 'picture\tReset picture\tpanel:picture-refresh', 'the pill closes the row');
    assert.ok(/^allapps\t/.test(lines[lines.length - 3]) && /^samsunghome\t/.test(lines[lines.length - 2]), 'after All apps and Samsung Home');
    console.log('PASS Reset picture pill: written after the two pills only when switched on');

    // --- the whole reset against the fake TV -----------------------------------------------------------------
    let f = tv(), r = await dock(f.execute).pictureRefresh();
    assert.deepEqual(f.calls(), ['seten 1', 'seten 0'], 'QN90A: Intelligent Mode on and off, as the owner does it in Settings');
    assert.equal(r.ok, true); assert.equal(r.way, 'aitech'); assert.equal(r.via, 'intelligent'); assert.equal(r.mid, 589824, 'the TV read Intelligent in between');
    assert.deepEqual(r.aitech, {before: 'False', mid: 'True', after: 'False'});
    assert.equal(f.mode(), 655360); assert.equal(f.aitech(), 'False', 'Intelligent Mode ends off');
    assert.equal(r.set2, '-', 'already back on Filmmaker Mode: no picture mode written');

    f = tv({start: 65537}); r = await dock(f.execute).pictureRefresh();
    assert.deepEqual(f.calls(), ['seten 1', 'seten 0', 'setm 655360'], 'back on Standard after the switch: Filmmaker Mode is set');
    assert.equal(r.ok, true); assert.equal(r.before, 65537); assert.equal(f.mode(), 655360, 'from Standard it also ends on Filmmaker Mode');

    f = tv({aitech0: 'True'}); r = await dock(f.execute).pictureRefresh();
    assert.equal(r.ok, true, 'Intelligent Mode already on: it is switched off and the picture ends on Filmmaker Mode');
    assert.equal(f.aitech(), 'False'); assert.equal(f.mode(), 655360);

    f = tv({stuck: true}); r = await dock(f.execute).pictureRefresh();
    assert.deepEqual(f.calls(), ['seten 1', 'seten 0', 'seten 0'], 'a switch that stays on is written off once more');
    assert.equal(r.ok, true); assert.equal(f.aitech(), 'False');

    f = tv({aitech: 'deaf'}); r = await dock(f.execute).pictureRefresh();
    assert.deepEqual(f.calls(), ['seten 1', 'seten 0', 'setm 589824', 'setm 65536', 'setm 655360'], 'the switch does not change the picture: the Dynamic way after it');
    assert.equal(r.ok, true); assert.equal(r.way, 'picture-mode'); assert.equal(r.via, 'dynamic'); assert.match(r.intelligent, /did not switch on \(655360\)/);
    assert.equal(r.aitechTry.way, 'aitech'); assert.equal(r.aitechTry.reached, false); assert.equal(f.aitech(), 'False', 'the switch ends off');
    assert.equal(f.mode(), 655360);

    f = tv({aitech: 'missing'}); r = await dock(f.execute).pictureRefresh();
    assert.deepEqual(f.calls(), ['setm 589824', 'setm 65536', 'setm 655360'], 'no switch on this TV: nothing written to vconf, Dynamic in between');
    assert.equal(r.ok, true); assert.match(r.intelligent, /no Intelligent Mode switch/); assert.equal(r.aitechTry.skipped, 'no_aitech_key');

    f = tv({aitech: 'missing', offered: [589824, 65536, 655360], refuse: []}); r = await dock(f.execute).pictureRefresh();
    assert.deepEqual(f.calls(), ['setm 589824', 'setm 655360'], '2022+: Intelligent is a picture mode');
    assert.equal(r.ok, true); assert.equal(r.via, 'intelligent');
    console.log('PASS Reset picture: Intelligent Mode switch on the QN90A, picture-mode and Dynamic fallback, always ends on Filmmaker');

    // --- Reset picture by itself at a wake (fork addition 2026-11-30) -----------------------------------------------
    {
        // A dock whose TV has been up `hours` and answers the power read with `pm` (memory/pm/state: 1 on, 4 standby).
        const autoDock = (opts) => {
            const o = Object.assign({hours: 30, pm: 1}, opts), t = tv();
            const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vetro-picture-'));
            let clock = 1000000;
            const execute = async cmd => /memory\/pm\/state/.test(decode(cmd)) ? {exit_code: 0, stdout: '[memory] memory/pm/state = Int32: ' + o.pm + '\n'} : t.execute(cmd);
            const d = new Dock({execute, dir: tmp, stateFile: path.join(tmp, 'state.json'), appsFile: path.join(tmp, 'apps.tsv'),
                sleep: async () => {}, now: () => clock, uptime: () => o.hours * 3600});
            return {d, t, o, tick: ms => { clock += ms; }};
        };
        let a = autoDock(), last = await a.d.pictureAutoAfterWake(600000);
        assert.equal(last, null, 'off by default: nothing runs'); assert.deepEqual(a.t.calls(), []);
        assert.equal((await a.d.status()).pictureAutoHours, 0);

        a = autoDock(); await a.d.setPictureAuto(24);
        last = await a.d.pictureAutoAfterWake(600000);
        assert.equal(last.ran, true); assert.equal(last.reason, 'ran'); assert.equal(last.result.ok, true); assert.equal(last.result.way, 'aitech');
        assert.deepEqual(a.t.calls(), ['seten 1', 'seten 0'], 'up 30 h, back from a 10 min standby: the reset runs');
        assert.equal(a.t.mode(), 655360); assert.equal(last.uptimeH, 30); assert.equal(last.awayS, 600);
        a.tick(3600000); last = await a.d.pictureAutoAfterWake(600000);
        assert.equal(last.ran, false); assert.match(last.reason, /reset less than 24 h ago/); assert.equal(a.t.calls().length, 2, 'not again an hour later');
        a.tick(24 * 3600000); last = await a.d.pictureAutoAfterWake(600000);
        assert.equal(last.ran, true, 'a day later it runs again');
        const st = await a.d.status();
        assert.equal(st.pictureAutoHours, 24); assert.equal(st.pictureAutoLast.ran, true, 'the decision is in /dock');

        a = autoDock({hours: 5}); await a.d.setPictureAuto(24);
        last = await a.d.pictureAutoAfterWake(600000);
        assert.equal(last.ran, false); assert.match(last.reason, /up for less than 24 h/); assert.deepEqual(a.t.calls(), []);

        a = autoDock(); await a.d.setPictureAuto(24);
        last = await a.d.pictureAutoAfterWake(20000);
        assert.equal(last.ran, false); assert.match(last.reason, /too briefly/, 'a dropped connection while watching is not a wake'); assert.deepEqual(a.t.calls(), []);

        a = autoDock({pm: 4}); await a.d.setPictureAuto(24);
        last = await a.d.pictureAutoAfterWake(600000);
        assert.equal(last.ran, false); assert.match(last.reason, /screen is not on \(standby\)/); assert.deepEqual(a.t.calls(), []);

        a = autoDock(); await a.d.setPictureAuto(24);
        last = await a.d.pictureAutoAfterWake(null);
        assert.equal(last.ran, true, 'how long it was away is unknown: the other checks decide');

        a = autoDock(); await a.d.setPictureAuto(24); a.d.noteWake(600000);
        for (let i = 0; i < 50 && !(a.d.pictureAutoLast && a.d.pictureAutoLast.ran); i++) await new Promise(r => setTimeout(r, 20));
        assert.equal(a.d.pictureAutoLast && a.d.pictureAutoLast.ran, true, 'noteWake starts it');

        for (const bad of ['24', -1, 169, 1.5, null]) await assert.rejects(autoDock().d.setPictureAuto(bad), /Invalid value/);
        assert.equal((await autoDock().d.setPictureAuto(168)).pictureAutoHours, 168);
        console.log('PASS Reset picture by itself: off by default, at a wake after N hours up with the screen on, not after a short drop, not twice within N hours');
    }

    // --- the service side ------------------------------------------------------------------------------------
    {
        let release, calls = 0;
        const dd = dock(() => { calls++; return new Promise(res => { release = res; }); });
        const first = dd.pictureRefresh(), second = await dd.pictureRefresh();
        assert.match(second.error, /already running/, 'never two at once');
        release({exit_code: 0, stdout: 'before=655360 via=intelligent step=589824 mid=589824 filmmaker=655360 after=655360 e0=False emid=True eafter=False set2=-\n'});
        assert.equal((await first).ok, true); assert.equal(calls, 1);
        assert.equal(dd.pictureRefreshLast.ok, true, 'the last result is kept');
        const s = dock(async () => ({exit_code: 0, stdout: ''}));
        s.pictureRefreshLast = dd.pictureRefreshLast;
        assert.equal((await s.status()).pictureRefreshLast.ok, true, 'and shown in the status');
    }
    {
        const dd = dock(async () => { throw new Error('agent gone'); });
        const res = await dd.pictureRefresh();
        assert.equal(res.ok, false); assert.match(res.error, /agent gone/);
        assert.equal((await dd.pictureRefresh()).ok, false, 'and a next try runs again');
    }
    await assert.rejects(dock(async () => ({})).setPictureRefresh('yes'), /Invalid value/);
    let probe = null;
    const pr = await dock(async cmd => { probe = decode(cmd); return {exit_code: 0, stdout: '== modes offered\n589824 i 2\n'}; }).pictureProbe();
    assert.equal(pr.ok, true); assert.match(pr.text, /589824 i 2/);
    assert.ok(!/SetPictureMode|SetAiIllumination|vconftool set|\brm |pkgcmd|app_launcher|systemctl|kill/.test(probe), 'the probe changes nothing');
    console.log('PASS Reset picture service: one at a time, result in status, errors reported, option checked, probe read-only');
})().catch(e => { console.log('FAIL ' + (e.stack || e)); process.exitCode = 1; });
