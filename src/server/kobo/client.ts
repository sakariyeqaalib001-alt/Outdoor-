import type { SyncErrorCode } from "@/lib/kobo";

/**
 * KoboToolbox API adapter (Phase 18a, SDD §17.2, T-35). Server only: the token is sent to Kobo in the Authorization
 * header and never stored, logged or returned. Temporary problems (no answer, 429, 5xx) are retried with growing
 * waits (respecting Retry-After); a refused key, a missing project or a wrong answer are not.
 */
export class KoboError extends Error {
  constructor(public code: SyncErrorCode, public http: number | null = null) {
    super(code);
    this.name = "KoboError";
  }
}

export type KoboOptions = {
  baseUrl: string;
  token: string;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  timeoutMs?: number;
  /** Waits before each retry (ms). Default 2 s, 5 s, 15 s. */
  backoff?: number[];
};

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export type KoboPage = { count: number; next: string | null; results: Record<string, unknown>[] };

export function createKoboClient(o: KoboOptions) {
  const doFetch = o.fetch ?? fetch;
  const sleep = o.sleep ?? defaultSleep;
  const backoff = o.backoff ?? [2_000, 5_000, 15_000];
  const base = o.baseUrl.replace(/\/+$/, "");
  if (!o.token) throw new KoboError("KOBO_NOT_CONFIGURED");

  async function get(path: string, params: Record<string, string> = {}): Promise<unknown> {
    const url = `${base}${path}?${new URLSearchParams({ format: "json", ...params })}`;
    let last: KoboError = new KoboError("UNKNOWN");
    for (let attempt = 0; attempt <= backoff.length; attempt++) {
      let res: Response;
      try {
        res = await doFetch(url, {
          headers: { Authorization: `Token ${o.token}`, Accept: "application/json" },
          signal: AbortSignal.timeout(o.timeoutMs ?? 30_000),
          cache: "no-store",
        });
      } catch (e) {
        const name = e instanceof Error ? e.name : "";
        last = new KoboError(name === "TimeoutError" || name === "AbortError" ? "KOBO_TIMEOUT" : "KOBO_NETWORK");
        if (attempt < backoff.length) await sleep(backoff[attempt]);
        continue;
      }
      if (res.ok) {
        try {
          return await res.json();
        } catch {
          throw new KoboError("KOBO_BAD_RESPONSE", res.status);
        }
      }
      if (res.status === 401 || res.status === 403) throw new KoboError("KOBO_AUTH", res.status);
      if (res.status === 404) throw new KoboError("KOBO_NOT_FOUND", res.status);
      if (res.status === 429 || res.status >= 500) {
        last = new KoboError(res.status === 429 ? "KOBO_RATE_LIMIT" : "KOBO_SERVER", res.status);
        if (attempt < backoff.length) {
          const after = Number(res.headers.get("retry-after"));
          await sleep(Number.isFinite(after) && after > 0 ? Math.min(after, 60) * 1000 : backoff[attempt]);
        }
        continue;
      }
      throw new KoboError("KOBO_BAD_RESPONSE", res.status);
    }
    throw last;
  }

  function page(value: unknown): KoboPage {
    const v = value as Partial<KoboPage> | null;
    if (!v || typeof v !== "object" || !Array.isArray(v.results)) throw new KoboError("KOBO_BAD_RESPONSE");
    return {
      count: typeof v.count === "number" ? v.count : v.results.length,
      next: typeof v.next === "string" && v.next ? v.next : null,
      results: v.results.filter((r): r is Record<string, unknown> => !!r && typeof r === "object" && !Array.isArray(r)),
    };
  }

  const assetPath = (uid: string) => `/api/v2/assets/${encodeURIComponent(uid)}/`;

  return {
    /** The project: name, deployed version and its form design. */
    async asset(uid: string) {
      const a = (await get(assetPath(uid))) as Record<string, unknown> | null;
      if (!a || typeof a !== "object") throw new KoboError("KOBO_BAD_RESPONSE");
      return {
        name: typeof a.name === "string" ? a.name : null,
        version: typeof a.deployed_version_id === "string" ? a.deployed_version_id : typeof a.version_id === "string" ? a.version_id : null,
        deployedAt: typeof a.date_deployed === "string" ? a.date_deployed : null,
        content: a.content && typeof a.content === "object" ? (a.content as Record<string, unknown>) : null,
      };
    },
    /** An older form version (the one a submission was made with). Null when Kobo no longer has it. */
    async version(uid: string, version: string) {
      try {
        const v = (await get(`${assetPath(uid)}versions/${encodeURIComponent(version)}/`)) as Record<string, unknown> | null;
        if (!v || typeof v !== "object" || !v.content || typeof v.content !== "object") return null;
        return { content: v.content as Record<string, unknown>, deployedAt: typeof v.date_deployed === "string" ? v.date_deployed : null };
      } catch (e) {
        if (e instanceof KoboError && e.code === "KOBO_NOT_FOUND") return null;
        throw e;
      }
    },
    /** One page of submissions. */
    async data(uid: string, params: Record<string, string>) {
      return page(await get(`${assetPath(uid)}data/`, params));
    },
  };
}

export type KoboClient = ReturnType<typeof createKoboClient>;
