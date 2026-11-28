'use strict';
// A pool of royalty-free background images for the launcher's shuffle mode (dock --background shuffle). The service fetches a
// fresh random image from picsum.photos into the share folder now and then; the launcher shows a random one (the package's own
// bundled images plus these) on each open. All best effort: a failed fetch leaves the pool as it was, and with no network the
// bundled images alone are used. It is an outbound call to picsum.photos, made only while the shuffle background is switched on.
var fs = require('fs'), path = require('path'), https = require('https'), http = require('http');

var DIR = '/home/owner/share/vetro/backgrounds';
var SOURCE = 'https://picsum.photos/3840/2160';   // 4K source; the compositor renders at 1080 on the tested TVs, so it is downscaled (smooth-scaled) on screen
var MAX = 10;                                      // newest images kept; older ones pruned
var INTERVAL_MS = 20 * 60 * 1000;                 // at most one fetch this often
var MAX_BYTES = 8 * 1024 * 1024;                  // a sane cap per image

var lastAt = 0, inFlight = false;

// One level at a time (no {recursive}: the service must still load and run on Node 4, Tizen 4 and 5.5).
function ensureDir() {
    try {
        [path.dirname(DIR), DIR].forEach(function (d) { try { fs.mkdirSync(d); } catch (e) { if (e.code !== 'EEXIST') throw e; } });
        return true;
    } catch (e) { return false; }
}

// GET following a couple of redirects (picsum 302s to its CDN). cb(err) or cb(null, buffer).
function get(url, redirects, cb) {
    var mod = url.indexOf('https:') === 0 ? https : http, done = false;
    function fail(e) { if (!done) { done = true; cb(e); } }
    var req = mod.get(url, function (res) {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirects > 0) {
            res.resume();
            return get(res.headers.location, redirects - 1, cb);
        }
        if (res.statusCode !== 200) { res.resume(); return fail(new Error('HTTP ' + res.statusCode)); }
        var chunks = [], total = 0;
        res.on('data', function (d) { total += d.length; if (total > MAX_BYTES) { req.destroy(); return fail(new Error('too large')); } chunks.push(d); });
        res.on('end', function () { if (!done) { done = true; cb(null, Buffer.concat(chunks)); } });
        res.on('error', fail);
    });
    req.on('error', fail);
    req.setTimeout(15000, function () { req.destroy(new Error('timeout')); });
}

function prune() {
    try {
        var all = fs.readdirSync(DIR);
        // Keep only the newest MAX images; drop the rest so the pool never grows without bound.
        all.filter(function (f) { return /^bg-\d+\.jpg$/.test(f); })
            .map(function (f) { return {f: f, n: parseInt(f.slice(3), 10)}; })
            .sort(function (a, b) { return b.n - a.n; })
            .slice(MAX).forEach(function (o) { try { fs.unlinkSync(path.join(DIR, o.f)); } catch (e) {} });
        // Stray temp files from an interrupted write (rename never completed).
        all.filter(function (f) { return /^\.bg-\d+\.tmp$/.test(f); }).forEach(function (f) { try { fs.unlinkSync(path.join(DIR, f)); } catch (e) {} });
    } catch (e) {}
}

// One fetch if the shuffle background is on and the interval has passed. Resolves true when an image was added, false otherwise;
// never rejects. now: milliseconds (Date.now by default; a test may pass its own).
function tick(enabled, now) {
    now = now || Date.now();
    if (!enabled || inFlight || now - lastAt < INTERVAL_MS) return Promise.resolve(false);
    if (!ensureDir()) return Promise.resolve(false);
    lastAt = now; inFlight = true;
    return new Promise(function (resolve) {
        get(SOURCE, 3, function (err, buf) {
            inFlight = false;
            if (err || !buf || buf.length < 1024) return resolve(false);
            try {
                var tmp = path.join(DIR, '.bg-' + now + '.tmp'), out = path.join(DIR, 'bg-' + now + '.jpg');
                fs.writeFileSync(tmp, buf);
                fs.renameSync(tmp, out);   // atomic: the launcher never reads a half-written file
                prune();
                resolve(true);
            } catch (e) { resolve(false); }
        });
    });
}

module.exports = {tick: tick, DIR: DIR, SOURCE: SOURCE, _get: get};
