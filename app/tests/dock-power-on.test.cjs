'use strict';
// The launcher at power-on (dock.js showAtPowerOn, fork change 2026-11-28): which screen it opens over, the takeover of Samsung's
// Home, the 2021 firmware rule (only over the TV tuner, never an HDMI picture), and the retry while the dock's pipe is not open yet.
// The decision script runs in a real shell against a fake vconftool, with the dock's pid file, pipe and get_root_app moved into a
// temporary folder; a reader on the pipe sees the word the dock would get.
const assert = require('assert').strict, fs = require('fs'), os = require('os'), path = require('path');
const {execFileSync} = require('child_process');
const {Dock} = require('../service/dock.js');

function dock(execute, extra) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vetro-poweron-'));
    return new Dock(Object.assign({execute, dir: tmp, stateFile: path.join(tmp, 'state.json'), appsFile: path.join(tmp, 'apps.tsv'),
        sleep: async () => {}, now: () => 0, uptime: () => 60, serviceStart: 30}, extra));
}
const decode = cmd => Buffer.from(cmd.split(' ')[1], 'base64').toString('utf8');
const on = {enabled: true, customApp: null};

(async () => {
    // --- the script, run for real ----------------------------------------------------------------------------
    let script = null;
    await dock(async cmd => { script = decode(cmd); return {exit_code: 0, stdout: 'skip\n'}; }).showAtPowerOn(on);
    assert.ok(script && script.includes('memory/window_system/screensaver_on_off'), 'the screen saver is still guarded against');

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vetro-poweron-sh-')), bin = path.join(dir, 'bin');
    fs.mkdirSync(bin);
    const pid = path.join(dir, 'pid'), fifo = path.join(dir, 'fifo'), rootApp = path.join(dir, 'get_root_app');
    execFileSync('mkfifo', [fifo]);
    const reader = fs.openSync(fifo, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK);
    const local = script.split('/home/owner/tvlauncher.pid').join(pid).split('/home/owner/tvlauncher.fifo').join(fifo)
        .split('/usr/bin/get_root_app').join(rootApp);
    function said() { const b = Buffer.alloc(256); try { return b.slice(0, fs.readSync(reader, b, 0, 256, null)).toString().trim(); } catch (e) { return ''; } }
    function run({front, source = 0, saver = false, root = false, dockUp = true}) {
        fs.writeFileSync(path.join(bin, 'vconftool'), '#!/bin/sh\ncase "$2" in\n' +
            '  memory/appfw/current_fullscreen_appid) echo "memory/appfw/current_fullscreen_appid, value = ' + front + ' (String)";;\n' +
            (source === null ? '' : '  memory/system/source_type) echo "memory/system/source_type, value = ' + source + ' (Int32)";;\n') +
            '  memory/window_system/screensaver_on_off) echo "memory/window_system/screensaver_on_off, value = ' + (saver ? 'True' : 'False') + ' (Bool)";;\n' +
            '  *) exit 1;;\nesac\n', {mode: 0o755});
        if (root) fs.writeFileSync(rootApp, ''); else try { fs.unlinkSync(rootApp); } catch (e) {}
        fs.writeFileSync(pid, dockUp ? String(process.pid) : '');
        said();
        const out = execFileSync('/bin/sh', ['-c', local], {env: {PATH: bin + ':' + process.env.PATH}}).toString().trim();
        return {out, word: said()};
    }

    assert.deepEqual(run({front: 'org.tizen.tv-viewer', source: 0}), {out: 'shown', word: 'show'}, '2021: Live TV on the tuner gets the dock');
    assert.deepEqual(run({front: 'org.tizen.tv-viewer', source: 14}), {out: 'skip', word: ''}, '2021: an HDMI picture is left alone');
    assert.deepEqual(run({front: 'org.tizen.tv-viewer', source: null}), {out: 'shown', word: 'show'}, '2021: an unreadable input counts as the tuner');
    assert.deepEqual(run({front: 'org.tizen.tv-viewer', source: 14, root: true}), {out: 'shown', word: 'show'}, '2022+: as before, any input');
    assert.deepEqual(run({front: 'com.samsung.tv.csfs'}), {out: 'takeover', word: 'takeover'}, "Samsung's Home is taken over");
    assert.deepEqual(run({front: 'com.samsung.tv.home.sidebar', root: true}), {out: 'takeover', word: 'takeover'}, "2025 Home rows are taken over too");
    assert.deepEqual(run({front: 'org.tizen.netflix-app'}), {out: 'skip', word: ''}, 'an app the user opened is left alone');
    assert.deepEqual(run({front: ''}), {out: 'wait', word: ''}, 'nothing in front yet: wait');
    assert.deepEqual(run({front: 'org.tizen.tv-viewer', saver: true}), {out: 'wait', word: ''}, 'screen saver: wait');
    assert.deepEqual(run({front: 'com.samsung.tv.csfs', dockUp: false}), {out: 'wait', word: ''}, 'dock not reading yet: wait');
    fs.closeSync(reader);
    console.log('PASS power-on script: tuner / HDMI / 2022+ / Samsung Home takeover / user app / wait cases');

    // --- retry, marks and guards in the service ----------------------------------------------------------------
    {
        const outs = ['wait', 'wait', 'takeover'], calls = [];
        const d = dock(async cmd => { calls.push(cmd); return {exit_code: 0, stdout: outs.shift() + '\n'}; });
        await d.showAtPowerOn(on);
        assert.equal(calls.length, 3, 'tried again while the dock was not reading');
        assert.equal(d.powerOnShown, true);
        assert.equal(typeof d.timeline.shownAtPowerOn, 'number');
        assert.equal(d.timeline.takeover, true, 'the takeover is in the boot timeline');
        await d.showAtPowerOn(on);
        assert.equal(calls.length, 3, 'once per boot');
    }
    {
        const calls = [];
        const d = dock(async cmd => { calls.push(cmd); return {exit_code: 0, stdout: 'wait\n'}; });
        await d.showAtPowerOn(on);
        assert.equal(calls.length, 8, 'a few tries, then the next supervision round');
        assert.equal(d.powerOnShown, undefined);
        await d.showAtPowerOn(on);
        assert.equal(calls.length, 16, 'the next round tries again');
    }
    {
        const calls = [];
        const d = dock(async cmd => { calls.push(cmd); return {exit_code: 0, stdout: 'skip\n'}; });
        await d.showAtPowerOn(on);
        assert.equal(d.powerOnShown, true); assert.equal(d.timeline.shownAtPowerOn, undefined, 'a skip is not a show');
    }
    {
        let release, calls = 0;
        const d = dock(() => { calls++; return new Promise(r => { release = r; }); });
        const first = d.showAtPowerOn(on), second = d.showAtPowerOn(on);
        release({exit_code: 0, stdout: 'shown\n'});
        await Promise.all([first, second]);
        assert.equal(calls, 1, 'never two at once (it runs beside the supervision)');
    }
    for (const [why, extra, st] of [['outside the power-on window', {uptime: () => 500}, on], ['a service started late', {serviceStart: 400, uptime: () => 410}, on],
        ['custom launcher mode', {}, {enabled: true, customApp: 'x.y'}], ['launcher off', {}, {enabled: false, customApp: null}]]) {
        let calls = 0;
        await dock(async () => { calls++; return {exit_code: 0, stdout: 'shown\n'}; }, extra).showAtPowerOn(st);
        assert.equal(calls, 0, 'nothing at power-on: ' + why);
    }
    // An agent that fails is not a reason to throw into the supervision.
    await dock(async () => { throw new Error('agent gone'); }).showAtPowerOn(on);
    console.log('PASS power-on show: retried while the dock is not reading, once per boot, takeover marked, guards kept');
})().catch(e => { console.log('FAIL ' + (e.stack || e)); process.exitCode = 1; });
