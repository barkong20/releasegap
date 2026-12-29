// A tiny self-contained fixture. Produces two separate immutable asset trees on
// disk, not an application which swaps a version variable in memory.
import { mkdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

export async function buildFixture(root, version) {
  if (!['A', 'B'].includes(version)) throw new Error('Expected release A or B');
  const assets = join(root, 'assets');
  await mkdir(assets, { recursive: true });
  const moduleText = `export const message = "Settings for build ${version}";\n`;
  const lazyName = 'settings-' + createHash('sha256').update(moduleText).digest('hex').slice(0, 12) + '.js';
  const indexText = `
const button = document.querySelector('#settings');
button.addEventListener('click', async () => {
  try {
    const { message } = await import('./${lazyName}');
    document.querySelector('#result').textContent = message;
  } catch {
    document.querySelector('#result').textContent = 'Could not load settings';
  }
});
`;
  const mainName = 'main-' + createHash('sha256').update(indexText).digest('hex').slice(0, 12) + '.js';
  await writeFile(join(assets, lazyName), moduleText);
  await writeFile(join(assets, mainName), indexText);
  await writeFile(join(root, 'index.html'), `<!doctype html>
<html lang="en"><meta charset="utf-8"><title>Release fixture</title>
<h1>Build ${version}</h1>
<label>Draft <input id="draft" type="text"></label>
<button id="settings">Load settings</button>
<p role="status" id="result">Not loaded</p>
<script type="module" src="/assets/${mainName}"></script>
</html>`);
  return { root, mainName, lazyName, version };
}
