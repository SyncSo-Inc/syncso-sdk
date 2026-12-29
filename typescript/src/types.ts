/*
 * Request and response shapes. Requests are typed field by field, because the
 * API rejects any field it does not know. Responses type the fields most
 * integrations read and keep the rest open: the full list is in the API docs,
 * https://syncso.com/partner-api
 */

// ── Requests ────────────────────────────────────────────────────────────────

/** Exactly one of `city` or `point`. */
export type Location =
  | {
      /** "New York", "San Francisco"; aliases like "NYC" and "SF" work. */
      city: string;
      /**
       * A neighborhood or borough inside `city`, e.g. "Williamsburg". A
       * neighborhood search also covers 5 miles around it: each result's
       * `location.in_area` says whether it is in the neighborhood itself.
       */
      area_text?: string;
      point?: never;
    }
  | {
      /** A circle. radius_km 0.1–50. Results carry `distance_mi`. */
      point: { lat: number; lng: number; radius_km: number };
      city?: never;
      area_text?: never;
    };

/**
 * Local wall-clock time at the place, no offset: "2026-09-05T19:00".
 * Never `toISOString()` — a trailing Z is rejected.
 */
export type LocalDateTime = string;

export interface TimeWindow {
  /** When they can arrive. The window covers the day this names. */
  start: LocalDateTime;
  /** A deadline: events that must be over by then. Leave it out for "that evening". */
  end?: LocalDateTime;
  /** The hours they are free that day, without a deadline. */
  until?: LocalDateTime;
  /** Repeat the window on every day up to this date, e.g. "2026-09-06". */
  through?: string;
}

export interface MediaOptions {
  /** 0–10, default 3. */
  images_per_result?: number;
  /** false for photographs only. */
  include_ai_generated?: boolean;
}

export interface SearchRequest {
  /** Leave it out to browse by place and time alone. A blank string is rejected. */
  query?: string;
  location: Location;
  /** Up to 50 windows. */
  time_windows?: TimeWindow[];
  /**
   * How much each result carries, and so what it costs; see `Detail`.
   * Default "basic". Keep it the same on every page of a cursor.
   */
  detail?: Detail;
  /** 1–200. Default 50, or 20 with `detail: "full"`. */
  limit?: number;
  /** `meta.next_cursor` from the previous page, everything else unchanged. */
  cursor?: string;
  ranking?: { prefer_popularity?: boolean; prefer_credibility?: boolean; prefer_uniqueness?: boolean };
  /** With `detail: "full"`: how many images each result carries. */
  media?: MediaOptions;
  /** Tag ids from `meta().requirement_tags`, e.g. ["seating:seated", "price_max:40"]. Each is a must. */
  requirements?: string[];
  /**
   * Extra fields on each result, at no extra credit: "tags" adds tags and
   * vibe_tags, "audience_fit" who it is for. "information" and "hosts" come
   * with `detail: "full"`, and are refused on a "basic" request.
   */
  include?: Includable[];
  /** Older form of two requirements; prefer `requirements`. */
  filters?: { experiences: { is_free?: boolean; environment_types?: Array<"indoor" | "outdoor" | "mixed"> } };
}

/**
 * How much a Search result carries. "basic" (the default): title, summary,
 * time, place, price and links, 1 credit per 50 results. "full" adds images,
 * `lat`/`lng`, `information` (the event page's own sections) and `hosts` (who
 * is behind it, with a detailed description of each), 1 credit per 20. A field
 * "basic" leaves out is absent, not null.
 */
export type Detail = "basic" | "full";

/** Fields a result leaves out unless asked for. */
export type Includable = "tags" | "information" | "hosts" | "audience_fit";

/**
 * How many results a Local Life Intelligence answer may carry: "low" (the
 * default) up to 100, "high" up to 200. Charged for the results that
 * come back, not for the setting: from 2–3 credits at low and 2–5 at high with
 * `detail: "basic"`, 2–6 and 2–11 with "full". "medium" (150) still works.
 */
export type Effort = "low" | "medium" | "high";

