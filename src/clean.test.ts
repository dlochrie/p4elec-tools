import assert from 'node:assert/strict';
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { clean } from './clean.ts';

it('clean preview finds metadata without removing files or following links', async () => {
  const base = await mkdtemp(path.join(tmpdir(), 'p4elec-test-'));
  try {
    const root = path.join(base, 'volume');
    const outside = path.join(base, 'outside');
    await mkdir(root);
    await mkdir(outside);
    await writeFile(path.join(root, '.DS_Store'), 'metadata');
    await writeFile(path.join(root, '._example'), 'metadata');
    await writeFile(path.join(outside, '.DS_Store'), 'outside');
    await symlink(outside, path.join(root, 'link'));
    await clean(root, true);
    assert.equal(
      await readFile(path.join(root, '.DS_Store'), 'utf8'),
      'metadata',
    );
    assert.equal(
      await readFile(path.join(outside, '.DS_Store'), 'utf8'),
      'outside',
    );
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});

it('confirmed cleanup deletes only matching metadata within the volume', async () => {
  const base = await mkdtemp(path.join(tmpdir(), 'p4elec-test-'));
  try {
    const root = path.join(base, 'volume');
    const outside = path.join(base, 'outside');
    await mkdir(root);
    await mkdir(outside);
    await writeFile(path.join(root, '.DS_Store'), 'metadata');
    await writeFile(path.join(root, '._example'), 'metadata');
    await writeFile(path.join(root, 'keep'), 'fixture');
    await writeFile(path.join(outside, '.DS_Store'), 'outside');
    await symlink(outside, path.join(root, 'link'));
    await clean(root, false, async () => true);
    await assert.rejects(stat(path.join(root, '.DS_Store')), {
      code: 'ENOENT',
    });
    await assert.rejects(stat(path.join(root, '._example')), {
      code: 'ENOENT',
    });
    assert.equal(await readFile(path.join(root, 'keep'), 'utf8'), 'fixture');
    assert.equal(
      await readFile(path.join(outside, '.DS_Store'), 'utf8'),
      'outside',
    );
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});
