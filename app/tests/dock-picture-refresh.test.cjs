'use strict';
// "Reset picture" (fork addition 2026-11-28): the pill in the launcher row, and the service's switch to Intelligent and back to
// Filmmaker Mode. Every root command the service sends runs in a real shell against a fake busctl that keeps avocd's state in files
// (picture mode, adaptive mode) and answers like the QN90A: GetPictureMode gives two numbers, 589824 is not a choosable picture mode
// there (CheckPictureModeByMode 2, SetPictureMode -1), and Intelligent is reached through SetAdaptiveMode instead.
const assert = require('assert').strict, fs = require('fs'), os = require('os'), path = require('path');
const {execFileSync} = require('child_process');
const catalog = require('../service/dock-catalog.js');
const {Dock, adaptivePlan, methodArgs} = require('../service/dock.js');

const decode = cmd => Buffer.from(cmd.split(' ')[1], 'base64').toString('utf8');
function dock(execute) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vetro-picture-'));
    return new Dock({execute, dir: tmp, stateFile: path.join(tmp, 'state.json'), appsFile: path.join(tmp, 'apps.tsv'), sleep: async () => {}, now: () => 1234, uptime: () => 9999});
}
const xml = (a, b) => '<method name="SetAdaptiveMode">\n  <arg type="i" name="' + a + '" direction="in"/>\n  <arg type="i" name="' + b + '" direction="in"/>\n' +
    '  <arg type="i" name="ret" direction="out"/>\n</method>\n<method name="GetAdaptiveMode">\n  <arg type="i" name="type" direction="in"/>\n' +
    '  <arg type="i" name="mode" direction="out"/>\n  <arg type="i" name="ret" direction="out"/>\n</method>';

