import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import {
  checkFreeSpace,
  parseChecksum,
  selectAssets,
  update,
} from './update.ts';

const name = 'PAN4ELEC-RG351MP.aarch64-20250101.tar';

const url = `https://github.com/Kegg1701/P4ELEC/releases/download/20250101/${name}`;

const content = 'synthetic update';

const hash = createHash('sha256').update(content).digest('hex');

const release = {
  tag_name: '20250101',
  assets: [
    { name, browser_download_url: url, size: Buffer.byteLength(content) },
    {
      name: `${name}.sha256`,
      browser_download_url: `${url}.sha256`,
      size: 100,
    },
  ],
};

it('requires a matching device archive and checksum filename', () => {
  assert.throws(() => selectAssets(release, 'g350'), /Could not identify/);
  assert.throws(
    () => parseChecksum(`${hash}  other.tar`, name),
    /expected archive/,
  );
});

it('accepts a future release date in the archive and checksum names', () => {
  const futureName = name.replace('20250101', '20310101');
  const futureUrl = url.replaceAll('20250101', '20310101');
  const futureRelease = {
    tag_name: '20310101',
    assets: [
      { name: futureName, browser_download_url: futureUrl, size: 1 },
      {
        name: `${futureName}.sha256`,
        browser_download_url: `${futureUrl}.sha256`,
        size: 1,
      },
    ],
  };
  assert.equal(
    selectAssets(futureRelease, 'r36s-p4v5').archive.name,
    futureName,
  );
});

it('requires space for installation as well as the downloaded archive', () => {
  assert.throws(
    () => checkFreeSpace(6 * 1024 ** 3, 1024),
    /Not enough free space/,
  );
  assert.doesNotThrow(() => checkFreeSpace(7 * 1024 ** 3, 1024));
  assert.throws(
    () => checkFreeSpace(8 * 1024 ** 3, 9 * 1024 ** 3),
    /Not enough free space/,
  );
});

it('stages an update only after verifying its checksum', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'p4elec-update-'));
  try {
    await mkdir(path.join(root, 'update'));
    spyOn(globalThis, 'fetch').and.callFake(async (input) => {
      const requested = String(input);
      if (requested.startsWith('https://api.github.com/')) {
        return new Response(JSON.stringify(release));
      }

      if (requested.endsWith('.sha256')) {
        return new Response(`${hash}  ${name}\n`);
      }

      return new Response(content);
    });
    await update(root, 'r36s-p4v5', false, async () => true);
    assert.equal(
      await readFile(path.join(root, 'update', name), 'utf8'),
      content,
    );
    assert.deepEqual(await readdir(path.join(root, 'update')), [name]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('does not stage an archive when its checksum fails', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'p4elec-update-'));
  try {
    await mkdir(path.join(root, 'update'));
    spyOn(globalThis, 'fetch').and.callFake(async (input) => {
      const requested = String(input);
      if (requested.startsWith('https://api.github.com/')) {
        return new Response(JSON.stringify(release));
      }

      if (requested.endsWith('.sha256')) {
        return new Response(`${'0'.repeat(64)}  ${name}\n`);
      }

      return new Response(content);
    });
    await assert.rejects(
      update(root, 'r36s-p4v5', false, async () => true),
      /checksum mismatch/,
    );
    assert.deepEqual(await readdir(path.join(root, 'update')), []);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
