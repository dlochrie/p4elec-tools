import assert from 'node:assert/strict';

import { lookupRating } from './ratings.ts';

async function withClock<T>(run: () => Promise<T>): Promise<T> {
  const clock = jasmine.clock().install();
  clock.mockDate(new Date('2100-01-01T00:00:00Z'));
  clock.autoTick();
  try {
    return await run();
  } finally {
    clock.uninstall();
  }
}

it('does not use a rating without a matching platform qualifier', async () => {
  const item = (id: string) => ({ datavalue: { value: { id } } });
  const responses = [
    { search: [{ id: 'Q123', label: 'Example' }] },
    {
      entities: {
        Q123: {
          claims: {
            P400: [{ mainsnak: item('Q172742') }],
            P577: [
              {
                mainsnak: {
                  datavalue: { value: { time: '+2000-01-01T00:00:00Z' } },
                },
              },
            ],
            P852: [{ mainsnak: item('Q14864331') }],
          },
        },
      },
    },
  ];
  spyOn(globalThis, 'fetch').and.callFake(
    async () => new Response(JSON.stringify(responses.shift())),
  );
  const result = await withClock(() => lookupRating('Example', 'nes'));
  expect(result.rating).toBeUndefined();
  expect(result.reason).toMatch(/platform-specific/);
});

it('uses a matching platform-qualified rating', async () => {
  const item = (id: string) => ({ datavalue: { value: { id } } });
  const responses = [
    { search: [{ id: 'Q123', label: 'Example' }] },
    {
      entities: {
        Q123: {
          claims: {
            P400: [{ mainsnak: item('Q172742') }],
            P577: [
              {
                mainsnak: {
                  datavalue: { value: { time: '+2000-01-01T00:00:00Z' } },
                },
              },
            ],
            P852: [
              {
                mainsnak: item('Q14864330'),
                qualifiers: { P400: [item('Q172742')] },
              },
            ],
          },
        },
      },
    },
  ];
  spyOn(globalThis, 'fetch').and.callFake(
    async () => new Response(JSON.stringify(responses.shift())),
  );
  const result = await withClock(() => lookupRating('Example', 'nes'));
  expect(result.rating).toBe('Teen');
  expect(result.year).toBe(2000);
});

it('waits for Retry-After before retrying a rate-limited lookup', async () => {
  const times: number[] = [];
  spyOn(console, 'warn');
  spyOn(globalThis, 'fetch').and.callFake(async () => {
    times.push(Date.now());
    if (times.length === 1) {
      return new Response(null, {
        status: 429,
        headers: { 'Retry-After': '12' },
      });
    }

    return new Response(JSON.stringify({ search: [] }));
  });
  const result = await withClock(() => lookupRating('Example', 'nes'));
  assert.equal(result.reason, 'No unambiguous exact title match');
  assert.equal(times.length, 2);
  assert.ok((times[1] ?? 0) - (times[0] ?? 0) >= 12_000);
});

it('honors an HTTP-date Retry-After header', async () => {
  const times: number[] = [];
  spyOn(console, 'warn');
  spyOn(globalThis, 'fetch').and.callFake(async () => {
    times.push(Date.now());
    if (times.length === 1) {
      return new Response(null, {
        status: 429,
        headers: { 'Retry-After': new Date(Date.now() + 14_000).toUTCString() },
      });
    }

    return new Response(JSON.stringify({ search: [] }));
  });
  await withClock(() => lookupRating('Example', 'nes'));
  assert.equal(times.length, 2);
  assert.ok((times[1] ?? 0) - (times[0] ?? 0) >= 14_000);
});

it('stops rather than retrying before a long Retry-After', async () => {
  const fetchSpy = spyOn(globalThis, 'fetch').and.resolveTo(
    new Response(null, { status: 429, headers: { 'Retry-After': '3600' } }),
  );
  await assert.rejects(
    withClock(() => lookupRating('Example', 'nes')),
    /HTTP 429.*3600 seconds.*--offline/,
  );
  assert.equal(fetchSpy.calls.count(), 1);
});

it('stops after bounded retries when rate limiting persists', async () => {
  spyOn(console, 'warn');
  const times: number[] = [];
  spyOn(globalThis, 'fetch').and.callFake(async () => {
    times.push(Date.now());

    return new Response(null, { status: 429 });
  });
  await assert.rejects(
    withClock(() => lookupRating('Example', 'nes')),
    /HTTP 429.*--offline/,
  );
  assert.equal(times.length, 3);
  assert.ok((times[1] ?? 0) - (times[0] ?? 0) >= 7_000);
  assert.ok((times[2] ?? 0) - (times[1] ?? 0) >= 10_000);
});
