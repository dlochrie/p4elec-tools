#!/usr/bin/env node
import chalk from 'chalk';
import yargs from 'yargs';
import { hideBin } from 'yargs/helpers';

import { CHD_SYSTEMS, convert } from './chd.ts';
import { clean } from './clean.ts';
import { kidMode, restore } from './kid.ts';
import { confirm, select } from './prompt.ts';
import { RATINGS } from './ratings.ts';
import { update } from './update.ts';

try {
  await yargs(hideBin(process.argv))
    .scriptName('p4elec-tools')
    .strict()
    .demandCommand(1)
    .command(
      'clean',
      'Remove macOS metadata from a mounted volume',
      (command) =>
        command
          .option('path', {
            type: 'string',
            default: '/Volumes/GAMES',
            describe: 'Volume or directory to clean',
          })
          .option('preview', {
            type: 'boolean',
            default: false,
            describe: 'List files without deleting them',
          }),
      async (args) => clean(args.path, args.preview),
    )
    .command(
      'chd-convert',
      'Convert CUE/BIN disc sets to CHD',
      (command) =>
        command
          .option('path', {
            type: 'string',
            default: '/Volumes/GAMES',
            describe: 'Volume or directory to scan',
          })
          .option('preview', {
            type: 'boolean',
            default: false,
            describe: 'Show conversion plan without changes',
          })
          .option('system', {
            choices: CHD_SYSTEMS,
            describe: 'Target system when it cannot be inferred from the path',
          })
          .option('delete', {
            alias: 'd',
            type: 'boolean',
            default: false,
            describe: 'Delete originals after conversion and verification',
          }),
      async (args) =>
        convert(args.path, args.preview, args.delete, confirm, args.system),
    )
    .command(
      'kid-mode',
      'Review ratings and reversibly disable games',
      (command) =>
        command
          .option('path', {
            type: 'string',
            default: '/Volumes/GAMES',
            describe: 'Volume or game directory to scan',
          })
          .option('preview', {
            type: 'boolean',
            default: false,
            describe: 'Report without changing files',
          })
          .option('restore', {
            type: 'boolean',
            default: false,
            describe: 'Restore games disabled by this tool',
          })
          .option('review', {
            type: 'boolean',
            default: false,
            describe: 'Prompt for unknown or keyword-flagged games',
          })
          .option('offline', {
            type: 'boolean',
            default: false,
            describe: 'Skip online rating lookups',
          })
          .option('rating', {
            choices: RATINGS,
            default: 'Everyone' as const,
            describe: 'Maximum allowed ESRB rating',
          })
          .option('select-rating', {
            type: 'boolean',
            default: false,
            describe: 'Select the maximum rating interactively',
          })
          .option('blocklist', {
            type: 'string',
            describe: 'Path to a text file containing blocked title patterns',
          }),
      async (args) => {
        if (args.restore) {
          return restore(args.path, args.preview);
        }

        const rating = args.selectRating
          ? await select('Maximum allowed ESRB rating:', RATINGS)
          : args.rating;

        return kidMode({
          root: args.path,
          preview: args.preview,
          review: args.review,
          offline: args.offline,
          rating,
          ...(args.blocklist === undefined
            ? {}
            : { blocklist: args.blocklist }),
        });
      },
    )
    .command(
      'update',
      'Download and stage a device-specific P4ELEC update',
      (command) =>
        command
          .option('path', {
            type: 'string',
            default: '/Volumes/GAMES',
            describe: 'Mounted GAMES volume',
          })
          .option('device', {
            choices: ['r36s-p4v5', 'g350'] as const,
            describe: 'Exact handheld model',
          })
          .option('preview', {
            type: 'boolean',
            default: false,
            describe: 'Show the release without downloading the archive',
          }),
      async (args) => {
        const device =
          args.device ??
          (await select('Select your exact device:', [
            'r36s-p4v5',
            'g350',
          ] as const));

        return update(args.path, device, args.preview);
      },
    )
    .help()
    .fail((message, error) => {
      throw error ?? new Error(message);
    })
    .parseAsync();
} catch (error) {
  console.error(
    chalk.red(error instanceof Error ? error.message : String(error)),
  );
  process.exitCode = 1;
}
