import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { convert } from './chd.ts';

const hasChdman = !spawnSync('chdman', ['help']).error;

const chdIt = hasChdman ? it : xit;

chdIt(
  'converts and verifies a synthetic disc without deleting its source',
  async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'p4elec-chd-'));
    try {
      await writeFile(path.join(root, 'Example.bin'), Buffer.alloc(2352 * 100));
      await writeFile(
        path.join(root, 'Example.cue'),
        'FILE "Example.bin" BINARY\n  TRACK 01 MODE1/2352\n    INDEX 01 00:00:00\n',
      );
      await convert(root, false, false, async () => true);
      assert.ok((await stat(path.join(root, 'Example.chd'))).size > 0);
      assert.equal(
        (await readFile(path.join(root, 'Example.bin'))).length,
        235200,
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
);

it('preview rejects cue tracks outside their folder', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'p4elec-chd-'));
  try {
    await writeFile(
      path.join(root, 'Example.cue'),
      'FILE "../outside.bin" BINARY\n',
    );
    await assert.rejects(convert(root, true, false), /Unsupported FILE entry/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('delete preview refuses a track referenced by a hidden cue', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'p4elec-chd-'));
  try {
    await mkdir(path.join(root, '.hidden'));
    await writeFile(path.join(root, 'Example.bin'), 'fixture');
    await writeFile(
      path.join(root, 'Example.cue'),
      'FILE "Example.bin" BINARY\n',
    );
    await writeFile(
      path.join(root, '.hidden', 'Other.cue'),
      'FILE "../Example.bin" BINARY\n',
    );
    await assert.rejects(
      convert(root, true, true, async () => true, 'psx'),
      /Another disc or playlist references/,
    );
    assert.equal(
      await readFile(path.join(root, 'Example.bin'), 'utf8'),
      'fixture',
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('delete preview checks trash for references to original tracks', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'p4elec-chd-'));
  try {
    await mkdir(path.join(root, '.Trashes'));
    await writeFile(path.join(root, 'Example.bin'), 'fixture');
    await writeFile(
      path.join(root, 'Example.cue'),
      'FILE "Example.bin" BINARY\n',
    );
    await writeFile(
      path.join(root, '.Trashes', 'Other.cue'),
      'FILE "../Example.bin" BINARY\n',
    );
    await assert.rejects(
      convert(root, true, true, async () => true, 'psx'),
      /Another disc or playlist references/,
    );
    assert.equal(
      await readFile(path.join(root, 'Example.bin'), 'utf8'),
      'fixture',
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('multi-disc conversion requires a system with playlist support', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'p4elec-chd-'));
  try {
    for (const number of [1, 2]) {
      const name = `Example (Disc ${number})`;
      await writeFile(path.join(root, `${name}.bin`), 'fixture');
      await writeFile(
        path.join(root, `${name}.cue`),
        `FILE "${name}.bin" BINARY\n`,
      );
    }

    await assert.rejects(convert(root, true, false), /playlist support/);
    await convert(root, true, false, async () => true, 'psx');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

chdIt(
  'creates a multi-disc playlist before removing verified source files',
  async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'p4elec-chd-'));
    try {
      for (const number of [1, 2]) {
        const name = `Example (Disc ${number})`;
        await writeFile(
          path.join(root, `${name}.bin`),
          Buffer.alloc(2352 * 100),
        );
        await writeFile(
          path.join(root, `${name}.cue`),
          `FILE "${name}.bin" BINARY\n  TRACK 01 MODE1/2352\n    INDEX 01 00:00:00\n`,
        );
      }

      await convert(root, false, true, async () => true, 'psx');
      assert.equal(
        await readFile(path.join(root, 'Example.m3u'), 'utf8'),
        '.Example/Example (Disc 1).chd\n.Example/Example (Disc 2).chd\n',
      );
      await assert.rejects(stat(path.join(root, 'Example (Disc 1).bin')), {
        code: 'ENOENT',
      });
      assert.ok(
        (await stat(path.join(root, '.Example', 'Example (Disc 2).chd'))).size >
          0,
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
);
