type Snak = { snaktype?: string; datavalue?: { value?: unknown } };

type Claim = {
  mainsnak?: Snak;
  qualifiers?: Record<string, Snak[]>;
  rank?: string;
};

type Entity = {
  claims?: Record<string, Claim[]>;
  labels?: { en?: { value?: string } };
};

type SearchResponse = {
  search?: { id?: string; label?: string; aliases?: string[] }[];
};

type EntityResponse = { entities?: Record<string, Entity> };

/** ESRB thresholds in ascending order of permitted content. */
export const RATINGS = [
  'Everyone',
  'Everyone10+',
  'Teen',
  'Mature',
  'AdultsOnly',
] as const;

export type Rating = (typeof RATINGS)[number];

/**
 * Maps Wikidata ESRB rating items (property P852) to supported thresholds.
 * The retired Early Childhood rating is treated as Everyone.
 *
 * @see https://www.wikidata.org/wiki/Property:P852
 */
const ratingIds: Record<string, Rating> = {
  Q14864327: 'Everyone', // Early Childhood
  Q14864328: 'Everyone', // Everyone
  Q14864329: 'Everyone10+', // Everyone 10+
  Q14864330: 'Teen', // Teen
  Q14864331: 'Mature', // Mature 17+
  Q14864332: 'AdultsOnly', // Adults Only 18+
};

/** Maps supported system names to Wikidata platform items (property P400). */
const platforms: Record<string, string> = {
  nes: 'Q172742',
  nesh: 'Q172742',
  famicom: 'Q172742',
  snes: 'Q183259',
  snesh: 'Q183259',
  snesmsu1: 'Q183259',
  sfc: 'Q183259',
  gb: 'Q186437',
  gbh: 'Q186437',
  gbc: 'Q203992',
  gbch: 'Q203992',
  gba: 'Q188642',
  gbah: 'Q188642',
  genesis: 'Q10676',
  genh: 'Q10676',
  megadrive: 'Q10676',
  'megadrive-japan': 'Q10676',
  pcengine: 'Q1057377',
  pce: 'Q1057377',
  tg16: 'Q1057377',
};

const requestIntervalMs = 7_000;

const maxRetryWaitMs = 30_000;

let nextRequestAt = 0;

export function isSupportedPlatform(system: string): boolean {
  return system.toLowerCase() in platforms;
}

function item(snak: Snak | undefined): string | undefined {
  const value = snak?.datavalue?.value;

  return value &&
    typeof value === 'object' &&
    'id' in value &&
    typeof value.id === 'string'
    ? value.id
    : undefined;
}

