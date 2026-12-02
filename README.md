# p4elec-tools

Manage a mounted P4ELEC SD card from a Mac. Linux is supported through explicit
paths, but has not yet been tested on a Linux machine.

**Back up your card first.** These tools can rename or delete files and stage a
firmware update. Preview the changes, check the selected device and paths, and
eject the card safely before putting it back in the handheld.

## Requirements

- Node.js 26 LTS and npm.
- A mounted P4ELEC card. macOS defaults are `/Volumes/GAMES` and
  `/Volumes/PAN4ELC`; pass `--path` to use another mount or a Linux directory.
- For CHD conversion only, `chdman` must be on your `PATH`:
  - macOS: `brew install rom-tools`
  - Debian/Ubuntu: install `mame-tools` with your distribution's package
    manager (on Ubuntu it is in Universe).
  - Other Linux distributions: install the package that supplies MAME's
    `chdman`.

No extra Linux tools are required for the other commands. Online ratings and
firmware updates require internet access on the computer; the handheld does not.
Scans skip the root-level macOS `.Spotlight-V100` and `.fseventsd` system
directories and `.Trashes` directory, which can contain deleted user files.
CHD conversion with `--delete` scans `.Trashes` to check for disc references;
if it is inaccessible, the operation stops. Other permission errors also stop
the scan rather than silently omitting files.

## Install for development

```sh
npm install
npm run build
npm link
p4elec-tools --help
```

Alternatively, run `node dist/cli.js --help` without linking. The package is
private until it is ready to publish.

Each command has its own `--help`; `--version` prints the CLI version.
Destructive operations require an interactive confirmation. `--preview` does
not modify files.

## Clean

```sh
p4elec-tools clean --preview
p4elec-tools clean
p4elec-tools clean --path /Volumes/PAN4ELC --preview
```

| Option         | Description                                      |
| -------------- | ------------------------------------------------ |
| `--path <dir>` | Directory to scan; defaults to `/Volumes/GAMES`. |
| `--preview`    | List matches without deleting them.              |

Only `.DS_Store` and `._*` AppleDouble files are selected. AppleDouble files
can contain macOS metadata; review before deleting them. Symbolic links and
other mounted filesystems are not traversed.

## Kid-mode

```sh
p4elec-tools kid-mode --preview
p4elec-tools kid-mode --rating Teen --preview
p4elec-tools kid-mode --select-rating --review
p4elec-tools kid-mode --blocklist "$HOME/.config/p4elec-tools/blocklist.txt" --preview
p4elec-tools kid-mode --restore --preview
p4elec-tools kid-mode --restore
```

| Option               | Description                                                                                               |
| -------------------- | --------------------------------------------------------------------------------------------------------- |
| `--path <dir>`       | Games volume or system directory; defaults to `/Volumes/GAMES`. Use the same path for restore.            |
| `--preview`          | Show results or the restore plan without renaming files.                                                  |
| `--rating <rating>`  | Maximum rating: `Everyone` (default), `Everyone10+`, `Teen`, `Mature`, or `AdultsOnly`.                   |
| `--select-rating`    | Choose the maximum rating interactively.                                                                  |
| `--review`           | Interactively review keyword matches and unknown ratings.                                                 |
| `--blocklist <file>` | Read one case-insensitive title substring per line. Blank lines and lines beginning with `#` are ignored. |
| `--offline`          | Skip online lookups; ratings are unknown.                                                                 |
| `--restore`          | Restore games recorded by the last kid-mode run.                                                          |

Scans are restricted to recognized P4ELEC system directories and compatible ROM
extensions. `bios`, `gamedata`, and unrecognized top-level directories are
skipped and reported, as are files named with a `[BIOS]` prefix. BIOS files with
other names cannot always be identified. Use a recognized system directory with
`--path` to scan just that system. The directory list is based on P4ELEC's
frontend configuration, so unrecognized systems are not scanned.

Keep your blocklist **outside this repository**; it may reveal your game
collection. The CLI writes its restore journal on the selected volume in
`.p4elec-tools/kid-mode.json`. Restore an existing run before starting another.

