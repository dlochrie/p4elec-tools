import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

it('invalid options fail without running the requested command', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'p4elec-cli-'));
  try {
    await writeFile(path.join(root, '.DS_Store'), 'fixture');
    const result = spawnSync(
      process.execPath,
      ['dist/cli.js', 'clean', '--path', root, '--invalid'],
      { encoding: 'utf8' },
    );
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Unknown argument/);
    assert.doesNotMatch(result.stdout, /Found/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
