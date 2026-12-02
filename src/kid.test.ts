import assert from 'node:assert/strict';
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

import { type KidOptions, kidMode, restore } from './kid.ts';

it('blocklist preview does not change games and confirmed changes can be restored', async () => {
  const base = await mkdtemp(path.join(tmpdir(), 'p4elec-kid-'));
  try {
    const root = path.join(base, 'volume');
    const blocklist = path.join(base, 'blocklist.txt');
    await mkdir(root);
    await mkdir(path.join(root, 'nes'));
    await writeFile(path.join(root, 'nes', 'Example.nes'), 'fixture');
    await writeFile(blocklist, 'Example\n');
    const options: KidOptions = {
      root,
      blocklist,
      offline: true,
      review: false,
      rating: 'Everyone',
      preview: true,
    };
    await kidMode(options);
    assert.equal(
      await readFile(path.join(root, 'nes', 'Example.nes'), 'utf8'),
      'fixture',
    );
    await kidMode({ ...options, preview: false }, async () => true);
    assert.equal(
      await readFile(path.join(root, 'nes', 'Example.nes.disabled'), 'utf8'),
      'fixture',
    );
    await restore(root, false, async () => true);
    assert.equal(
      await readFile(path.join(root, 'nes', 'Example.nes'), 'utf8'),
      'fixture',
    );
    await assert.rejects(
      stat(path.join(root, '.p4elec-tools', 'kid-mode.json')),
      { code: 'ENOENT' },
    );
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});

it('restore refuses to overwrite a newly created original', async () => {
  const base = await mkdtemp(path.join(tmpdir(), 'p4elec-kid-'));
  try {
    const root = path.join(base, 'volume');
    const blocklist = path.join(base, 'blocklist.txt');
    await mkdir(root);
    await mkdir(path.join(root, 'nes'));
    await writeFile(path.join(root, 'nes', 'Example.nes'), 'original');
    await writeFile(blocklist, 'Example\n');
    await kidMode(
      {
        root,
        blocklist,
        offline: true,
        review: false,
        rating: 'Everyone',
        preview: false,
      },
      async () => true,
    );
    await writeFile(path.join(root, 'nes', 'Example.nes'), 'replacement');
    await assert.rejects(
      restore(root, false, async () => true),
      /resolve the conflict/,
    );
    assert.equal(
      await readFile(path.join(root, 'nes', 'Example.nes'), 'utf8'),
      'replacement',
    );
    assert.equal(
      await readFile(path.join(root, 'nes', 'Example.nes.disabled'), 'utf8'),
      'original',
    );
    assert.ok(
      (await stat(path.join(root, '.p4elec-tools', 'kid-mode.json'))).isFile(),
    );
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});

it('only disables eligible files in recognized game directories', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'p4elec-kid-'));
  try {
    for (const dir of ['bios', 'gamedata', 'gba', 'gba/bios', 'genesis']) {
      await mkdir(path.join(root, dir), { recursive: true });
    }

    for (const file of [
      'bios/Example.gba',
      'gamedata/Example.md',
      'gba/bios/Example.gba',
      'gba/[BIOS] Example.gba',
      'gba/Example.gba',
      'genesis/Example.md',
    ]) {
      await writeFile(path.join(root, file), 'fixture');
    }

    const blocklist = path.join(root, 'blocklist.txt');
    await writeFile(blocklist, 'Example\n');
    await kidMode(
      {
        root,
        blocklist,
        offline: true,
        review: true,
        rating: 'Everyone',
        preview: false,
      },
      async () => true,
    );
    assert.equal(
      await readFile(path.join(root, 'gba', 'Example.gba.disabled'), 'utf8'),
      'fixture',
    );
    for (const file of [
      'bios/Example.gba',
      'gamedata/Example.md',
      'gba/bios/Example.gba',
      'gba/[BIOS] Example.gba',
      'genesis/Example.md',
    ]) {
      assert.equal(await readFile(path.join(root, file), 'utf8'), 'fixture');
      await assert.rejects(stat(path.join(root, `${file}.disabled`)), {
        code: 'ENOENT',
      });
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('treats ambiguous filename-derived ratings as review-only', async () => {
  const base = await mkdtemp(path.join(tmpdir(), 'p4elec-kid-'));
  try {
    const root = path.join(base, 'gba');
    await mkdir(root);
    await writeFile(path.join(root, '0123 - Example (USA).gba'), 'numbered');
    await writeFile(
      path.join(root, 'Example (Special Edition).gba'),
      'edition',
    );
    await writeFile(path.join(root, 'Example (USA).gba'), 'unnumbered');
    const item = (id: string) => ({ datavalue: { value: { id } } });
    const searches: string[] = [];
    spyOn(globalThis, 'fetch').and.callFake(async (input) => {
      const url = new URL(String(input));
      if (url.searchParams.get('action') === 'wbsearchentities') {
        searches.push(url.searchParams.get('search') ?? '');

        return new Response(
          JSON.stringify({ search: [{ id: 'Q123', label: 'Example' }] }),
        );
      }

      return new Response(
        JSON.stringify({
          entities: {
            Q123: {
              claims: {
                P400: [{ mainsnak: item('Q188642') }],
                P577: [
                  {
                    mainsnak: {
                      datavalue: { value: { time: '+2000-01-01T00:00:00Z' } },
                    },
                  },
                ],
                P852: [
                  {
                    mainsnak: item('Q14864331'),
                    qualifiers: { P400: [item('Q188642')] },
                  },
                ],
              },
            },
          },
        }),
      );
    });
    const logs = spyOn(console, 'log');
    const clock = jasmine.clock().install();
    clock.mockDate(new Date('2100-01-01T00:00:00Z'));
    clock.autoTick();
    try {
      await kidMode(
        {
          root,
          offline: false,
          review: false,
          rating: 'Everyone',
          preview: false,
        },
        async () => true,
      );
    } finally {
      clock.uninstall();
    }

    assert.deepEqual(searches, ['Example']);
    assert.equal(
      await readFile(path.join(root, '0123 - Example (USA).gba'), 'utf8'),
      'numbered',
    );
    assert.equal(
      await readFile(path.join(root, 'Example (Special Edition).gba'), 'utf8'),
      'edition',
    );
    assert.equal(
      await readFile(path.join(root, 'Example (USA).gba.disabled'), 'utf8'),
      'unnumbered',
    );
    assert.ok(
      logs.calls
        .allArgs()
        .some(([message]) =>
          String(message).includes(
            'unverified filename-derived rating candidate: Mature',
          ),
        ),
    );
    assert.ok(
      logs.calls
        .allArgs()
        .some(([message]) => String(message).includes('2 rating(s) unknown')),
    );
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});

it('does not disable selected games if a later lookup is rate-limited', async () => {
  const base = await mkdtemp(path.join(tmpdir(), 'p4elec-kid-'));
  try {
    const root = path.join(base, 'nes');
    const blocklist = path.join(base, 'blocklist.txt');
    await mkdir(root);
    await writeFile(path.join(root, 'A-Example.nes'), 'fixture');
    await writeFile(path.join(root, 'Z-Example.nes'), 'fixture');
    await writeFile(blocklist, 'Example\n');
    let requests = 0;
    spyOn(globalThis, 'fetch').and.callFake(async () => {
      requests++;
      if (requests === 1) {
        return new Response(JSON.stringify({ search: [] }));
      }

      return new Response(null, {
        status: 429,
        headers: { 'Retry-After': '3600' },
      });
    });
    const approve = jasmine.createSpy().and.resolveTo(true);
    const clock = jasmine.clock().install();
    clock.mockDate(new Date('2100-01-01T00:00:00Z'));
    clock.autoTick();
    try {
      await assert.rejects(
        kidMode(
          {
            root,
            blocklist,
            offline: false,
            review: false,
            rating: 'Everyone',
            preview: false,
          },
          approve,
        ),
        /HTTP 429/,
      );
    } finally {
      clock.uninstall();
    }

    assert.equal(requests, 2);
    assert.equal(approve.calls.count(), 0);
    assert.equal(
      await readFile(path.join(root, 'A-Example.nes'), 'utf8'),
      'fixture',
    );
    assert.equal(
      await readFile(path.join(root, 'Z-Example.nes'), 'utf8'),
      'fixture',
    );
    await assert.rejects(stat(path.join(root, 'A-Example.nes.disabled')), {
      code: 'ENOENT',
    });
    await assert.rejects(stat(path.join(root, '.p4elec-tools')), {
      code: 'ENOENT',
    });
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});
