import { createHash, randomUUID } from 'node:crypto';
import { lstat, open, readdir, rename, statfs, unlink } from 'node:fs/promises';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';

import { checkedRoot } from './fs.ts';
import { confirm } from './prompt.ts';

type Asset = { name: string; browser_download_url: string; size: number };

type Release = { tag_name: string; assets: Asset[] };

export type Device = 'r36s-p4v5' | 'g350';

async function get(url: string): Promise<Response> {
  const parsed = new URL(url);
  const isApi =
    parsed.hostname === 'api.github.com' &&
    parsed.pathname === '/repos/Kegg1701/P4ELEC/releases/latest';
  const isAsset =
    parsed.hostname === 'github.com' &&
    parsed.pathname.startsWith('/Kegg1701/P4ELEC/releases/download/');
  if (parsed.protocol !== 'https:' || (!isApi && !isAsset)) {
    throw new Error('Unexpected release asset URL');
  }

  const response = await fetch(url, {
    headers: {
      'User-Agent': 'p4elec-tools/0.1',
      Accept: 'application/vnd.github+json',
    },
    signal: AbortSignal.timeout(30 * 60 * 1000),
  });
  if (!response.ok) {
    throw new Error(`Download failed: HTTP ${response.status}`);
  }

  return response;
}

export function selectAssets(
  release: Release,
  device: Device,
): { archive: Asset; checksum: Asset } {
  if (!Array.isArray(release.assets) || typeof release.tag_name !== 'string') {
    throw new Error('Invalid release response');
  }

  const pattern =
    device === 'g350'
      ? /^PAN4ELEC-RG351MP\.aarch64-\d{8}-G350\.tar$/
      : /^PAN4ELEC-RG351MP\.aarch64-\d{8}\.tar$/;
  const archives = release.assets.filter(
    (asset) => typeof asset.name === 'string' && pattern.test(asset.name),
  );
  if (archives.length !== 1 || !archives[0]) {
    throw new Error(`Could not identify one ${device} update archive.`);
  }

  const archive = archives[0];
  const checksums = release.assets.filter(
    (asset) => asset.name === `${archive.name}.sha256`,
  );
  if (
    checksums.length !== 1 ||
    !checksums[0] ||
    !Number.isSafeInteger(archive.size) ||
    archive.size <= 0
  ) {
    throw new Error(
      'Release archive or checksum metadata is missing or ambiguous.',
    );
  }

  return { archive, checksum: checksums[0] };
}

export function parseChecksum(text: string, name: string): string {
  const match = /^([a-fA-F0-9]{64})\s+\*?(.+)\s*$/.exec(text.trim());
  if (!match?.[1] || match[2] !== name) {
    throw new Error('Checksum does not name the expected archive.');
  }

  return match[1].toLowerCase();
}

export function checkFreeSpace(available: number, archiveSize: number): void {
  if (available < Math.max(archiveSize, 7 * 1024 ** 3)) {
    throw new Error(
      'Not enough free space: P4ELEC recommends at least 7 GB for the update and installation.',
    );
  }
}

async function removeTemporary(file: string): Promise<void> {
  try {
    await unlink(file);
  } catch (error) {
    if (!(
      error instanceof Error &&
      'code' in error &&
      error.code === 'ENOENT'
    )) {
      throw error;
    }
  }
}

export async function update(
  rootInput: string,
  device: Device,
  preview: boolean,
  approve: (message: string) => Promise<boolean> = confirm,
): Promise<void> {
  const root = await checkedRoot(rootInput);
  const directory = path.join(root, 'update');
  const info = await lstat(directory);
  if (!info.isDirectory() || info.isSymbolicLink()) {
    throw new Error(`Invalid update directory: ${directory}`);
  }

  const release = (await (
    await get('https://api.github.com/repos/Kegg1701/P4ELEC/releases/latest')
  ).json()) as Release;
  const { archive, checksum } = selectAssets(release, device);
  const expected = parseChecksum(
    await (await get(checksum.browser_download_url)).text(),
    archive.name,
  );
  console.log(
    `Release: ${release.tag_name}\nDevice: ${device}\nArchive: ${archive.name}\nSize: ${archive.size} bytes\nSHA-256: ${expected}`,
  );
  console.log(`Destination: ${directory}`);
  console.log(
    'The installed version and device cannot be verified automatically. Confirm both before continuing.',
  );
  if (preview) {
    return;
  }

  const existing = (await readdir(directory)).filter((name) =>
    /\.tar$/i.test(name),
  );
  if (existing.length) {
    throw new Error(
      `Update directory already contains an archive: ${existing.join(', ')}`,
    );
  }

  const space = await statfs(directory);
  checkFreeSpace(space.bavail * space.bsize, archive.size);
  if (!(await approve(`Stage this P4ELEC update for ${device}?`))) {
    return;
  }

  const temporary = path.join(directory, `.p4elec-${randomUUID()}.download`);
  const destination = path.join(directory, archive.name);
  let created = false;
  try {
    const response = await get(archive.browser_download_url);
    if (!response.body) {
      throw new Error('Update download has no body.');
    }

    const hash = createHash('sha256');
    let bytes = 0;
    const monitor = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        bytes += chunk.length;
        hash.update(chunk);
        callback(null, chunk);
      },
    });
    const body = response.body;
    async function* chunks(): AsyncGenerator<Uint8Array> {
      const reader = body.getReader();
      try {
        while (true) {
          const part = await reader.read();
          if (part.done) {
            break;
          }

          yield part.value;
        }
      } finally {
        reader.releaseLock();
      }
    }

    const handle = await open(temporary, 'wx');
    created = true;
    await pipeline(
      Readable.from(chunks()),
      monitor,
      handle.createWriteStream(),
    );
    if (bytes !== archive.size || hash.digest('hex') !== expected) {
      throw new Error('Update archive size or checksum mismatch.');
    }

    const completed = await open(temporary, 'r');
    try {
      await completed.sync();
    } finally {
      await completed.close();
    }

    try {
      await lstat(destination);
      throw new Error(`Update already exists: ${destination}`);
    } catch (error) {
      if (!(
        error instanceof Error &&
        'code' in error &&
        error.code === 'ENOENT'
      )) {
        throw error;
      }
    }

    await rename(temporary, destination);
    created = false;
    console.log(
      'Update staged. Eject the card, insert it into the device, and boot to apply it.',
    );
  } finally {
    if (created) {
      await removeTemporary(temporary);
    }
  }
}
