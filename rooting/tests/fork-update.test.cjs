'use strict';
// Fork addition (2026-11-30): rooting/fork-update.cjs numbers each self-update bundle so the TV always takes it as newer, and the
// package builder writes that number into build-info.js only.
const assert = require('assert').strict;
const crypto = require('crypto');
const updater = require('../../app/service/updater.js');
const { nextVersion } = require('../fork-update.cjs');

// --- the fork build numbers --------------------------------------------------------------------------------------
assert.equal(nextVersion('0.7.2', '0.7.2'), '0.7.201', 'first fork build over the installed release');
assert.equal(nextVersion('0.7.2', null), '0.7.201', 'a TV that does not say its version');
assert.equal(nextVersion('0.7.2', '0.7.201'), '0.7.202', 'the next build');
assert.equal(nextVersion('0.7.2', '0.7.150'), '0.7.201', 'any older version below the range');
assert.equal(nextVersion('0.7.3', '0.7.250'), '0.7.301', 'a new release starts above every build of the last one');
assert.equal(nextVersion('1.0.0', '0.7.299'), '1.0.1');
assert.throws(() => nextVersion('0.7.2', '0.7.299'), /No fork build number left/);
assert.throws(() => nextVersion('0.7.2', '0.8.0'), /newer than this tree/, 'never sends an older version');
assert.throws(() => nextVersion('0.7.2', '0.7.301'), /newer than this tree/);
assert.throws(() => nextVersion('0.7.99', '0.7.2'), /patch below 99/, 'the build number must stay within four digits');
assert.throws(() => nextVersion('x', '0.7.2'), /no x\.y\.z version/);
for (const v of ['0.7.201', '0.7.299', '0.7.301', '1.0.1']) assert.ok(/^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(v), 'the updater reads ' + v);
console.log('PASS fork build numbers: always newer than the TV, a new release above every build of the last, never past four digits');

// --- the version goes into build-info.js of the bundle only ------------------------------------------------------
const keys = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const privatePem = keys.privateKey.export({ type: 'pkcs8', format: 'pem' });
const publicPem = keys.publicKey.export({ type: 'spki', format: 'pem' });
process.env.VETRO_VERSION = '0.7.203';
const { buildBundle } = require('../release.cjs');
const built = buildBundle(privatePem);
const parsed = updater.verifyBundle(built.raw, publicPem);
assert.equal(parsed.manifest.version, '0.7.203', 'the manifest carries the build number');
assert.equal(updater.parseBuildInfo(parsed.files['service/build-info.js']).version, '0.7.203', 'and build-info.js, which the TV compares');
const files = require('../../app/build.cjs').collectFiles();
const config = files.find(f => decodeURIComponent(f.uri) === 'config.xml').data.toString('utf8');
assert.equal(/<widget\b[^>]*\sversion="([^"]+)"/.exec(config)[1], require('../../app/package.json').version, 'config.xml keeps the release version');
process.env.VETRO_VERSION = '0.7.2x';
assert.throws(() => require('../../app/build.cjs').collectFiles(), /VETRO_VERSION must look like/);
delete process.env.VETRO_VERSION;
assert.equal(updater.parseBuildInfo(require('../../app/build.cjs').collectFiles().find(f => decodeURIComponent(f.uri) === 'service/build-info.js').data).version,
    require('../../app/package.json').version, 'without it the release version, as before');
console.log('PASS fork build number in build-info.js only: the manifest and build-info.js carry it, config.xml keeps the release, a bad value stops the build');
