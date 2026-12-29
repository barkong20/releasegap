import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request } from 'node:http';
import { connect } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { releaseGap } from '../dist/index.js';

async function fixture(t, handler) {
  const server = createServer(handler);
  const sockets = new Set();
  server.on('connection', socket => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const stop = async () => {
    if (!server.listening) return;
    const done = new Promise((resolve, reject) => server.close(e => e ? reject(e) : resolve()));
    for (const socket of sockets) socket.destroy();
    await done;
  };
  t.after(stop);
  return { origin: 'http://127.0.0.1:' + server.address().port, stop };
}

async function pair(t, handlers = {}) {
  const a = await fixture(t, handlers.from ?? ((_q, res) => res.end('from')));
  const b = await fixture(t, handlers.to ?? ((_q, res) => res.end('to')));
  const run = await releaseGap.start({ from: a.origin, to: b.origin, ...handlers.options });
  t.after(() => run.close());
  return { a, b, run };
}

async function body(res) { return await res.text(); }

function rawHttp(origin, wire) {
  return new Promise((resolve, reject) => {
    const socket = connect(Number(new URL(origin).port), '127.0.0.1', () => {
      socket.write(wire);
    });
    let data = '';
    socket.setEncoding('utf8');
    socket.on('data', chunk => { data += chunk; });
    socket.on('end', () => resolve(data));
    socket.on('error', reject);
    socket.setTimeout(3000, () => socket.destroy(new Error('local raw request timed out')));
  });
}

test('requires exact loopback origins and distinct targets', async () => {
  const good = 'http://127.0.0.1:12345';
  for (const bad of [
    'https://127.0.0.1:12345', 'http://localhost:12345', 'http://0.0.0.0:12345',
    'http://127.1:12345', 'http://127.0.0.1.evil.test:12345', 'http://127.0.0.1',
    'http://127.0.0.1:80', 'http://127.0.0.1:0', 'http://127.0.0.1:65536',
    'http://user:pass@127.0.0.1:12345', 'http://127.0.0.1:12345/path',
    'http://127.0.0.1:12345?x=1', 'http://127.0.0.1:12345#x',
    'http://[::ffff:127.0.0.1]:12345', 'http://127.0.0.1:12345\\evil',
    'ftp://127.0.0.1:12345', ' http://127.0.0.1:12345 ', 'http://[::]:12345',
  ]) await assert.rejects(releaseGap.start({ from: bad, to: good }), /Target must/);
  await assert.rejects(releaseGap.start({ from: good, to: good }), /distinct/);
  await assert.rejects(releaseGap.start({ from: good, to: 'http://127.0.0.1:12346', timeoutMs: -1 }), /timeoutMs/);
  await assert.rejects(releaseGap.start({ from: good, to: 'http://127.0.0.1:12346', assets: { retain: ['assets'] } }), /RegExp/);
});

test('same origin routes from -> to -> from and exposes detached evidence', async t => {
  const { run } = await pair(t);
  assert.match(run.origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.equal(run.phase, 'from');
  assert.equal(run.evidence().outcome, 'unknown');
  assert.throws(() => run.assertHealthy(), /not proven/);
  assert.equal(await body(await fetch(run.origin + '/a')), 'from');
  run.switchTo('to');
  assert.equal(run.phase, 'to');
  assert.equal(await body(await fetch(run.origin + '/a')), 'to');
  run.assertHealthy();
  run.switchTo('from');
  assert.equal(await body(await fetch(run.origin + '/a')), 'from');
  const report = run.evidence();
  assert.equal(report.outcome, 'observed');
  assert.equal(report.completedResponsesByPhase.from, 2);
  assert.equal(report.completedResponsesByPhase.to, 1);
  assert.deepEqual(report.requests.map(r => r.phase), ['from', 'to', 'from']);
  assert.equal(report.requests[0].pathHash, report.requests[1].pathHash);
  assert.deepEqual(report.events.filter(e => e.kind === 'switch').map(e => [e.from, e.to]), [['from','to'], ['to','from']]);
  report.requests.length = 0;
  assert.equal(run.evidence().requests.length, 3);
  assert.throws(() => run.switchTo('other'), /Version must/);
});

test('preserves POST streaming, browser-visible origin, headers and multiple cookies without raw evidence', async t => {
  const seen = [];
  const echo = version => async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const info = { version, method: req.method, url: req.url, headers: req.headers, payload: Buffer.concat(chunks).toString() };
    seen.push(info);
    res.setHeader('Set-Cookie', ['sid=fixtureCookieSecret; Path=/; HttpOnly','build=' + version + '; Path=/']);
    res.setHeader('Connection', 'x-hop');
    res.setHeader('X-Hop', 'hopResponseSecret');
    res.setHeader('X-App-Version', version);
    res.end(JSON.stringify(info));
  };
  const { run } = await pair(t, { from: echo('a'), to: echo('b') });
  const url = run.origin + '/private/pathSecret?token=querySecret';
  const options = {
    method: 'POST',
    body: 'bodySecret',
    headers: {
      origin: run.origin, cookie: 'sid=cookieSecret', authorization: 'Bearer authSecret',
      'x-forwarded-host': 'spoof.example.test', 'x-forwarded-for': 'spoofedAddress',
      'x-forwarded-proto': 'https', forwarded: 'for=spoof', 'x-real-ip': 'spoofedIP',
      'x-client-tag': 'privateHeader',
    },
  };
  const a = await fetch(url, options);
  assert.equal(a.headers.get('x-app-version'), 'a');
  assert.deepEqual(a.headers.getSetCookie(), ['sid=fixtureCookieSecret; Path=/; HttpOnly','build=a; Path=/']);
  assert.equal(a.headers.get('x-hop'), null);
  await a.json();
  run.switchTo('to');
  const b = await fetch(url, options);
  assert.equal(b.headers.get('x-app-version'), 'b');
  await b.json();
  for (const entry of seen) {
    assert.equal(entry.method, 'POST');
    assert.equal(entry.payload, 'bodySecret');
    assert.equal(entry.url, '/private/pathSecret?token=querySecret');
    assert.equal(entry.headers.cookie, 'sid=cookieSecret');
    assert.equal(entry.headers.authorization, 'Bearer authSecret');
    assert.equal(entry.headers.origin, run.origin);
    assert.equal(entry.headers.host, new URL(run.origin).host);
    assert.equal(entry.headers['x-forwarded-host'], new URL(run.origin).host);
    assert.equal(entry.headers['x-forwarded-port'], new URL(run.origin).port);
    assert.equal(entry.headers['x-forwarded-proto'], 'http');
    assert.equal(entry.headers['x-forwarded-for'], undefined);
    assert.equal(entry.headers.forwarded, undefined);
    assert.equal(entry.headers['x-real-ip'], undefined);
  }
  const json = JSON.stringify(run.evidence());
  for (const secret of ['pathSecret','querySecret','cookieSecret','bodySecret','authSecret','hopResponseSecret','fixtureCookieSecret','privateHeader','spoof.example.test']) {
    assert.ok(!json.includes(secret), 'evidence leaked ' + secret);
  }
  assert.equal(run.evidence().requests[0].pathHash, run.evidence().requests[1].pathHash);
  run.assertHealthy();
});

test('rewrites a known upstream redirect onto the rehearsal origin and preserves relative redirects', async t => {
  let ownOrigin;
  const aHandler = (req, res) => {
    if (req.url === '/absolute') { res.writeHead(302, { location: ownOrigin + '/dest?x=1#ok' }); res.end(); }
    else if (req.url === '/dir/relative') { res.writeHead(307, { location: '../dest' }); res.end(); }
    else res.end('destination');
  };
  const { a, run } = await pair(t, { from: aHandler });
  ownOrigin = a.origin;
  const absolute = await fetch(run.origin + '/absolute', { redirect: 'manual' });
  assert.equal(absolute.status, 302);
  assert.equal(absolute.headers.get('location'), run.origin + '/dest?x=1#ok');
  await absolute.text();
  const relative = await fetch(run.origin + '/dir/relative', { redirect: 'manual' });
  assert.equal(relative.status, 307);
  assert.equal(relative.headers.get('location'), '../dest');
  await relative.text();
  assert.equal(await body(await fetch(run.origin + '/absolute')), 'destination');
  run.switchTo('to');
  await body(await fetch(run.origin));
  run.assertHealthy();
});

test('blocks external/authority redirects (no browser redirect target returned)', async t => {
  const { run } = await pair(t, {
    from(req,res) { res.writeHead(302, { location: req.url === '/a' ? 'https://external.example.test' : '//external.example.test/x' }); res.end(); },
  });
  for (const path of ['/a','/b']) {
    const res = await fetch(run.origin + path, { redirect: 'manual' });
    assert.equal(res.status, 502);
    assert.equal(res.headers.get('location'), null);
    assert.equal(res.headers.get('x-releasegap-error'), 'EXTERNAL_REDIRECT');
    await res.text();
  }
  assert.equal(run.evidence().errorCount, 2);
  assert.throws(() => run.assertHealthy(), /harness errors/);
});

test('rejects wrong Host, absolute URI, authority URI, and encoded control characters before upstream', async t => {
  let hits = 0;
  const { run } = await pair(t, { from(_req,res) { hits++; res.end('unexpected'); } });
  const host = new URL(run.origin).host;
  const cases = [
    ['GET / HTTP/1.1\r\nHost: wrong.example.test\r\nConnection: close\r\n\r\n', 'INVALID_HOST'],
    ['GET http://example.test/path HTTP/1.1\r\nHost: ' + host + '\r\nConnection: close\r\n\r\n','INVALID_REQUEST_TARGET'],
    ['GET //example.test/path HTTP/1.1\r\nHost: ' + host + '\r\nConnection: close\r\n\r\n','INVALID_REQUEST_TARGET'],
    ['GET /q?test=%0D%0AInjected:yes HTTP/1.1\r\nHost: ' + host + '\r\nConnection: close\r\n\r\n','INVALID_REQUEST_TARGET'],
  ];
  for (const [wire, code] of cases) {
    const output = await rawHttp(run.origin, wire);
    assert.match(output, /HTTP\/1\.1 400/);
    assert.ok(output.includes(code));
  }
  assert.equal(hits, 0);
  assert.equal(run.evidence().errorCount, cases.length);
});

test('strips connection-nominated headers and forwarding spoof data from a local request', async t => {
  const seen = [];
  const { run } = await pair(t, { from(req,res) { seen.push(req.headers); res.end('ok'); } });
  const host = new URL(run.origin).host;
  const out = await rawHttp(run.origin, 'GET / HTTP/1.1\r\nHost: ' + host +
    '\r\nConnection: close, x-secret-hop\r\nX-Secret-Hop: remove-me\r\nX-Forwarded-Host: rogue.test\r\n\r\n');
  assert.match(out, /HTTP\/1\.1 200/);
  assert.equal(seen[0]['x-secret-hop'], undefined);
  assert.equal(seen[0]['x-forwarded-host'], host);
});

test('rejects non-http upgrade/tunnel without dialing anything', async t => {
  const { run } = await pair(t);
  const host = new URL(run.origin).host;
  const ws = await rawHttp(run.origin, 'GET /ws HTTP/1.1\r\nHost: ' + host + '\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n');
  assert.match(ws, /501 Not Implemented/);
  const tunnel = await rawHttp(run.origin, 'CONNECT external.test:443 HTTP/1.1\r\nHost: ' + host + '\r\nConnection: close\r\n\r\n');
  assert.match(tunnel, /405 Method Not Allowed/);
  assert.equal(run.evidence().errorCount, 2);
  assert.ok(run.evidence().errors.every(e => e.code === 'UNSUPPORTED_UPGRADE'));
});

test('active application 404/500 responses are app evidence, not harness errors', async t => {
  const { run } = await pair(t, {
    from(_q,r) { r.writeHead(404); r.end('old missing'); },
    to(_q,r) { r.writeHead(500); r.end('new failed'); },
  });
  let res = await fetch(run.origin + '/missing');
  assert.equal(res.status, 404); await res.text();
  run.switchTo('to');
  res = await fetch(run.origin + '/broken');
  assert.equal(res.status, 500); await res.text();
  run.assertHealthy();
  assert.equal(run.evidence().errorCount, 0);
  assert.deepEqual(run.evidence().requests.map(r => r.status), [404,500]);
});

test('old assets drop by default, explicit retention only replays safe allowed misses', async t => {
  const hits = [];
  function handler(version) {
    return (req,res) => {
      hits.push([version, req.method, req.url]);
      const known = req.url?.startsWith('/assets/lazy-old-123.js');
      const latest = req.url?.startsWith('/assets/new-456.js');
      if ((known && version === 'a') || (latest && version === 'b')) {
        res.writeHead(200, {'content-type':'application/javascript'}); res.end(version);
      } else { res.writeHead(404); res.end('not found ' + version); }
    };
  }
  const a = await fixture(t, handler('a')), b = await fixture(t, handler('b'));
  const drop = await releaseGap.start({ from: a.origin, to: b.origin });
  t.after(() => drop.close());
  await body(await fetch(drop.origin + '/'));
  drop.switchTo('to');
  let result = await fetch(drop.origin + '/assets/lazy-old-123.js');
  assert.equal(result.status, 404); await result.text();
  await drop.close();

  const keep = await releaseGap.start({ from: a.origin, to: b.origin, assets: { retain: [/^\/assets\/.+\.js$/g] } });
  t.after(() => keep.close());
  await body(await fetch(keep.origin + '/'));
  keep.switchTo('to');
  result = await fetch(keep.origin + '/assets/lazy-old-123.js?v=private');
  assert.equal(result.status, 200);
  assert.equal(await result.text(), 'a');
  result = await fetch(keep.origin + '/assets/new-456.js');
  assert.equal(await result.text(), 'b');
  result = await fetch(keep.origin + '/assets/lazy-old-123.js', { method: 'HEAD' });
  assert.equal(result.status, 200); await result.text();
  result = await fetch(keep.origin + '/assets/lazy-old-123.js', { method: 'POST', body: 'mutation' });
  assert.equal(result.status, 404); await result.text();
  await body(await fetch(keep.origin + '/api/missing'));
  await body(await fetch(keep.origin + '/assets/unknown.js'));
  keep.assertHealthy();
  const records = keep.evidence().requests;
  assert.deepEqual(records[1].attempts.map(e => [e.version,e.role,e.status]), [['to','active',404],['from','retained',200]]);
  assert.equal(records[2].attempts.length, 1, 'current asset takes precedence');
  assert.equal(records[3].attempts.length, 2, 'HEAD fallback');
  assert.equal(records[4].attempts.length, 1, 'POST never replayed');
  assert.equal(records[5].attempts.length, 1, 'non-asset path never replayed');
  assert.equal(records[6].attempts.length, 2, 'miss on both reported');
  assert.equal(records[6].status, 404);
  assert.ok(!hits.some(([v,m]) => v === 'a' && m === 'POST'));
});

test('in-flight requests remain pinned to their original release even during a switch', async t => {
  let release;
  let arrived;
  const started = new Promise(resolve => arrived = resolve);
  const barrier = new Promise(resolve => release = resolve);
  const { run } = await pair(t, {
    async from(_req,res) { arrived(); await barrier; res.end('still A'); },
    to(_req,res) { res.end('now B'); },
  });
  const old = fetch(run.origin + '/slow').then(body);
  await started;
  run.switchTo('to');
  assert.equal(await body(await fetch(run.origin + '/fast')), 'now B');
  assert.equal(run.evidence().pending, 1);
  assert.throws(() => run.assertHealthy(), /pending/);
  release();
  assert.equal(await old, 'still A');
  run.assertHealthy();
});

test('unreachable upstream is distinct from app response and timeout is bounded', async t => {
  const { b, run } = await pair(t);
  await body(await fetch(run.origin));
  await b.stop();
  run.switchTo('to');
  const res = await fetch(run.origin);
  assert.equal(res.status, 502);
  assert.equal(res.headers.get('x-releasegap-error'), 'UPSTREAM_UNAVAILABLE');
  await res.text();
  assert.ok(run.evidence().errors.some(e => e.code === 'UPSTREAM_UNAVAILABLE'));
  assert.throws(() => run.assertHealthy(), /not proven/);

  const slow = await pair(t, {
    from(_q,_r) { /* no response */ },
    options: { timeoutMs: 120 },
  });
  const timed = await fetch(slow.run.origin);
  assert.equal(timed.status, 504);
  assert.equal(timed.headers.get('x-releasegap-error'), 'UPSTREAM_TIMEOUT');
  await timed.text();
  assert.equal(slow.run.evidence().pending, 0);
});

test('truncation, no to-phase request and closed run cannot silently claim success', async t => {
  const { run } = await pair(t, { options: { maxRecords: 1 } });
  await body(await fetch(run.origin));
  run.switchTo('to');
  assert.ok(run.evidence().unknownReasons.includes('no completed response in to phase'));
  await body(await fetch(run.origin));
  assert.equal(run.evidence().truncated, true);
  assert.throws(() => run.assertHealthy(), /truncated/);
  await Promise.all([run.close(), run.close()]);
  assert.throws(() => run.switchTo('from'), /closed/);
  await assert.rejects(fetch(run.origin));
});

test('upstream stream failure is an unknown transport outcome', async t => {
  const { run } = await pair(t, {
    from(_q,r) {
      r.writeHead(200, {'content-length': '1000'}); r.write('partial');
      setTimeout(() => r.socket?.destroy(), 10);
    }
  });
  await assert.rejects(async () => await (await fetch(run.origin)).text());
  await delay(40);
  assert.ok(run.evidence().errors.some(e => e.code === 'UPSTREAM_STREAM_FAILED'));
  assert.equal(run.evidence().outcome, 'unknown');
});

test('client-cancelled retrieval stays unknown until explicitly paired with its exact successful retry', async t => {
  let hit = 0;
  let arrived;
  const beforeAbort = new Promise(resolve => arrived = resolve);
  const { run } = await pair(t, {
    to(req,res) {
      if (req.url === '/retry?case=one' && ++hit === 1) { arrived(); return; }
      res.end('ok');
    },
  });
  await body(await fetch(run.origin));
  run.switchTo('to');
  const outbound = request(run.origin + '/retry?case=one');
  outbound.on('error', () => {});
  outbound.end();
  await beforeAbort;
  outbound.destroy();
  for (let i=0; i<100 && run.evidence().pending; i++) await delay(5);
  const canceled = run.evidence().requests.find(r => r.error === 'CLIENT_ABORTED');
  assert.ok(canceled, 'client canceled request must stay in the report');
  assert.equal(run.evidence().unacknowledgedErrorCount, 1);
  await body(await fetch(run.origin + '/retry?case=two'));
  const wrong = run.evidence().requests.at(-1);
  assert.throws(() => run.acknowledgeClientAbort(canceled.id, wrong.id), /same bodyless/);
  await body(await fetch(run.origin + '/retry?case=one'));
  const replacement = run.evidence().requests.at(-1);
  assert.throws(() => run.assertHealthy(), /harness errors/);
  run.acknowledgeClientAbort(canceled.id, replacement.id);
  run.acknowledgeClientAbort(canceled.id, replacement.id); // idempotent
  const report = run.evidence();
  assert.equal(report.errorCount, 1, 'acknowledged error remains visible');
  assert.equal(report.unacknowledgedErrorCount, 0);
  assert.equal(report.acknowledgedClientAborts, 1);
  assert.equal(report.errors.find(e => e.id === canceled.id).acknowledgedBy, replacement.id);
  assert.equal(report.requests.find(r => r.id === canceled.id).error, 'CLIENT_ABORTED');
  run.assertHealthy();
});

test('replacement navigation can begin before the canceled socket finishes; explicit acknowledgment stays constrained', async t => {
  let resolveFirst, resolveSecond, releaseSecond;
  let count = 0;
  const firstArrived = new Promise(resolve => resolveFirst = resolve);
  const secondArrived = new Promise(resolve => resolveSecond = resolve);
  const secondBarrier = new Promise(resolve => releaseSecond = resolve);
  const { run } = await pair(t, {
    async to(req,res) {
      if (req.url !== '/navigation') { res.end('other'); return; }
      if (++count === 1) { resolveFirst(); return; }
      resolveSecond();
      await secondBarrier; res.end('ok');
    },
  });
  await body(await fetch(run.origin));
  run.switchTo('to');
  const initial = request(run.origin + '/navigation');
  initial.on('error', () => {});
  initial.end();
  await firstArrived;
  const replacement = fetch(run.origin + '/navigation').then(body);
  await secondArrived;
  initial.destroy();
  for (let i=0; i<100 && !run.evidence().requests.some(r => r.error === 'CLIENT_ABORTED'); i++) await delay(5);
  const canceled = run.evidence().requests.find(r => r.error === 'CLIENT_ABORTED');
  assert.ok(canceled);
  releaseSecond();
  assert.equal(await replacement, 'ok');
  const retry = run.evidence().requests.at(-1);
  assert.ok(retry.startedMs <= canceled.finishedMs);
  run.acknowledgeClientAbort(canceled.id, retry.id);
  assert.equal(run.evidence().acknowledgedClientAborts, 1);
  run.assertHealthy();
});
