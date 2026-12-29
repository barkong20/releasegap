import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';

const repo = new URL('../', import.meta.url);
const scratch = await mkdtemp(join(tmpdir(), 'releasegap-package-'));
const npmCache = join(scratch, 'npm-cache');
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const opts = { encoding: 'utf8', env: { ...process.env, npm_config_cache: npmCache } };
const command = (bin, args, cwd) => {
  const result = spawnSync(bin, args, { ...opts, cwd });
  if (result.status !== 0) throw new Error(`command failed: ${bin} ${args.join(' ')}: ${result.stderr}\n${result.stdout}`);
  return result.stdout;
};

try {
  const packed = JSON.parse(command(npm, ['pack', '--json', '--offline', '--ignore-scripts', '--pack-destination', scratch], repo));
  assert.equal(packed.length, 1);
  assert.ok(packed[0].files.some(f => f.path === 'dist/index.js'));
  assert.ok(packed[0].files.some(f => f.path === 'dist/index.d.ts'));
  assert.ok(packed[0].files.some(f => f.path === 'src/index.ts'));
  assert.ok(!packed[0].files.some(f => f.path.startsWith('node_modules/') || f.path.startsWith('test-results/')));
  await writeFile(join(scratch, 'package.json'), JSON.stringify({ private: true, type: 'module' }));
  command(npm, ['install', '--offline', '--ignore-scripts', '--no-audit', '--no-fund', join(scratch, packed[0].filename)], scratch);
  await writeFile(join(scratch, 'smoke.mjs'), `
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { releaseGap } from 'releasegap';
const serve = async text => {
  const server = createServer((_req, res) => res.end(text));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return { origin: 'http://127.0.0.1:' + server.address().port, close: () => new Promise(resolve => server.close(resolve)) };
};
const a = await serve('build A'), b = await serve('build B');
let run;
try {
  run = await releaseGap.start({ from:a.origin, to:b.origin });
  assert.equal(await (await fetch(run.origin)).text(), 'build A');
  run.switchTo('to');
  assert.equal(await (await fetch(run.origin)).text(), 'build B');
  run.assertHealthy();
} finally {
  await run?.close(); await a.close(); await b.close();
}
console.log('Packed tarball imported and switched two real HTTP fixtures successfully.');
`);
  const result = command(process.execPath, ['smoke.mjs'], scratch);
  process.stdout.write(result);
  console.log('Pack size:', packed[0].size, 'bytes; pack files:', packed[0].files.length);
} finally {
  await rm(scratch, { recursive: true, force: true });
}
