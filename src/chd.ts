import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import {
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { checkedRoot, walk } from './fs.ts';
import { confirm } from './prompt.ts';

type Disc = { cue: string; bins: string[]; number?: number };

type Group = { name: string; dir: string; discs: Disc[] };

export const CHD_SYSTEMS = [
  '3do',
  'amigacd32',
  'dreamcast',
  'neocd',
  'pcenginecd',
  'pcfx',
  'psx',
  'segacd',
  'megacd',
  'saturn',
  'supergrafx',
  'tg16cd',
] as const;

const playlistSystems = new Set([
  'dreamcast',
  'pcenginecd',
  'psx',
  'segacd',
  'megacd',
  'tg16cd',
]);

const chdSystems = new Set<string>(CHD_SYSTEMS);

async function digest(file: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) {
    hash.update(chunk);
  }

  return hash.digest('hex');
}

async function cueBins(cue: string): Promise<string[]> {
  const text = await readFile(cue, 'utf8');
  const bins: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (!/^\s*FILE\s/i.test(line)) {
      continue;
    }

    const match = /^\s*FILE\s+(?:"([^"]+)"|(\S+))\s+BINARY\s*$/i.exec(line);
    const name = match?.[1] ?? match?.[2];
    if (!name || path.basename(name) !== name || !/\.bin$/i.test(name)) {
      throw new Error(`Unsupported FILE entry in ${cue}: ${line.trim()}`);
    }

    const file = path.join(path.dirname(cue), name);
    const info = await lstat(file);
    if (!info.isFile() || info.isSymbolicLink()) {
      throw new Error(`Invalid cue track: ${file}`);
    }

    bins.push(file);
  }

  if (!bins.length) {
    throw new Error(`No supported binary tracks in ${cue}`);
  }

  return [...new Set(bins)];
}

function runChdman(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn('chdman', args, { stdio: 'inherit' });
    child.once('error', (error) =>
      reject(new Error(`Unable to run chdman: ${error.message}`)),
    );
    child.once('exit', (code, signal) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`chdman failed (${signal ?? code})`));
      }
    });
  });
}

function cueLayout(text: string): string {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  for (const line of lines) {
    if (!/^(FILE|TRACK|INDEX|PREGAP|POSTGAP)\s/i.test(line)) {
      throw new Error(`Cannot verify cue metadata before deletion: ${line}`);
    }
  }

  return lines
    .filter((line) => !/^FILE\s/i.test(line))
    .map((line) => line.toUpperCase().replace(/\s+/g, ' '))
    .join('\n');
}

