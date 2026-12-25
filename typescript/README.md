# SyncSo TypeScript SDK

Live events and things to do — searched, curated, and recommended — from the
[SyncSo API](https://syncso.com/partner-api).

```bash
npm install @syncso/sdk
```

```bash
export SYNCSO_API_KEY=rtdb_live_...   # create one at https://syncso.com/console
```

```ts
import SyncSo from "@syncso/sdk";

const syncso = new SyncSo();

const { experiences } = await syncso.search({
  query: "live jazz",
  location: { city: "New York" },
  time_windows: [{ start: "2027-01-13T19:00", end: "2027-01-13T23:59" }],
});
for (const e of experiences) console.log(e.title, e.time.next_start, e.booking.primary_link);
```

Node 18+, Bun, Deno and edge runtimes. No dependencies. Keep the key on your
server — never ship it to a browser.

## The three endpoints

**Search** — a query, a place, a time; ranked. 1 credit per 50 results.
Leave `query` out to browse by place and time alone.

```ts
await syncso.search({
  query: "stand-up comedy",
  location: { point: { lat: 40.7233, lng: -74.003, radius_km: 5 } },
  requirements: ["seating:seated", "price_max:40"],
});
```

By default (`detail` is `"basic"`) a result carries its title, summary, time,
place, price and links. With `"full"` it also carries images, coordinates, the
event page's own details and detailed host descriptions, for 1 credit per 20
results:

```ts
await syncso.search({ query: "live jazz", location: { city: "New York" }, detail: "full" });
```

**Picked** (`featured()`) — our picks for a place and time, no query. On every
plan, free included; 1 credit per 10 results.

```ts
await syncso.featured({ location: { city: "New York" }, sort: "time", limit: 20 });

// With `categories`: everything in those categories, our picks first. Same price.
await syncso.featured({ location: { city: "New York" }, categories: ["Comedy", "Music"] });
```

**Local Life Intelligence** — what someone wants, in their own words,
answered ranked; ask for `reasons` and each result says why it fits.

```ts
const answer = await syncso.intelligence({
  message:
    "Six friends, a birthday this weekend. Two are vegan, one uses a " +
    "wheelchair. Somewhere we can sit and talk. Under $60 a head.",
  place: "Lower East Side",
  reasons: true,
});
console.log(answer.understood);            // show this first
for (const row of answer.results) {        // in this order
  console.log(row.title, row.price_label ?? "", "—", row.reason);
}
```

Put everything you know in `message` — an allergy, a wheelchair, a dislike.
`effort` sets how many results: `"low"` (the default) up to 100, `"high"` up to
200. `detail` sets what each carries: `"full"` adds images, coordinates, page
details and detailed host descriptions. From 2–3 credits at low and 2–5 at high
in `"basic"` (the default), 2–6 and 2–11 in `"full"`. `reasons: true` adds 2 credits
per 50 and a few seconds.

Stream it to show each result as it is decided:

```ts
for await (const ev of syncso.intelligenceStream({ message: "Comedy tonight in the East Village" })) {
  if (ev.event === "understood") console.log(ev.data.text);
  if (ev.event === "result") console.log(ev.data.item.title);
}
```

## Also

```ts
await syncso.meta();                    // cities, and the requirement tags Search takes
await syncso.catalog();                 // how many experiences each city holds
await syncso.usage();                   // this month's requests and credits
```

Every answer's cost is in `meta.credits_charged`. Page with the previous
answer's `meta.next_cursor` (`next_cursor` on Intelligence) and everything
else unchanged.

## Errors and retries

```ts
import { SyncSoError } from "@syncso/sdk";

try {
  await syncso.featured({ location: { city: "New York" } });
} catch (err) {
  if (err instanceof SyncSoError) {
    err.status;     // 402
    err.code;       // "insufficient_credits"
    err.requestId;  // quote this to support
  }
}
```

Rate limits (`429 rate_limited`), a busy catalogue (`503`), server errors and
dropped connections are retried twice, waiting as long as the API asks.
Quota, credit and validation errors are not. Pass `maxRetries` and `timeout`
to the constructor to change that. A request that never gets an answer
throws `SyncSoConnectionError`.

## Three things that trip people up

- **Times are local to the city, with no offset.** `"2027-01-13T19:00"`, never
  `toISOString()` — a trailing `Z` is rejected. Response times are wall-clock
  at the venue too: don't put them in a `Date`.
- **A blank `query` is a `422`.** To browse, leave `query` out.
- **Unknown fields are rejected**, so a typo fails instead of silently
  widening the search. The request types catch most of them first.

[Every field, in the API docs →](https://syncso.com/partner-api)
