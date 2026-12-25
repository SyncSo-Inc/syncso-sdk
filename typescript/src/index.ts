/**
 * SyncSo API client for TypeScript and JavaScript.
 *
 *   import SyncSo from "@syncso/sdk";
 *   const syncso = new SyncSo();               // reads SYNCSO_API_KEY
 *   const { experiences } = await syncso.search({ query: "live jazz", location: { city: "New York" } });
 *
 * No dependencies: it uses the fetch built into Node 18+, Bun, Deno and
 * edge runtimes. Keep the key on your server — never ship it to a browser.
 */

export * from "./types.js";
import type {
  AskRequest,
  AskResponse,
  AskStreamEvent,
  CatalogResponse,
  Experience,
  ExperiencesResponse,
  FeaturedRequest,
  LookupOptions,
  MetaResponse,
  SearchRequest,
  SearchResponse,
  UsageResponse,
} from "./types.js";

export const VERSION = "0.5.0";
const DEFAULT_BASE_URL = "https://api.syncso.com/v1";

export interface ClientOptions {
  /** Defaults to the SYNCSO_API_KEY environment variable. */
  apiKey?: string;
  /** Defaults to SYNCSO_BASE_URL, then https://api.syncso.com/v1. */
  baseURL?: string;
  /**
   * Per-request timeout in milliseconds. Default 60s, and 120s for
   * `intelligence()`, which reads the whole catalogue: about 4–7s, a few more with reasons.
   */
  timeout?: number;
  /**
   * How many times to retry a request the API says is worth retrying
   * (rate limited, catalogue busy, a server error, a dropped connection).
   * Default 2. Quota, credit and validation errors are never retried.
   */
  maxRetries?: number;
  /** Your own fetch, for tests or a custom agent. */
  fetch?: typeof fetch;
}

/** Every non-2xx answer, with the fields from the API's error envelope. */
export class SyncSoError extends Error {
  readonly status: number;
  /** "rate_limited", "forbidden_tier", "invalid_request" … see the API docs §11. */
  readonly code: string;
  /** Quote this to support about a specific call. */
  readonly requestId: string | null;
  /** Seconds the API asked you to wait, when it said a retry is worth it. */
  readonly retryAfter: number | null;

  constructor(status: number, code: string, message: string, requestId: string | null, retryAfter: number | null) {
    super(message);
    this.name = "SyncSoError";
    this.status = status;
    this.code = code;
    this.requestId = requestId;
    this.retryAfter = retryAfter;
  }
}

/** The request never got an answer: network down, DNS, or the timeout. */
export class SyncSoConnectionError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "SyncSoConnectionError";
  }
}