export interface FeaturedRequest {
  location: Location;
  time_windows?: TimeWindow[];
  /** 1–200, default 20. */
  limit?: number;
  cursor?: string;
  /** "score" (default): strongest first. "time": soonest first. */
  sort?: "score" | "time";
  /**
   * One to five names from `/meta` `categories`. Left out: the featured pool.
   * Sent: every experience filed under any of them, featured ones first.
   */
  categories?: string[];
  media?: MediaOptions;
}

export interface AskRequest {
  /**
   * What they want, as they would say it, 1–700 characters. Put everything
   * in — who they are with, budget, a wheelchair, an allergy, a dislike.
   */
  message: string;
  /** A neighborhood, landmark, address or transit line. Use one way of saying where. */
  place?: string;
  /** Their position, for "near me". Send both. */
  lat?: number;
  lng?: number;
  /** How far they will go. Default 3 from a point, 5 from an area. */
  radius_mi?: number;
  /** Windows you have already resolved, local time. Beats any time in `message`. */
  when?: Array<{ start: LocalDateTime; end?: LocalDateTime; until?: LocalDateTime }>;
  /** What is true of them across visits. Reorders; never narrows. */
  context?: {
    interests?: string[];
    preferences?: Array<{ dim: string; value: string; weight?: 1 | 2 | 3 }>;
  };
  /** How many results the answer may carry; see `Effort`. Default "low". */
  effort?: Effort;
  /**
   * What each result carries, and so its price. "basic" (default): 1 credit
   * per 50 results. "full": 1 per 20, with images, coordinates, page details
   * and detailed host descriptions. Either way, 1 more for the choosing.
   */
  detail?: Detail;
  /** Leave it out: as many as the ask has answers, never fewer than 50, never more than `effort` carries. */
  limit?: number;
  /**
   * true: a `reason` on every result that answers the ask, 2 credits per 50
   * and a few seconds more. Left out: none.
   */
  reasons?: boolean;
  /** false leaves `link` off every result. The price is the same. */
  links?: boolean;
  /** false leaves `images` off a "full" answer. true is refused on a "basic" one. */
  images?: boolean;
  include?: Includable[];
  cursor?: string;
}

export type LookupOptions = {
  /** 0–10, default 3. */
  images?: number;
  include_ai?: boolean;
};

// ── Responses ───────────────────────────────────────────────────────────────

export interface Image {
  url: string;
  /** "cover" is the one to lead with. */
  role?: string | null;
  is_ai_generated?: boolean;
  /** Some image URLs expire: fetch them, don't store them. */
  expires_at?: string | null;
  [key: string]: unknown;
}

export interface Place {
  name: string | null;
  address: string | null;
  neighborhood: string | null;
  borough?: string | null;
  city?: string | null;
  /** On Search, with `detail: "full"`. */
  lat?: number | null;
  lng?: number | null;
  /**
   * On a Search that sent `area_text` naming a neighborhood or borough: true
   * when the place is inside that area's boundary, false when it is near it.
   * Absent on every other search.
   */
  in_area?: boolean;
  [key: string]: unknown;
}

export interface Experience {
  id: string;
  title: string;
  summary: string | null;
  category: string | null;
  /** Every category it is filed under, `category` first: one name for most, two for some. */
  categories?: string[];
  experience_type: string | null;
  time: {
    /** Wall-clock time at the venue, "2026-09-05T21:30:00", or a date alone. */
    next_start: string | null;
    next_end: string | null;
    timezone: string | null;
    /** A run already open: say "on now, through …". */
    ongoing?: boolean;
    /**
     * `links`: the occurrence's one or two pages. The event's official page
     * first; when that page does not show this occurrence, a page that does.
     * Until 2026-12-15 each occurrence carried one `link` instead.
     */
    matched_timeslots: Array<{ start: string; end: string | null; links?: string[] }>;
    [key: string]: unknown;
  };
  location: Place | null;
  distance_mi?: number | null;
  price: { min: number | null; max: number | null; currency: string | null; is_free: boolean | null } | null;
  /** `links`: only on an experience with a single occurrence, that occurrence's one or two pages. */
  booking: { primary_link: string | null; links?: string[]; registration_required?: string | null; [key: string]: unknown };
  /** On Search, with `detail: "full"`. */
  media?: { images: Image[] } | null;
  matched_requirements?: string[];
  [key: string]: unknown;
}

