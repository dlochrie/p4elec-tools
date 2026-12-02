import { lstat, unlink } from 'node:fs/promises';
import path from 'node:path';

import { checkedRoot, walk } from './fs.ts';
import { confirm } from './prompt.ts';

export async function clean(
  rootInput: string,
  preview: boolean,
  approve: (message: string) => Promise<boolean> = confirm,
): Promise<void> {
  const root = await checkedRoot(rootInput);
  const files: string[] = [];
  for await (const file of walk(root)) {
    const name = path.basename(file);
    if (name === '.DS_Store' || name.startsWith('._')) {
      files.push(file);
    }
  }

  console.log(`Found ${files.length} macOS metadata file(s) in ${root}.`);
  for (const file of files) {
    console.log(`  ${path.relative(root, file)}`);
  }

  if (files.length === 0) {
    return;
  }

  console.log('AppleDouble (._*) files can contain macOS metadata.');
  if (preview || !(await approve('Delete these files?'))) {
    return;
  }

  for (const file of files) {
    const stat = await lstat(file);
    if (!stat.isFile() || stat.isSymbolicLink()) {
      throw new Error(`File changed since preview: ${file}`);
    }

    await unlink(file);
  }

  console.log(`Removed ${files.length} file(s).`);
}
