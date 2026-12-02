import {
  lstat,
  mkdir,
  open,
  readFile,
  realpath,
  rename,
  unlink,
} from 'node:fs/promises';
import path from 'node:path';

import { checkedRoot, walk } from './fs.ts';
import { REVIEW_KEYWORDS } from './keywords.ts';
import { confirm } from './prompt.ts';
import {
  RATINGS,
  type Rating,
  type RatingResult,
  lookupRating,
} from './ratings.ts';
import {
  isGameSystem,
  isSingleFileGame,
  requiresManualReview,
} from './systems.ts';

const manualExtensions = new Set([
  '.zip',
  '.7z',
  '.chd',
  '.cue',
  '.m3u',
  '.iso',
  '.bin',
  '.cso',
  '.pbp',
  '.gdi',
  '.ccd',
  '.img',
]);

const recognizedTitleTags = new Set([
  'australia',
  'brazil',
  'de',
  'e',
  'en',
  'es',
  'europe',
  'fr',
  'it',
  'j',
  'ja',
  'japan',
  'ko',
  'nl',
  'pt',
  'u',
  'usa',
  'w',
  'world',
  'zh',
]);

type Entry = { original: string; disabled: string };

function titleOf(file: string): { title: string; inferred: boolean } {
  let inferred = false;
  const filenameTitle = path
    .basename(file, path.extname(file))
    .replace(/\s*(?:\(([^)]*)\)|\[([^\]]*)\])\s*/g, (_, round, square) => {
      const tags = String(round ?? square)
        .toLowerCase()
        .split(',')
        .map((tag) => tag.trim());
      if (!tags.every((tag) => recognizedTitleTags.has(tag))) {
        inferred = true;
      }

      return ' ';
    })
    .trim();
  const withoutNumber = filenameTitle.replace(/^\d{4,5}\s+-\s+/, '');
  const hasNumber = withoutNumber !== filenameTitle && withoutNumber.length > 0;
  inferred ||= hasNumber;
  const title = hasNumber ? withoutNumber : filenameTitle;

  return {
    title: /,\s*The$/i.test(title)
      ? `The ${title.replace(/,\s*The$/i, '')}`
      : title,
    inferred,
  };
}

function normalized(value: string): string {
  return value.normalize('NFKC').toLocaleLowerCase('en');
}

async function exists(file: string): Promise<boolean> {
  try {
    await lstat(file);

    return true;
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return false;
    }

    throw error;
  }
}

async function safeFile(root: string, relative: string): Promise<string> {
  if (path.isAbsolute(relative) || relative.split(/[\\/]/).includes('..')) {
    throw new Error(`Unsafe journal path: ${relative}`);
  }

  const file = path.resolve(root, relative);
  if (!file.startsWith(`${root}${path.sep}`)) {
    throw new Error(`Path outside volume: ${relative}`);
  }

  const parent = path.dirname(file);
  if ((await realpath(parent)) !== parent) {
    throw new Error(`Symlinked directory: ${parent}`);
  }

  return file;
}

async function journalDirectory(root: string): Promise<string> {
  const dir = path.join(root, '.p4elec-tools');
  try {
    await mkdir(dir);
  } catch (error) {
    if (!(
      error instanceof Error &&
      'code' in error &&
      error.code === 'EEXIST'
    )) {
      throw error;
    }
  }

  const info = await lstat(dir);
  if (!info.isDirectory() || info.isSymbolicLink()) {
    throw new Error(`Invalid journal directory: ${dir}`);
  }

  return dir;
}

async function saveAndDisable(root: string, files: string[]): Promise<void> {
  const entries: Entry[] = [];
  for (const file of files) {
    const original = path.relative(root, file);
    const disabled = `${original}.disabled`;
    const source = await safeFile(root, original);
    const target = await safeFile(root, disabled);
    const info = await lstat(source);
    if (!info.isFile() || info.isSymbolicLink() || (await exists(target))) {
      throw new Error(`Cannot safely disable ${source}`);
    }

    entries.push({ original, disabled });
  }

  const journal = path.join(await journalDirectory(root), 'kid-mode.json');
  const handle = await open(journal, 'wx');
  try {
    await handle.writeFile(
      JSON.stringify({ version: 1, entries }, null, 2) + '\n',
    );
    await handle.sync();
  } catch (error) {
    await handle.close();
    await unlink(journal);
    throw error;
  }

  await handle.close();
  for (const entry of entries) {
    const source = await safeFile(root, entry.original);
    const target = await safeFile(root, entry.disabled);
    if (await exists(target)) {
      throw new Error(`Target exists; use kid-mode restore: ${target}`);
    }

    await rename(source, target);
  }

  console.log(
    `Disabled ${entries.length} game(s). Use kid-mode --restore to undo.`,
  );
}