export interface SearchResponse {
  experiences: Experience[];
  meta: {
    /** Credits this call cost. */
    credits_charged: number;
    /** On Search: what each result carries. */
    detail?: Detail;
    /** Pass as `cursor` for the next page; null on the last. */
    next_cursor?: string | null;
    /** How the request was read. Check `area_scope` before saying "in Williamsburg". */
    normalized?: Record<string, unknown>;
    /**
     * On a Search that sent `area_text` naming a neighborhood or borough: how
     * many results on this page are in that area and how many are near it.
     * They are not grouped; the order is by relevance.
     */
    area_results?: { in_area: number; nearby: number };
    /** True when the place is outside the cities we cover; `coverage.message` says so. */
    out_of_area?: boolean;
    coverage?: { cities: string[]; message: string };
    latency_ms?: number;
    [key: string]: unknown;
  };
  request_id: string;
  [key: string]: unknown;
}

export interface AskResult {
  id: string;
  title: string;
  /** true when it answers the ask; false when it is only near it. Recommend the first group. */
  fits?: boolean;
  /** One sentence to the end user, safe to show as is. Present with `reasons: true`, on results that answer the ask. */
  reason?: string | null;
  start: string | null;
  end: string | null;
  timezone?: string | null;
  ongoing?: boolean;
  /** `links`: the occurrence's one or two pages, the official page first. `links` is absent with `links: false`. */
  matched_timeslots?: Array<{ start: string; end: string | null; links?: string[] }>;
  location: Place | null;
  distance_mi?: number | null;
  /** The price, ready to show: "Free", "$25", "$10–$40", "From $25", "Up to $40". Null when unknown. */
  price_label?: string | null;
  link?: string | null;
  /** With `detail: "full"`. The cover first. */
  images?: string[];
  summary: string | null;
  [key: string]: unknown;
}

export interface AskResponse {
  /** The opening line — show it first. */
  understood: string | null;
  total_in_range: number;
  /** Ranked. Show them in this order. */
  results: AskResult[];
  /** Each inference the ask left open, in a sentence. Show them. */
  assumptions: string[];
  window: Record<string, unknown>;
  place: Record<string, unknown>;
  /** We need to know where: ask the person, then send one place. */
  needs_place?: boolean;
  out_of_area?: boolean;
  /** Nothing in range really fits: say so. */
  thin_answer?: boolean;
  /** Subjects the ask named that nothing in range answered. Say which part has no answer. */
  unanswered_topics?: string[];
  next_cursor?: string | null;
  meta: {
    credits_charged: number;
    effort?: Effort;
    /** Which row was answered. */
    detail?: Detail;
    results_delivered?: number;
    /** How many results answer the ask in all. */
    results_fitting?: number;
    elapsed_ms?: number;
    [key: string]: unknown;
  };
  request_id: string;
  [key: string]: unknown;
}

export type AskStreamEvent =
  | { event: "meta"; data: { request_id: string; stream_version?: number } }
  | { event: "stage"; data: { name: "reading" | "placing" | "searching" | "ranking" | "choosing" | string } }
  | { event: "understood"; data: { text: string } }
  | { event: "result"; data: { rank: number; item: AskResult } }
  | { event: "result_patch"; data: { id: string; reason: string } }
  | { event: "done"; data: Omit<AskResponse, "results"> };

export interface ExperiencesResponse {
  experiences: Experience[];
  not_found: string[];
  meta: { credits_charged: number };
  request_id: string;
}

export interface MetaResponse {
  cities: Array<{ name: string; [key: string]: unknown }>;
  requirement_tags?: unknown;
  [key: string]: unknown;
}

export type CatalogResponse = Record<string, unknown>;

export interface UsageResponse {
  month: string;
  requests: Record<string, number>;
  credits: { balance: number; used_this_month: Record<string, number>; [key: string]: unknown };
  [key: string]: unknown;
}