const env = (name: string): string | undefined =>
  // Deno and edge runtimes may not have `process`.
  typeof process !== "undefined" ? process.env?.[name] : undefined;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class SyncSo {
  readonly baseURL: string;
  private readonly apiKey: string;
  private readonly timeout: number | undefined;
  private readonly maxRetries: number;
  private readonly fetchImpl: typeof fetch;

  constructor(options: ClientOptions = {}) {
    const apiKey = options.apiKey ?? env("SYNCSO_API_KEY");
    if (!apiKey) {
      throw new Error(
        "No SyncSo API key. Pass { apiKey } or set SYNCSO_API_KEY. Create one at https://syncso.com/console",
      );
    }
    this.apiKey = apiKey;
    this.baseURL = (options.baseURL ?? env("SYNCSO_BASE_URL") ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
    this.timeout = options.timeout;
    this.maxRetries = options.maxRetries ?? 2;
    this.fetchImpl = options.fetch ?? globalThis.fetch.bind(globalThis);
  }

  /** Events and things to do for a query, place and time, ranked. 1 credit per 50 results, or per 20 with `detail: "full"`. */
  search(body: SearchRequest): Promise<SearchResponse> {
    return this.request("POST", "/search", body);
  }

  /** Curated picks for a place and time, no query. On every plan. */
  featured(body: FeaturedRequest): Promise<SearchResponse> {
    return this.request("POST", "/featured", body);
  }

  /**
   * Local Life Intelligence: what someone wants, in a sentence, answered
   * ranked. `effort` sets how many results, `detail` what each carries, and
   * `reasons: true` adds a sentence on why each fits. Send the whole ask as one
   * `message`, and show the results in the order they come back.
   */
  intelligence(body: AskRequest): Promise<AskResponse> {
    return this.request("POST", "/intelligence", body, 120_000);
  }

  /**
   * The same answer as `intelligence()`, as it is decided: the opening line
   * first, then each result in rank order. Show each one as it arrives.
   *
   *   for await (const ev of syncso.intelligenceStream({ message })) {
   *     if (ev.event === "understood") show(ev.data.text);
   *     if (ev.event === "result") add(ev.data.item);
   *   }
   *
   * An `error` event part-way through is thrown as a SyncSoError.
   */
  async *intelligenceStream(body: AskRequest): AsyncGenerator<AskStreamEvent> {
    const res = await this.send("POST", "/intelligence/stream", body, 120_000, "text/event-stream");
    if (!res.body) throw new SyncSoConnectionError("The stream closed before it started.");
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += value;
      let cut: number;
      while ((cut = buffer.search(/\r?\n\r?\n/)) !== -1) {
        const block = buffer.slice(0, cut);
        buffer = buffer.slice(cut).replace(/^\r?\n\r?\n/, "");
        const ev = parseEvent(block);
        if (!ev) continue;
        if (ev.event === "error") {
          const err = (ev.data as { error?: { code?: string; message?: string; request_id?: string } }).error ?? {};
          throw new SyncSoError(200, err.code ?? "unknown", err.message ?? "The stream failed.", err.request_id ?? null, null);
        }
        yield ev as AskStreamEvent;
      }
    }
  }

  /** One experience by id, with every field. Free. */
  experience(id: string, options: LookupOptions = {}): Promise<Experience & { request_id: string }> {
    return this.request("GET", `/experiences/${encodeURIComponent(id)}${query(options)}`);
  }

  /** Up to 20 experiences by id, in the order asked. Unknown ids come back in `not_found`. Free. */
  experiences(ids: string[], options: LookupOptions = {}): Promise<ExperiencesResponse> {
    return this.request("GET", `/experiences${query({ ids: ids.join(","), ...options })}`);
  }

  /** Supported cities and the vocabularies (categories, types, requirement tags). */
  meta(): Promise<MetaResponse> {
    return this.request("GET", "/meta");
  }

  /** How many experiences each city holds right now. */
  catalog(): Promise<CatalogResponse> {
    return this.request("GET", "/catalog");
  }

  /** Month-to-date requests and credits, and the limits on this key. */
  usage(): Promise<UsageResponse> {
    return this.request("GET", "/usage");
  }

  // ── transport ─────────────────────────────────────────────────────────────

  private async request<T>(method: "GET" | "POST", path: string, body?: unknown, slowTimeout?: number): Promise<T> {
    const res = await this.send(method, path, body, slowTimeout, "application/json");
    try {
      return (await res.json()) as T;
    } catch (cause) {
      throw new SyncSoConnectionError(`The API answered ${res.status} with a body that is not JSON.`, { cause });
    }
  }

  private async send(method: string, path: string, body: unknown, slowTimeout: number | undefined, accept: string): Promise<Response> {
    const timeout = this.timeout ?? slowTimeout ?? 60_000;
    for (let attempt = 0; ; attempt++) {
      let res: Response;
      try {
        res = await this.fetchImpl(`${this.baseURL}${path}`, {
          method,
          headers: {
            Authorization: `Bearer ${this.apiKey}`,
            Accept: accept,
            "User-Agent": `syncso-typescript/${VERSION}`,
            ...(body === undefined ? {} : { "Content-Type": "application/json" }),
          },
          body: body === undefined ? undefined : JSON.stringify(body),
          signal: AbortSignal.timeout(timeout),
        });
      } catch (cause) {
        if (attempt < this.maxRetries) {
          await sleep(backoff(attempt));
          continue;
        }
        const timedOut = cause instanceof Error && cause.name === "TimeoutError";
        throw new SyncSoConnectionError(timedOut ? `No answer within ${timeout / 1000}s.` : "Could not reach the SyncSo API.", { cause });
      }
      if (res.ok) return res;

      const err = await readError(res);
      if (attempt < this.maxRetries && retryable(res.status, err)) {
        await sleep(err.retryAfter !== null ? err.retryAfter * 1000 : backoff(attempt));
        continue;
      }
      throw err;
    }
  }
}

export default SyncSo;

// ── helpers ─────────────────────────────────────────────────────────────────

async function readError(res: Response): Promise<SyncSoError> {
  const headerId = res.headers.get("x-request-id");
  const headerRetry = Number(res.headers.get("retry-after"));
  let code = "unknown";
  let message = `The API answered ${res.status}.`;
  let requestId = headerId;
  let retryAfter: number | null = Number.isFinite(headerRetry) && headerRetry > 0 ? headerRetry : null;
  try {
    const j = (await res.json()) as { error?: { code?: string; message?: string; request_id?: string }; retry_after_s?: number };
    if (j.error?.code) code = j.error.code;
    if (j.error?.message) message = j.error.message;
    requestId = j.error?.request_id ?? requestId;
    if (typeof j.retry_after_s === "number") retryAfter = j.retry_after_s;
  } catch {
    // A body that is not JSON is a proxy or transport error: keep the status.
    code = res.status >= 500 ? "transport" : code;
  }
  return new SyncSoError(res.status, code, message, requestId, retryAfter);
}

/** What the docs say to retry: a wait the API asked for, and server or transport errors. */
function retryable(status: number, err: SyncSoError): boolean {
  if (err.retryAfter !== null) return true; // rate_limited, catalogue_busy
  if (err.code === "quota_exceeded" || err.code === "insufficient_credits") return false;
  return status >= 500;
}

const backoff = (attempt: number) => Math.min(8000, 500 * 2 ** attempt) * (0.75 + Math.random() * 0.5);

function query(params: { [key: string]: string | number | boolean | undefined }): string {
  const q = Object.entries(params)
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
    .join("&");
  return q ? `?${q}` : "";
}

function parseEvent(block: string): { event: string; data: unknown } | null {
  let event = "message";
  const data: string[] = [];
  for (const line of block.split(/\r?\n/)) {
    if (line.startsWith(":")) continue;
    const i = line.indexOf(":");
    const field = i === -1 ? line : line.slice(0, i);
    const value = i === -1 ? "" : line.slice(i + 1).replace(/^ /, "");
    if (field === "event") event = value;
    if (field === "data") data.push(value);
  }
  if (!data.length) return null;
  const raw = data.join("\n");
  try {
    return { event, data: JSON.parse(raw) };
  } catch {
    return { event, data: raw };
  }
}