export async function restore(
  rootInput: string,
  preview: boolean,
  approve: (message: string) => Promise<boolean> = confirm,
): Promise<void> {
  const root = await checkedRoot(rootInput);
  const dir = path.join(root, '.p4elec-tools');
  const info = await lstat(dir);
  if (!info.isDirectory() || info.isSymbolicLink()) {
    throw new Error(`Invalid journal directory: ${dir}`);
  }

  const journal = path.join(dir, 'kid-mode.json');
  const journalInfo = await lstat(journal);
  if (!journalInfo.isFile() || journalInfo.isSymbolicLink()) {
    throw new Error('Invalid kid-mode journal.');
  }

  const data: unknown = JSON.parse(await readFile(journal, 'utf8'));
  if (
    !data ||
    typeof data !== 'object' ||
    !('version' in data) ||
    data.version !== 1 ||
    !('entries' in data) ||
    !Array.isArray(data.entries)
  ) {
    throw new Error('Invalid kid-mode journal.');
  }

  const entries: Entry[] = [];
  for (const value of data.entries as unknown[]) {
    if (
      !value ||
      typeof value !== 'object' ||
      !('original' in value) ||
      !('disabled' in value) ||
      typeof value.original !== 'string' ||
      typeof value.disabled !== 'string' ||
      value.disabled !== `${value.original}.disabled`
    ) {
      throw new Error('Invalid kid-mode journal entry.');
    }

    entries.push({ original: value.original, disabled: value.disabled });
  }

  for (const entry of entries) {
    console.log(`  ${entry.disabled} -> ${entry.original}`);
  }

  console.log(`Found ${entries.length} recorded game(s).`);
  if (preview || !(await approve('Restore these games?'))) {
    return;
  }

  for (const entry of entries) {
    const original = await safeFile(root, entry.original);
    const disabled = await safeFile(root, entry.disabled);
    const hasOriginal = await exists(original);
    const hasDisabled = await exists(disabled);
    if (hasOriginal && !hasDisabled) {
      continue;
    }

    if (hasOriginal || !hasDisabled) {
      throw new Error(
        `Cannot safely restore ${original}; resolve the conflict first.`,
      );
    }

    const file = await lstat(disabled);
    if (!file.isFile() || file.isSymbolicLink()) {
      throw new Error(`Invalid disabled file: ${disabled}`);
    }

    await rename(disabled, original);
  }

  await unlink(journal);
  console.log('Restored recorded games.');
}

export type KidOptions = {
  root: string;
  preview: boolean;
  review: boolean;
  offline: boolean;
  rating: Rating;
  blocklist?: string;
};