The tool sends game titles to Wikidata, without an API key. It uses a rating
only when an exact title, system, release year from 1994 onward, and a
platform-specific rating can be matched; most older games will remain unknown.
Requests are at least seven seconds apart, so large libraries can take hours.
Repeated titles are cached only for the current run. If Wikidata returns HTTP
429, the tool retries after the requested delay when practical; otherwise it
stops without changing files. You can wait and retry, or use `--offline` for
keyword and blocklist review without ratings.
Wikimedia's limits may depend on the network and client identification; see its
[API rate limits](https://www.mediawiki.org/wiki/Wikimedia_APIs/Rate_limits).
Wikimedia asks API clients to provide a contact URL in their User-Agent; this
private project does not yet have a public contact URL and may be restricted.
For filenames beginning with a four- or five-digit release number and `-`,
the number is removed for lookup. Unrecognized parenthesized or bracketed tags
are also removed. Any rating derived from these ambiguous changes is an
unverified candidate for review, not a basis for automatic disabling.
English and Japanese keywords are review signals, not ratings. A blocklist
match or a rating above your selected limit is proposed for disabling; unknown
or keyword-only matches are unchanged unless selected with `--review`.

Only supported single-file ROM formats are eligible for automatic disabling.
Archives and disc-related files are counted for manual review; their keyword and
blocklist matches are reported but not renamed. Unknown ratings **do not mean
safe**. Sega `.md` files are also review-only because the extension is shared
with Markdown documents. SNES MSU-1 ROMs require manual review as multi-file
games. This is not a parental-control system: P4ELEC's cached game lists can
still display an old entry, and actual frontend behavior should be checked on
the handheld. Original files are renamed with `.disabled`, not deleted.

## CHD conversion

```sh
p4elec-tools chd-convert --preview
p4elec-tools chd-convert --path /path/to/discs
p4elec-tools chd-convert --path /path/to/discs --system psx --delete
```

| Option              | Description                                                                                      |
| ------------------- | ------------------------------------------------------------------------------------------------ |
| `--path <dir>`      | Directory to scan; defaults to `/Volumes/GAMES`.                                                 |
| `--preview`         | Show supported CUE/BIN sets without converting them.                                             |
| `--system <system>` | Target system if it cannot be inferred from the directory; see `chd-convert --help` for choices. |
| `--delete`, `-d`    | After confirmation and verification, delete original CUE/BIN files.                              |

The converter supports CUE files with local BINARY `.bin` tracks. It does not
generate CUE files or convert unknown disc layouts. Disc sets named with
`(Disc 1)`, `(Disc 2)`, and so on become CHDs in a hidden folder with an
ordered `.m3u` playlist. Incomplete disc sequences, shared tracks, and existing
playlist references stop the operation for manual review. Files in skipped
directories are not checked for references. Existing files are not
intentionally overwritten.
Multi-disc playlists require a system whose P4ELEC frontend lists both CHD and
M3U support; `--delete` also requires a system that lists CHD support. This
does not guarantee that every emulator core can launch every converted disc.

By default originals are retained. For `--delete`, each CUE must reference
exactly one BIN and use a supported cue layout. The tool verifies the CHD,
extracts it to the computer's temporary directory, compares the extracted BIN
and cue layout to the originals, and checks that sources did not change.
Round-trip verification needs enough temporary disk space for an extracted
disc. Other layouts are not deleted automatically. Always keep a separate
backup and check the resulting games on the handheld before relying on them.
Existing frontend game lists may still refer to the original CUE files.

## Update firmware

```sh
p4elec-tools update --device r36s-p4v5 --preview
p4elec-tools update --device r36s-p4v5
p4elec-tools update --device g350 --preview
```

| Option              | Description                                                                      |
| ------------------- | -------------------------------------------------------------------------------- |
| `--path <dir>`      | Mounted GAMES volume; defaults to `/Volumes/GAMES`.                              |
| `--device <device>` | `r36s-p4v5` or `g350`; if omitted, select interactively.                         |
| `--preview`         | Show release, archive, checksum and destination without downloading the archive. |

The command selects the matching P4ELEC release archive, requires at least
7 GiB of free space,
downloads it, verifies its published SHA-256 checksum, and stages it in the
volume's existing `update` directory after confirmation. It does not flash the
card. Eject the card and boot the handheld to apply the update.

**Check your exact device, the target card and installed version yourself.**
The CLI cannot currently identify them or determine whether the update is newer.
An incorrect firmware can make the handheld unbootable. The checksum detects
download corruption, not a compromised publisher. The
[P4ELEC release notes](https://github.com/Kegg1701/P4ELEC/releases/latest)
document the `GAMES/update` staging location and device-specific update files.

## Development

```sh
npm run lint          # ESLint
npm run format        # Prettier and import sorting
npm run format:check   # Check formatting without changing files
npm test              # Build, type-check tests, and run Jasmine
```

Jasmine tests live beside their source files as `*.test.ts` and use synthetic
fixtures in temporary directories, not your SD card. CHD integration tests are
skipped when `chdman` is unavailable. The Husky pre-commit hook uses lint-staged
to lint and format staged files, then runs the full test suite.
The editor TypeScript configuration includes tests; the build configuration
excludes them from production output.
ESLint requires braces for control-flow statements and blank lines after blocks,
before `return` statements, around type aliases and interfaces, and between
top-level constants; `eslint --fix` applies these rules.
