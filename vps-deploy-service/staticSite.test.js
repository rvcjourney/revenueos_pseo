import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { isStaticSite } from './distSnapshot.js';

test('isStaticSite: only .html files -> static (no npm step); a package.json -> built', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'site-'));
  try {
    await fs.writeFile(path.join(dir, 'index.html'), '<h1>hi</h1>');
    await fs.writeFile(path.join(dir, 'page.html'), '<h1>page</h1>');
    assert.equal(await isStaticSite(dir), true);
    await fs.writeFile(path.join(dir, 'package.json'), '{}');
    assert.equal(await isStaticSite(dir), false);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