function normalized(value: string): string {
  return value
    .normalize('NFKC')
    .toLocaleLowerCase('en')
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

async function request<T>(params: Record<string, string>): Promise<T> {
  const url = new URL('https://www.wikidata.org/w/api.php');
  for (const [key, value] of Object.entries({ format: 'json', ...params })) {
    url.searchParams.set(key, value);
  }

  for (let attempt = 0; attempt < 3; attempt++) {
    const wait = Math.max(0, nextRequestAt - Date.now());
    if (wait) {
      await new Promise((resolve) => setTimeout(resolve, wait));
    }

    nextRequestAt = Date.now() + requestIntervalMs;
    const response = await fetch(url, {
      headers: { 'User-Agent': 'p4elec-tools/0.1 (CLI game metadata lookup)' },
      signal: AbortSignal.timeout(15000),
    });
    if (response.status === 429) {
      const retryAfter = response.headers.get('retry-after');
      const seconds =
        retryAfter && /^\d+$/.test(retryAfter) ? Number(retryAfter) : undefined;
      const date =
        retryAfter && seconds === undefined ? Date.parse(retryAfter) : NaN;
      const requestedWait =
        seconds !== undefined
          ? seconds * 1000
          : Number.isNaN(date)
            ? 5_000 * 2 ** attempt
            : Math.max(0, date - Date.now());
      const retryWait = Math.max(requestedWait, nextRequestAt - Date.now());
      if (
        attempt === 2 ||
        !Number.isFinite(retryWait) ||
        retryWait > maxRetryWaitMs
      ) {
        const delay = Number.isFinite(retryWait)
          ? ` Wait at least ${Math.ceil(retryWait / 1000)} seconds before retrying.`
          : ' Retry later.';
        throw new Error(
          `Wikidata rate limit (HTTP 429).${delay} Use --offline to scan without online ratings.`,
        );
      }

      console.warn(
        `Wikidata rate limit (HTTP 429); retrying in ${Math.ceil(retryWait / 1000)} seconds.`,
      );
      nextRequestAt = Date.now() + retryWait;
      continue;
    }

    if (!response.ok) {
      throw new Error(`Wikidata request failed: HTTP ${response.status}`);
    }

    return (await response.json()) as T;
  }

  throw new Error('Wikidata request failed after retries.');
}

export type RatingResult = {
  rating?: Rating;
  year?: number;
  source?: string;
  reason: string;
};

/**
 * Looks up an unambiguous, platform-qualified ESRB rating on Wikidata.
 * Returns a reason instead of a rating when a trustworthy match is unavailable.
 */
export async function lookupRating(
  title: string,
  system: string,
): Promise<RatingResult> {
  const platform = platforms[system.toLowerCase()];
  if (!platform) {
    return { reason: 'Unsupported platform for automatic rating matching' };
  }

  const search = await request<SearchResponse>({
    action: 'wbsearchentities',
    search: title,
    language: 'en',
    limit: '10',
  });
  if (!Array.isArray(search.search)) {
    throw new Error('Invalid Wikidata search response');
  }

  const matches = search.search.filter(
    (entry) =>
      entry.id &&
      [entry.label, ...(entry.aliases ?? [])].some(
        (label) => label && normalized(label) === normalized(title),
      ),
  );
  if (matches.length !== 1 || !matches[0]?.id) {
    return { reason: 'No unambiguous exact title match' };
  }

  const id = matches[0].id;
  const data = await request<EntityResponse>({
    action: 'wbgetentities',
    ids: id,
    props: 'claims',
    languages: 'en',
  });
  const entity = data.entities?.[id];
  if (!entity?.claims) {
    throw new Error(`Missing Wikidata claims for ${id}`);
  }

  const claims = entity.claims;
  const source = `https://www.wikidata.org/wiki/${id}`;
  if (!claims.P400?.some((claim) => item(claim.mainsnak) === platform)) {
    return { reason: 'Platform match not established', source };
  }

  const years = (claims.P577 ?? []).flatMap((claim) => {
    const value = claim.mainsnak?.datavalue?.value;
    if (
      !value ||
      typeof value !== 'object' ||
      !('time' in value) ||
      typeof value.time !== 'string'
    ) {
      return [];
    }

    const match = /^\+(\d{4})/.exec(value.time);

    return match?.[1] ? [Number(match[1])] : [];
  });
  const year = years.length ? Math.min(...years) : undefined;
  if (year === undefined) {
    return { reason: 'Release year unknown', source };
  }

  if (year < 1994) {
    return { reason: 'Original release predates 1994', year, source };
  }

  const ratings = new Set(
    (claims.P852 ?? []).flatMap((claim) => {
      if (
        claim.rank === 'deprecated' ||
        !claim.qualifiers?.P400?.some((snak) => item(snak) === platform)
      ) {
        return [];
      }

      const id = item(claim.mainsnak);

      return id && ratingIds[id] ? [ratingIds[id]] : [];
    }),
  );
  if (ratings.size !== 1) {
    return {
      reason: 'No unambiguous platform-specific ESRB rating',
      year,
      source,
    };
  }

  const rating = [...ratings][0];
  if (!rating) {
    throw new Error(`Invalid rating for ${id}`);
  }

  return { rating, reason: 'Platform-specific ESRB rating', year, source };
}
