import { lstat, readdir, realpath, stat } from 'node:fs/promises';
import path from 'node:path';

const macOSSystemDirectories = new Set([
  '.Spotlight-V100',
  '.Trashes',
  '.fseventsd',
]);

export async function checkedRoot(input: string): Promise<string> {
  const resolved = path.resolve(input);
  const info = await lstat(resolved);
  if (!info.isDirectory() || info.isSymbolicLink()) {
    throw new Error(`Not a directory or is a symlink: ${resolved}`);
  }

  const actual = await realpath(resolved);
  if (actual === path.parse(actual).root) {
    throw new Error(`Refusing unsafe root: ${resolved}`);
  }

  if (
    process.platform === 'darwin' &&
    ['/Volumes/GAMES', '/Volumes/PAN4ELC'].includes(resolved) &&
    (await stat(actual)).dev === (await stat('/Volumes')).dev
  ) {
    throw new Error(`Expected a mounted volume: ${resolved}`);
  }

  return actual;
}

export async function* walk(
  root: string,
  {
    skipHiddenDirectories = false,
    scanTrash = false,
    shouldEnterDirectory = () => true,
  }: {
    skipHiddenDirectories?: boolean;
    scanTrash?: boolean;
    shouldEnterDirectory?: (directory: string) => boolean;
  } = {},
): AsyncGenerator<string> {
  const rootDevice = (await lstat(root)).dev;
  async function* visit(dir: string): AsyncGenerator<string> {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) {
        continue;
      }

      const stat = await lstat(file);
      if (stat.dev !== rootDevice || stat.isSymbolicLink()) {
        continue;
      }

      if (
        stat.isDirectory() &&
        dir === root &&
        macOSSystemDirectories.has(entry.name) &&
        !(scanTrash && entry.name === '.Trashes')
      ) {
        if (!skipHiddenDirectories) {
          console.warn(`Skipping macOS system directory: ${file}`);
        }

        continue;
      }

      if (
        stat.isDirectory() &&
        !(skipHiddenDirectories && entry.name.startsWith('.')) &&
        shouldEnterDirectory(file)
      ) {
        yield* visit(file);
      } else if (stat.isFile()) {
        yield file;
      }
    }
  }

  yield* visit(root);
}