async function verifyRoundTrip(disc: Disc, output: string): Promise<void> {
  if (disc.bins.length !== 1 || !disc.bins[0]) {
    throw new Error(
      `Cannot safely delete multiple-bin sources yet: ${disc.cue}`,
    );
  }

  const expectedLayout = cueLayout(await readFile(disc.cue, 'utf8'));
  const temp = await mkdtemp(path.join(tmpdir(), 'p4elec-verify-'));
  try {
    const extractedCue = path.join(temp, 'disc.cue');
    const extractedBin = path.join(temp, 'disc.bin');
    await runChdman([
      'extractcd',
      '-i',
      output,
      '-o',
      extractedCue,
      '-ob',
      extractedBin,
    ]);
    if (
      (await digest(disc.bins[0])) !== (await digest(extractedBin)) ||
      expectedLayout !== cueLayout(await readFile(extractedCue, 'utf8'))
    ) {
      throw new Error(
        `Round-trip comparison failed; originals retained: ${disc.cue}`,
      );
    }
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

async function groups(root: string, deleting: boolean): Promise<Group[]> {
  const cues: string[] = [];
  const hiddenCues: string[] = [];
  const playlists: string[] = [];
  const otherDiscFormats = new Set<string>();
  for await (const file of walk(root, { scanTrash: deleting })) {
    const hidden = path
      .relative(root, file)
      .split(path.sep)
      .some((part) => part.startsWith('.'));
    if (/\.cue$/i.test(file)) {
      (hidden ? hiddenCues : cues).push(file);
    }

    if (/\.m3u$/i.test(file)) {
      playlists.push(file);
    }

    if (/\.(gdi|ccd)$/i.test(file)) {
      otherDiscFormats.add(path.dirname(file).toLowerCase());
    }
  }

  const referenced = new Set<string>();
  for (const playlist of playlists) {
    for (const line of (await readFile(playlist, 'utf8')).split(/\r?\n/)) {
      const value = line.trim();
      if (value && !value.startsWith('#')) {
        referenced.add(
          path.resolve(path.dirname(playlist), value).toLowerCase(),
        );
      }
    }
  }

  if (deleting) {
    for (const cue of hiddenCues) {
      for (const line of (await readFile(cue, 'utf8')).split(/\r?\n/)) {
        if (!/^\s*FILE\s/i.test(line)) {
          continue;
        }

        const match = /^\s*FILE\s+(?:"([^"]+)"|(\S+))\s+\S+\s*$/i.exec(line);
        const file = match?.[1] ?? match?.[2];
        if (!file) {
          throw new Error(`Cannot identify referenced track in ${cue}`);
        }

        referenced.add(path.resolve(path.dirname(cue), file).toLowerCase());
      }
    }
  }

  const result = new Map<string, Group>();
  const tracks = new Map<string, string>();
  for (const cue of cues) {
    if (referenced.has(cue.toLowerCase())) {
      throw new Error(
        `Existing playlist references ${cue}; reorganize it manually first.`,
      );
    }

    const bins = await cueBins(cue);
    if (deleting && otherDiscFormats.has(path.dirname(cue).toLowerCase())) {
      throw new Error(
        `Other disc descriptors in ${path.dirname(cue)} require manual review before deleting originals.`,
      );
    }

    for (const bin of bins) {
      if (referenced.has(bin.toLowerCase())) {
        throw new Error(
          `Another disc or playlist references ${bin}; reorganize it manually first.`,
        );
      }

      const previous = tracks.get(bin.toLowerCase());
      if (previous && previous !== cue) {
        throw new Error(`Track is shared by multiple cue files: ${bin}`);
      }

      tracks.set(bin.toLowerCase(), cue);
    }

    const dir = path.dirname(cue);
    const stem = path.basename(cue, path.extname(cue));
    const match = /^(.*?)\s*\((?:disc|disk)\s*(\d+)\)(.*)$/i.exec(stem);
    const name = match ? `${match[1]}${match[3]}`.trim() : stem;
    if (!name || name === '.' || name === '..') {
      throw new Error(`Invalid game name: ${cue}`);
    }

    const key = path.join(dir, match ? `multi:${name}` : `single:${stem}`);
    const group = result.get(key) ?? { name, dir, discs: [] };
    const disc: Disc = { cue, bins };
    if (match?.[2]) {
      disc.number = Number(match[2]);
    }

    group.discs.push(disc);
    result.set(key, group);
  }

  for (const group of result.values()) {
    if (group.discs.some((disc) => disc.number !== undefined)) {
      group.discs.sort((a, b) => (a.number ?? 0) - (b.number ?? 0));
      if (
        group.discs.length < 2 ||
        group.discs.some((disc, i) => disc.number !== i + 1)
      ) {
        throw new Error(
          `Incomplete or ambiguous disc sequence: ${path.join(group.dir, group.name)}`,
        );
      }
    }
  }

  return [...result.values()];
}

export async function convert(
  rootInput: string,
  preview: boolean,
  deleteOriginals: boolean,
  approve: (message: string) => Promise<boolean> = confirm,
  systemOverride?: string,
): Promise<void> {
  const root = await checkedRoot(rootInput);
  const found = await groups(root, deleteOriginals);
  for (const group of found) {
    const rootName = path.basename(root).toLowerCase();
    const first = path
      .relative(root, group.dir)
      .split(path.sep)[0]
      ?.toLowerCase();
    const inferred = chdSystems.has(rootName)
      ? rootName
      : first && chdSystems.has(first)
        ? first
        : undefined;
    if (systemOverride && inferred && systemOverride !== inferred) {
      throw new Error(
        `System override ${systemOverride} conflicts with directory ${inferred}.`,
      );
    }

    const system = systemOverride ?? inferred;
    if (group.discs.length > 1 && (!system || !playlistSystems.has(system))) {
      throw new Error(
        `Cannot verify CHD playlist support for ${path.join(group.dir, group.name)}. Use --system only if it matches the target device's system.`,
      );
    }

    if (deleteOriginals && (!system || !chdSystems.has(system))) {
      throw new Error(
        `Cannot verify CHD support before deleting originals in ${group.dir}. Use --system only if it matches the target device's system.`,
      );
    }
  }

  if (deleteOriginals) {
    for (const group of found) {
      for (const disc of group.discs) {
        if (disc.bins.length !== 1) {
          throw new Error(
            `--delete currently requires one BIN per CUE: ${disc.cue}`,
          );
        }

        cueLayout(await readFile(disc.cue, 'utf8'));
      }
    }
  }

  for (const group of found) {
    console.log(
      `${path.relative(root, path.join(group.dir, group.name))}: ${group.discs.length} disc(s)`,
    );
  }

  console.log(
    `Found ${found.length} supported cue set(s). Only CUE/BIN inputs are supported.`,
  );
  if (!found.length || preview) {
    return;
  }

  if (
    !(await approve(
      `Convert these sets${deleteOriginals ? ' and delete their original CUE/BIN files after verification' : ''}?`,
    ))
  ) {
    return;
  }

  for (const group of found) {
    const multi = group.discs.length > 1;
    const targetDir = multi
      ? path.join(group.dir, `.${group.name}`)
      : group.dir;
    const playlist = path.join(group.dir, `${group.name}.m3u`);
    if (multi) {
      try {
        await lstat(playlist);
        throw new Error(`Playlist already exists: ${playlist}`);
      } catch (error) {
        if (!(
          error instanceof Error &&
          'code' in error &&
          error.code === 'ENOENT'
        )) {
          throw error;
        }
      }

      await mkdir(targetDir);
    }

    const sources = [
      ...new Set(group.discs.flatMap((disc) => [disc.cue, ...disc.bins])),
    ];
    const hashes = new Map<string, string>();
    if (deleteOriginals) {
      for (const source of sources) {
        hashes.set(source, await digest(source));
      }
    }

    const outputs: string[] = [];
    for (const disc of group.discs) {
      const name = `${path.basename(disc.cue, path.extname(disc.cue))}.chd`;
      const output = path.join(targetDir, name);
      await runChdman(['createcd', '-i', disc.cue, '-o', output]);
      await runChdman(['verify', '-i', output]);
      if (deleteOriginals) {
        await verifyRoundTrip(disc, output);
      }

      outputs.push(output);
    }

    if (multi) {
      const content =
        outputs
          .map((file) =>
            path.relative(group.dir, file).split(path.sep).join('/'),
          )
          .join('\n') + '\n';
      await writeFile(playlist, content, { flag: 'wx' });
    }

    if (deleteOriginals) {
      for (const source of sources) {
        const info = await lstat(source);
        if (
          !info.isFile() ||
          info.isSymbolicLink() ||
          (await digest(source)) !== hashes.get(source)
        ) {
          throw new Error(
            `Source changed during conversion; originals retained: ${source}`,
          );
        }
      }

      for (const source of sources) {
        await unlink(source);
      }
    }

    console.log(
      `Converted ${path.relative(root, path.join(group.dir, group.name))}.`,
    );
  }
}
