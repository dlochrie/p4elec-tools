import { stdin, stdout } from 'node:process';
import { createInterface } from 'node:readline/promises';

export async function confirm(message: string): Promise<boolean> {
  if (!stdin.isTTY || !stdout.isTTY) {
    throw new Error(
      'Confirmation requires an interactive terminal. Use --preview to inspect changes.',
    );
  }

  const prompt = createInterface({ input: stdin, output: stdout });
  try {
    const answer = await prompt.question(`${message} [y/N] `);

    return /^(y|yes)$/i.test(answer.trim());
  } finally {
    prompt.close();
  }
}

export async function select<T extends string>(
  message: string,
  options: readonly T[],
): Promise<T> {
  if (!stdin.isTTY || !stdout.isTTY) {
    throw new Error('Selection requires an interactive terminal.');
  }

  const prompt = createInterface({ input: stdin, output: stdout });
  try {
    console.log(message);
    options.forEach((value, index) => console.log(`  ${index + 1}. ${value}`));
    const answer = await prompt.question('Choose a number: ');
    const selected = options[Number(answer.trim()) - 1];
    if (!selected || !/^\d+$/.test(answer.trim())) {
      throw new Error('Invalid selection.');
    }

    return selected;
  } finally {
    prompt.close();
  }
}