export async function kidMode(
  options: KidOptions,
  approve: (message: string) => Promise<boolean> = confirm,
): Promise<void> {
  const root = await checkedRoot(options.root);
  const rootName = path.basename(root).toLowerCase();
  if (rootName === 'bios' || rootName === 'gamedata') {
    throw new Error(`Not a game directory: ${root}`);
  }

  const rootSystem = isGameSystem(rootName) ? rootName : undefined;
  const dir = path.join(root, '.p4elec-tools');
  if (await exists(dir)) {
    const info = await lstat(dir);
    if (!info.isDirectory() || info.isSymbolicLink()) {
      throw new Error(`Invalid journal directory: ${dir}`);
    }

    if (!options.preview && (await exists(path.join(dir, 'kid-mode.json')))) {
      throw new Error(
        'An existing kid-mode journal must be restored before disabling more games.',
      );
    }
  }

  const terms = options.blocklist
    ? (await readFile(options.blocklist, 'utf8'))
        .split(/\r?\n/)
        .map((line) => normalized(line.trim()))
        .filter((line) => line && !line.startsWith('#'))
    : [];
  if (!options.offline) {
    console.log(
      'Looking up game titles on Wikidata; titles are sent to that service. Requests are at least 7 seconds apart, so large libraries can take hours.',
    );
  }

  console.log(
    'Cached game lists may still show disabled entries. This is not a parental-control system.',
  );
  const chosen: string[] = [];
  let scanned = 0;
  let unknown = 0;
  let manual = 0;
  let unsupportedFiles = 0;
  let systemDirectories = 0;
  const skippedDirectories: string[] = [];
  const ratings = new Map<string, RatingResult>();
  for await (const file of walk(root, {
    skipHiddenDirectories: true,
    shouldEnterDirectory: (directory) => {
      const name = path.basename(directory).toLowerCase();
      const isTopLevel = path.dirname(directory) === root;
      const skip =
        name === 'bios' ||
        name === 'gamedata' ||
        (!rootSystem && isTopLevel && !isGameSystem(name));
      if (skip) {
        skippedDirectories.push(path.relative(root, directory));
      } else if (!rootSystem && isTopLevel) {
        systemDirectories++;
      }

      return !skip;
    },
  })) {
    const extension = path.extname(file).toLowerCase();
    const relative = path.relative(root, file);
    const first = relative.split(path.sep)[0]?.toLowerCase() ?? '';
    const system = rootSystem ?? first;
    if (
      !isGameSystem(system) ||
      (!rootSystem && !relative.includes(path.sep))
    ) {
      continue;
    }

    if (
      /^\s*\[bios\]/i.test(path.basename(file)) ||
      (!isSingleFileGame(system, extension) &&
        !manualExtensions.has(extension) &&
        !requiresManualReview(system, extension))
    ) {
      unsupportedFiles++;
      continue;
    }

    const { title, inferred } = titleOf(file);
    const name = normalized(title);
    const blocked = terms.some((term) => name.includes(term));
    const keyword = REVIEW_KEYWORDS.find((term) =>
      name.includes(normalized(term)),
    );
    if (
      manualExtensions.has(extension) ||
      requiresManualReview(system, extension)
    ) {
      manual++;
      if (blocked || keyword) {
        console.log(
          `${relative}: ${blocked ? 'personal blocklist' : `keyword: ${keyword}`}; manual review required`,
        );
      }

      continue;
    }

    scanned++;
    const key = JSON.stringify([system, title]);
    let result: RatingResult;
    if (options.offline) {
      result = { reason: 'Offline; rating unknown' };
    } else {
      const cached = ratings.get(key);
      if (cached) {
        result = cached;
      } else {
        result = await lookupRating(title, system);
        ratings.set(key, result);
      }
    }

    const rating = !inferred && 'rating' in result ? result.rating : undefined;
    if (!rating) {
      unknown++;
    }

    const aboveLimit =
      rating && RATINGS.indexOf(rating) > RATINGS.indexOf(options.rating);
    const reasons = [
      blocked ? 'personal blocklist' : '',
      keyword ? `keyword: ${keyword}` : '',
      inferred ? `filename-derived title: ${title}; review required` : '',
      rating ? `rating: ${rating}` : '',
      inferred && 'rating' in result && result.rating
        ? `unverified filename-derived rating candidate: ${result.rating}; review required`
        : '',
      inferred && 'rating' in result && result.rating ? '' : result.reason,
      'source' in result && result.source ? result.source : '',
      blocked || aboveLimit ? 'selected for disabling' : '',
    ].filter(Boolean);
    console.log(`${relative}: ${reasons.join('; ')}`);
    if (blocked || aboveLimit) {
      chosen.push(file);
    } else if (
      (keyword || !rating) &&
      options.review &&
      !options.preview &&
      (await approve(`Disable ${relative}?`))
    ) {
      chosen.push(file);
    }
  }

  if (!rootSystem && systemDirectories === 0) {
    throw new Error(`No recognized P4ELEC system directories in ${root}`);
  }

  if (skippedDirectories.length) {
    console.log(
      `Skipped ${skippedDirectories.length} non-game or unrecognized director${skippedDirectories.length === 1 ? 'y' : 'ies'}:`,
    );
    for (const directory of skippedDirectories) {
      console.log(`  ${directory}`);
    }
  }

  if (unsupportedFiles) {
    console.log(
      `Skipped ${unsupportedFiles} BIOS-named or unsupported-format file(s) in recognized system directories.`,
    );
  }

  console.log(
    `Scanned ${scanned} supported single-file game(s); ${unknown} rating(s) unknown. ${manual} archive, disc or other file(s) require manual review.`,
  );
  console.log('Unknown does not mean safe.');
  console.log(`${chosen.length} game(s) selected for disabling.`);
  if (
    !chosen.length ||
    options.preview ||
    !(await approve('Disable the selected games?'))
  ) {
    return;
  }

  await saveAndDisable(root, chosen);
}
