'use strict';
// Fork addition (2026-11-30): the clock and weather over the launcher background. The service fetches Open-Meteo's forecast for
// the owner's place and writes the file the launcher reads (dock-weather.js); the dock passes --clock with that file. No network:
// the fetch is replaced with canned answers.
const assert = require('assert').strict, fs = require('fs'), os = require('os'), path = require('path');
const weather = require('../service/dock-weather.js');
const {Dock} = require('../service/dock.js');

const FORECAST = {current: {temperature_2m: 6.6, weather_code: 3, is_day: 1},
    daily: {time: ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03'], weather_code: [3, 61, 0, 71],
        temperature_2m_max: [8.4, 7.2, 5.5, 1.6], temperature_2m_min: [2.6, 3.1, -1.4, -3.5]}};
const GEO = {results: [{name: 'Köln', latitude: 50.93333, longitude: 6.95, country: 'Deutschland'}]};

(async () => {
    // --- place and file ----------------------------------------------------------------------------------------------
    assert.deepEqual(weather.cleanPlace({name: ' Köln ', lat: 50.933333, lon: 6.95}), {name: 'Köln', lat: 50.9333, lon: 6.95});
    for (const bad of [null, 'Köln', {name: '', lat: 1, lon: 1}, {name: 'x\ty', lat: 1, lon: 1}, {name: 'x', lat: 91, lon: 0}, {name: 'x', lat: 0, lon: -181},
        {name: 'x', lat: '50', lon: 6}, {name: 'x'.repeat(61), lat: 0, lon: 0}]) assert.equal(weather.cleanPlace(bad), null, JSON.stringify(bad));
    const text = weather.render({name: 'Köln', lat: 50.93, lon: 6.95}, FORECAST, 1796052000000);
    assert.deepEqual(text.trim().split('\n').slice(1), ['at\t1796052000', 'place\tKöln', 'now\t7\t3\t1',
        'day\t2026-11-30\t3\t8\t3', 'day\t2026-12-01\t61\t7\t3', 'day\t2026-12-02\t0\t6\t-1', 'day\t2026-12-03\t71\t2\t-3'], 'rounded (Math.round: -3.5 to -3), one line each');
    assert.throws(() => weather.render({name: 'x', lat: 0, lon: 0}, {daily: FORECAST.daily}, 0), /no current weather/);
    assert.match(weather.forecastUrl({name: 'x', lat: 50.93, lon: 6.95}), /^https:\/\/api\.open-meteo\.com\/v1\/forecast\?latitude=50\.93&longitude=6\.95&current=temperature_2m,weather_code,is_day&daily=/);
    console.log('PASS weather file: place checked, Open-Meteo answer rounded into the lines the launcher reads');

    // --- fetching ----------------------------------------------------------------------------------------------------
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vetro-weather-')), file = path.join(dir, 'share', 'vetro', 'weather.tsv');
    fs.mkdirSync(path.join(dir, 'share'));
    let urls = [], answer = FORECAST, fail = null;
    weather._setGet((url, redirects, cb) => { urls.push(url); setImmediate(() => fail ? cb(fail) : cb(null, Buffer.from(JSON.stringify(/geocoding/.test(url) ? GEO : answer)))); }, file);
    const place = {name: 'Köln', lat: 50.9333, lon: 6.95};
    let r = await weather.tick(place, 1000000);
    assert.equal(r.ok, true); assert.ok(fs.readFileSync(file, 'utf8').includes('now\t7\t3\t1'), 'written'); assert.equal(urls.length, 1);
    assert.equal(await weather.tick(place, 1000000 + 60000), null, 'not again within 30 min');
    r = await weather.tick(place, 1000000 + 31 * 60000);
    assert.equal(r.ok, true); assert.equal(urls.length, 2, 'every 30 min');
    fail = new Error('timeout');
    r = await weather.tick(place, 1000000 + 62 * 60000);
    assert.equal(r.ok, false); assert.equal(r.error, 'timeout'); assert.ok(fs.existsSync(file), 'a failed fetch keeps the last file');
    assert.equal(await weather.tick(place, 1000000 + 64 * 60000), null);
    fail = null;
    r = await weather.tick(place, 1000000 + 68 * 60000);
    assert.equal(r.ok, true, 'tried again after 5 min');
    answer = {current: {}};
    r = await weather.tick(place, 1000000 + 68 * 60000, true);
    assert.equal(r.ok, false, 'force fetches at once'); assert.match(r.error, /no current weather/);
    assert.ok(fs.readFileSync(file, 'utf8').includes('now\t7'), 'a bad answer never replaces a good file');
    answer = FORECAST;
    r = await weather.tick({name: 'Berlin', lat: 52.52, lon: 13.41}, 1000000 + 69 * 60000);
    assert.equal(r.ok, true, 'another place fetches at once'); assert.match(urls[urls.length - 1], /latitude=52\.52/);
    assert.equal(await weather.tick(null, 1000000 + 70 * 60000), null);
    assert.ok(!fs.existsSync(file), 'no place: the file goes, the clock stands alone');
    assert.deepEqual(await weather.geocode('Köln, Deutschland'), {name: 'Köln', lat: 50.9333, lon: 6.95});
    assert.match(urls[urls.length - 1], /geocoding-api\.open-meteo\.com\/v1\/search\?count=1&language=de&format=json&name=K%C3%B6ln$/, 'only the place name is sent');
    const saved = GEO.results; GEO.results = [];
    await assert.rejects(weather.geocode('Nirgendwo'), /No place called Nirgendwo/); GEO.results = saved;
    await assert.rejects(weather.geocode('a\tb'), /Invalid place name/);
    console.log('PASS weather fetch: every 30 min, again after 5 min on a failure, a bad answer keeps the file, no place removes it, place by name');

    // --- the launcher's flag and the settings --------------------------------------------------------------------------
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vetro-dock-'));
    const d = new Dock({execute: async () => ({exit_code: 0, stdout: ''}), dir: tmp, stateFile: path.join(tmp, 'state.json'), appsFile: path.join(tmp, 'apps.tsv'),
        sleep: async () => {}, now: () => 1234, uptime: () => 9999});
    assert.ok(!/--clock/.test(d.startScript()), 'off by default');
    const st = await d.setClock(true);
    assert.equal(st.clock, true);
    assert.ok(!/--clock/.test(d.startScript()), 'no background: nothing to draw it on');
    d.patchState({background: 'shuffle'});
    assert.match(d.startScript(), / --clock '\/home\/owner\/share\/vetro\/weather\.tsv'/, 'with a background the launcher gets the weather file');
    await assert.rejects(d.setClock('yes'), /Invalid value/);
    assert.deepEqual((await d.setWeather({name: 'Köln', lat: 50.9333, lon: 6.95})).weather, {name: 'Köln', lat: 50.9333, lon: 6.95});
    await assert.rejects(d.setWeather({name: 'x', lat: 100, lon: 0}), /Invalid place/);
    assert.equal((await d.setWeather(null)).weather, null);
    console.log('PASS clock setting: off by default, --clock with the weather file only over a background, place checked');
})().catch(e => { console.log('FAIL ' + (e.stack || e)); process.exitCode = 1; });
