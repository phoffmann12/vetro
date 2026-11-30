'use strict';
// Fork addition (2026-11-30): the weather the launcher shows with its clock over the background (dock --clock, ui InfoOverlay).
// The service fetches a forecast from Open-Meteo (no account, no key) for the place the owner set (dock state weather:
// {name, lat, lon}) at most every INTERVAL_MS, and writes it as a small TSV the launcher reads (FILE; WeatherInfo.cs parses it).
// Best effort: a failed fetch keeps the last file (the launcher hides a forecast older than 3 h) and is tried again after
// RETRY_MS. The place is set once by name: Open-Meteo's geocoding turns it into coordinates. These are outbound calls to
// open-meteo.com, made only while a place is set; they carry the place's coordinates (or its name, once, when it is set).
// ES5 for the service's Node.
var fs = require('fs'), path = require('path');
var bg = require('./dock-backgrounds.js');

var FILE = '/home/owner/share/vetro/weather.tsv';   // the launcher gets this path (dock --clock)
var INTERVAL_MS = 30 * 60 * 1000;
var RETRY_MS = 5 * 60 * 1000;
var NAME_RE = /^[^\t\r\n\u0000-\u001f]{1,60}$/;

var get = bg._get;
var lastAt = 0, lastOk = false, lastKey = null, inFlight = false, last = null;

// {name, lat, lon} with a printable name of 1-60 characters and coordinates in range (4 decimals, about 10 m); null otherwise.
function cleanPlace(v) {
    if (!v || typeof v !== 'object' || typeof v.name !== 'string' || !NAME_RE.test(v.name.trim())) return null;
    var lat = Number(v.lat), lon = Number(v.lon);
    if (typeof v.lat !== 'number' || typeof v.lon !== 'number' || !isFinite(lat) || !isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
    return {name: v.name.trim(), lat: Math.round(lat * 10000) / 10000, lon: Math.round(lon * 10000) / 10000};
}
function forecastUrl(p) {
    return 'https://api.open-meteo.com/v1/forecast?latitude=' + p.lat + '&longitude=' + p.lon +
        '&current=temperature_2m,weather_code,is_day&daily=weather_code,temperature_2m_max,temperature_2m_min&timezone=auto&forecast_days=4';
}
function geocodeUrl(name) {
    return 'https://geocoding-api.open-meteo.com/v1/search?count=1&language=de&format=json&name=' + encodeURIComponent(name);
}
function getJson(url) {
    return new Promise(function (resolve, reject) {
        get(url, 2, function (err, buf) {
            if (err) return reject(err);
            try { resolve(JSON.parse(buf.toString('utf8'))); } catch (e) { reject(new Error('Open-Meteo sent no JSON')); }
        });
    });
}
var num = function (v) { return typeof v === 'number' && isFinite(v); };
var round = function (v) { return Math.round(v); };

// The file's text from Open-Meteo's answer. Throws when the answer lacks the current weather.
function render(place, json, now) {
    var c = json && json.current, d = json && json.daily;
    if (!c || !num(c.temperature_2m) || !num(c.weather_code)) throw new Error('Open-Meteo sent no current weather');
    var lines = ['# Weather for the Vetro launcher (fork), from Open-Meteo; written by Vetro, read by the launcher', 'at\t' + Math.floor(now / 1000),
        'place\t' + place.name.replace(/[\t\r\n]/g, ' '), 'now\t' + round(c.temperature_2m) + '\t' + round(c.weather_code) + '\t' + (c.is_day === 0 ? 0 : 1)];
    if (d && d.time && d.time.length) {
        for (var i = 0; i < d.time.length && i < 4; i++) {
            if (!/^\d{4}-\d{2}-\d{2}$/.test(d.time[i]) || !num(d.weather_code[i]) || !num(d.temperature_2m_max[i]) || !num(d.temperature_2m_min[i])) continue;
            lines.push('day\t' + d.time[i] + '\t' + round(d.weather_code[i]) + '\t' + round(d.temperature_2m_max[i]) + '\t' + round(d.temperature_2m_min[i]));
        }
    }
    return lines.join('\n') + '\n';
}

function ensureDir() {
    try {
        [path.dirname(path.dirname(FILE)), path.dirname(FILE)].forEach(function (d) { try { fs.mkdirSync(d); } catch (e) { if (e.code !== 'EEXIST') throw e; } });
        return true;
    } catch (e) { return false; }
}
function remove() { try { fs.unlinkSync(FILE); } catch (e) { /* not there */ } }

// One fetch when a place is set and it is due (or the place changed, or force). Resolves the last result {at, ok, error?, place},
// or null when nothing ran; never rejects. With no place the file goes, so the launcher shows the clock alone.
function tick(place, now, force) {
    now = now || Date.now();
    place = cleanPlace(place);
    if (!place) { if (lastKey !== null) { remove(); lastKey = null; last = null; } return Promise.resolve(null); }
    var key = place.lat + ',' + place.lon + ',' + place.name;
    var due = force || key !== lastKey || now - lastAt >= (lastOk ? INTERVAL_MS : RETRY_MS);
    if (!due || inFlight || !ensureDir()) return Promise.resolve(null);
    inFlight = true; lastAt = now; lastKey = key;
    return getJson(forecastUrl(place)).then(function (json) {
        var tmp = FILE + '.tmp';
        fs.writeFileSync(tmp, render(place, json, now));
        fs.renameSync(tmp, FILE);   // atomic: the launcher never reads half a file
        lastOk = true;
        return (last = {at: now, ok: true, place: place.name});
    }).catch(function (e) {
        lastOk = false;
        return (last = {at: now, ok: false, error: e.message, place: place.name});
    }).then(function (r) { inFlight = false; return r; });
}

// A place from a name ("Köln", "Berlin, Deutschland"): Open-Meteo's best match. Rejects when nothing matches.
function geocode(name) {
    if (typeof name !== 'string' || !NAME_RE.test(name.trim())) return Promise.reject(new Error('Invalid place name'));
    return getJson(geocodeUrl(name.trim().split(',')[0].trim())).then(function (json) {
        var r = json && json.results && json.results[0];
        var place = r && cleanPlace({name: String(r.name || ''), lat: r.latitude, lon: r.longitude});
        if (!place) throw new Error('No place called ' + name.trim());
        return place;
    });
}

module.exports = {tick: tick, geocode: geocode, cleanPlace: cleanPlace, render: render, forecastUrl: forecastUrl, FILE: FILE,
    last: function () { return last; },
    // Tests: another fetch and another file, and a fresh start.
    _setGet: function (fn, file) { get = fn || bg._get; FILE = file || module.exports.FILE; lastAt = 0; lastOk = false; lastKey = null; inFlight = false; last = null; }};
