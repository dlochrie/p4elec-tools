import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { walk } from './fs.ts';

it('skips and reports macOS system directories at the scan root', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'p4elec-walk-'));
  try {
    for (const name of [
      '.Spotlight-V100',
      '.Trashes',
      '.fseventsd',
      '.hidden',
    ]) {
      await mkdir(path.join(root, name));
      await writeFile(path.join(root, name, 'example'), 'fixture');
    }

    await mkdir(path.join(root, 'nested'));
    await mkdir(path.join(root, 'nested', '.Spotlight-V100'));
    await writeFile(
      path.join(root, 'nested', '.Spotlight-V100', 'example'),
      'fixture',
    );
    const warning = spyOn(console, 'warn');
    const files: string[] = [];
    for await (const file of walk(root)) {
      files.push(path.relative(root, file));
    }

    assert.deepEqual(files.sort(), [
      '.hidden/example',
      'nested/.Spotlight-V100/example',
    ]);
    assert.equal(warning.calls.count(), 3);
    assert.ok(
      warning.calls
        .allArgs()
        .some(([message]) => String(message).includes('.Spotlight-V100')),
    );
    assert.ok(
      warning.calls
        .allArgs()
        .some(([message]) => String(message).includes('.fseventsd')),
    );
    assert.ok(
      warning.calls
        .allArgs()
        .some(([message]) => String(message).includes('.Trashes')),
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