// A fake avocd. opts: offered (choosable picture modes), args (SetAdaptiveMode's in-argument names), order ('value-type' | 'type-value':
// where it really reads the value), adaptiveCheck, refuseAdaptive, refuse (picture modes SetPictureMode answers -1 to).
function tv(opts) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vetro-avoc-')), bin = path.join(dir, 'bin'), mode = path.join(dir, 'mode'), ad = path.join(dir, 'adaptive'), log = path.join(dir, 'calls');
    fs.mkdirSync(bin);
    const o = Object.assign({offered: [65536, 655360, 65537], args: ['mode', 'type'], order: 'value-type', adaptiveCheck: 1, refuseAdaptive: false, refuse: [589824, 589825]}, opts);
    const has = list => 'case " ' + list.join(' ') + ' " in *" $9 "*) ';
    fs.writeFileSync(path.join(bin, 'busctl'), '#!/bin/sh\n' +
        'if [ "$3" = introspect ]; then cat <<\'XML\'\n' + xml(o.args[0], o.args[1]) + '\nXML\nexit 0; fi\n' +
        'v=$9; [ "' + o.order + '" = type-value ] && v=${10}\n' +
        'case "$7" in\n' +
        '  CheckAdaptiveMode) echo "i ' + o.adaptiveCheck + '";;\n' +
        '  CheckPictureModeByMode) ' + has(o.offered) + 'echo "i 1";; *) echo "i 2";; esac;;\n' +
        '  GetPictureMode) if [ "$(cat ' + ad + ')" = 1 ]; then echo "ii 589824 0"; else echo "ii $(cat ' + mode + ') 0"; fi;;\n' +
        '  GetAdaptiveMode) echo "ii $(cat ' + ad + ') 0";;\n' +
        '  SetPictureMode) echo "setm $9" >> ' + log + '; ' + has(o.refuse) + 'echo "i -1"; exit 0;; esac; echo "$9" > ' + mode + '; echo "i 0";;\n' +
        '  SetAdaptiveMode) echo "seta $v" >> ' + log + '; ' + (o.refuseAdaptive ? 'echo "i -1"; exit 0; ' : '') + 'echo "$v" > ' + ad + '; echo "i 0";;\n' +
        'esac\n', {mode: 0o755});
    fs.writeFileSync(mode, String(o.start || 655360)); fs.writeFileSync(ad, String(o.adaptive0 || 0));
    const scripts = [];
    const execute = async cmd => {
        const script = decode(cmd).replace(/sleep \d+/g, 'sleep 0');
        scripts.push(script);
        return {exit_code: 0, stdout: execFileSync('/bin/sh', ['-c', script], {env: {PATH: bin + ':' + process.env.PATH}}).toString()};
    };
    const calls = () => { try { return fs.readFileSync(log, 'utf8').trim().split('\n'); } catch (e) { return []; } };
    return {execute, scripts, calls, mode: () => +fs.readFileSync(mode, 'utf8'), adaptive: () => +fs.readFileSync(ad, 'utf8')};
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

    // --- reading SetAdaptiveMode's arguments ---------------------------------------------------------------------
    assert.deepEqual(methodArgs(xml('mode', 'type'), 'SetAdaptiveMode', 'in'), ['mode', 'type']);
    assert.deepEqual(methodArgs(xml('mode', 'type'), 'GetAdaptiveMode', 'out'), ['mode', 'ret']);
    const t = (a, b, check = 'i_1', pm = 'i_2') => adaptivePlan(xml(a, b) + '\ncheck=' + check + '\npm=' + pm);
    assert.equal(t('mode', 'type'), 'value-type'); assert.equal(t('type', 'adaptive_mode'), 'type-value'); assert.equal(t('value', 'type'), 'value-type');
    assert.equal(t('arg0', 'arg1'), null, 'names that do not say which is which: never used');
    assert.equal(t('mode', 'value'), null, 'two value-like names: never used');
    assert.equal(t('mode', 'type', 'i_0'), null, 'the TV does not offer adaptive mode');
    assert.equal(t('mode', 'type', 'i_1', 'i_1'), null, 'Intelligent is a choosable picture mode (2022+): the picture-mode way');
    console.log('PASS SetAdaptiveMode is used only when its argument names are clear');

    // --- the whole reset against the fake TV -----------------------------------------------------------------
    let f = tv(), d = dock(f.execute), r = await d.pictureRefresh();
    assert.deepEqual(f.calls(), ['seta 1', 'seta 0', 'setm 655360'], 'QN90A: Intelligent Mode on, off, then Filmmaker Mode');
    assert.equal(r.ok, true); assert.equal(r.via, 'intelligent'); assert.equal(r.mid, 589824, 'the TV read Intelligent in between');
    assert.deepEqual(r.adaptive, {before: 0, mid: 1, after: 0, on: 'i_0', off: 'i_0'});
    assert.equal(f.mode(), 655360); assert.equal(f.adaptive(), 0, 'Intelligent Mode ends off');
    const introspections = () => f.scripts.filter(s => /xml-interface introspect/.test(s)).length;
    await d.pictureRefresh();
    assert.equal(introspections(), 1, 'the arguments are read once per run of the service');

    f = tv({args: ['type', 'mode'], order: 'type-value'}); r = await dock(f.execute).pictureRefresh();
    assert.deepEqual(f.calls(), ['seta 1', 'seta 0', 'setm 655360'], 'type first: the value goes second');
    assert.equal(r.ok, true); assert.equal(f.adaptive(), 0);

    f = tv({args: ['arg0', 'arg1']}); r = await dock(f.execute).pictureRefresh();
    assert.deepEqual(f.calls(), ['setm 589824', 'setm 65536', 'setm 655360'], 'unclear names: adaptive never touched, Dynamic in between');
    assert.equal(r.ok, true); assert.equal(r.via, 'dynamic'); assert.match(r.intelligent, /not offered/);

    f = tv({refuseAdaptive: true}); r = await dock(f.execute).pictureRefresh();
    assert.deepEqual(f.calls(), ['seta 1', 'seta 0', 'setm 655360', 'setm 589824', 'setm 65536', 'setm 655360'], 'adaptive refused: the Dynamic way after it');
    assert.equal(r.ok, true); assert.equal(r.via, 'dynamic'); assert.match(r.intelligent, /did not switch on/);
    assert.equal(f.mode(), 655360);

    f = tv({offered: [589824, 65536, 655360], refuse: []}); r = await dock(f.execute).pictureRefresh();
    assert.deepEqual(f.calls(), ['setm 589824', 'setm 655360'], '2022+: Intelligent is a picture mode, SetAdaptiveMode is not used');
    assert.equal(r.ok, true); assert.equal(r.via, 'intelligent');

    f = tv({adaptive0: 2}); r = await dock(f.execute).pictureRefresh();
    assert.ok(!f.calls().some(c => /^seta/.test(c)), 'adaptive mode not 0 before: never written');
    assert.equal(f.adaptive(), 2, 'left as it was');
    assert.equal(r.via, 'dynamic'); assert.match(r.intelligent, /not off before \(a0_2\)/);

    f = tv({start: 65537}); r = await dock(f.execute).pictureRefresh();
    assert.equal(f.mode(), 655360, 'from Standard it also ends on Filmmaker Mode'); assert.equal(r.before, 65537);
    console.log('PASS Reset picture: Intelligent Mode via adaptive mode on the QN90A, Dynamic fallback, 2022+ picture mode, always ends on Filmmaker');

    // --- the service side ------------------------------------------------------------------------------------
    {
        let release, calls = 0;
        const dd = dock(() => { calls++; return new Promise(res => { release = res; }); });
        dd.adaptivePlanned = 'none';
        const first = dd.pictureRefresh(), second = await dd.pictureRefresh();
        assert.match(second.error, /already running/, 'never two at once');
        release({exit_code: 0, stdout: 'before=655360 via=dynamic step=65536 mid=65536 filmmaker=655360 after=655360 set1=i_-1/i_0 set2=i_0\n'});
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
    assert.ok(!/SetPictureMode|SetAdaptiveMode|vconftool set|\brm |pkgcmd|app_launcher|systemctl|kill/.test(probe), 'the probe changes nothing');
    console.log('PASS Reset picture service: one at a time, result in status, errors reported, option checked, probe read-only');
})().catch(e => { console.log('FAIL ' + (e.stack || e)); process.exitCode = 1; });
