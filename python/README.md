# SyncSo Python SDK

Live events and things to do — searched, curated, and recommended — from the
[SyncSo API](https://syncso.com/partner-api).

```bash
pip install syncso
```

```bash
export SYNCSO_API_KEY=rtdb_live_...   # create one at https://syncso.com/console
```

```python
from syncso import SyncSo

syncso = SyncSo()

r = syncso.search(
    query="live jazz",
    location={"city": "New York"},
    time_windows=[{"start": "2027-01-13T19:00", "end": "2027-01-13T23:59"}],
)
for e in r["experiences"]:
    print(e["title"], e["time"]["next_start"], e["booking"]["primary_link"])
```

Python 3.9+. One dependency, `httpx`.

## The three endpoints

**Search** — a query, a place, a time; ranked. 1 credit per 50 results.
Leave `query` out to browse by place and time alone.

```python
syncso.search(
    query="stand-up comedy",
    location={"point": {"lat": 40.7233, "lng": -74.003, "radius_km": 5}},
    requirements=["seating:seated", "price_max:40"],
)
```

By default (`detail` is `"basic"`) a result carries its title, summary, time,
place, price and links. With `"full"` it also carries images, coordinates, the
event page's own details and detailed host descriptions, for 1 credit per 20
results:

```python
syncso.search(query="live jazz", location={"city": "New York"}, detail="full")
```

**Picked** (`featured()`) — our picks for a place and time, no query. On every
plan, free included; 1 credit per 10 results.

```python
syncso.featured(location={"city": "New York"}, sort="time", limit=20)

# With `categories`: everything in those categories, our picks first. Same price.
syncso.featured(location={"city": "New York"}, categories=["Comedy", "Music"])
```

**Local Life Intelligence** — what someone wants, in their own words,
answered ranked; ask for `reasons` and each result says why it fits.

```python
answer = syncso.intelligence(
    "Six friends, a birthday this weekend. Two are vegan, one uses a "
    "wheelchair. Somewhere we can sit and talk. Under $60 a head.",
    place="Lower East Side",
    reasons=True,
)
print(answer["understood"])               # show this first
for row in answer["results"]:             # in this order
    print(row["title"], row.get("price_label") or "", "—", row.get("reason"))
```

Put everything you know in the message — an allergy, a wheelchair, a dislike.
`effort` sets how many results: `"low"` (the default) up to 100, `"high"` up to
200. `detail` sets what each carries: `"full"` adds images, coordinates, page
details and detailed host descriptions. From 2–3 credits at low and 2–5 at high
in `"basic"` (the default), 2–6 and 2–11 in `"full"`. `reasons=True` adds 2 credits
per 50 and a few seconds.

Stream it to show each result as it is decided:

```python
for ev in syncso.intelligence_stream("Comedy tonight in the East Village"):
    if ev["event"] == "understood":
        print(ev["data"]["text"])
    elif ev["event"] == "result":
        print(ev["data"]["item"]["title"])
```

## Also

```python
syncso.meta()                    # cities, and the requirement tags Search takes
syncso.catalog()                 # how many experiences each city holds
syncso.usage()                   # this month's requests and credits
```

Every result's cost is in `meta.credits_charged`. Page with the previous
answer's `meta.next_cursor` (`next_cursor` on Intelligence) and everything
else unchanged.

## Async

```python
from syncso import AsyncSyncSo

async with AsyncSyncSo() as syncso:
    r = await syncso.search(query="pottery class", location={"city": "New York"})
    async for ev in syncso.intelligence_stream("Something to do after 10pm"):
        ...
```

## Errors and retries

```python
from syncso import SyncSoError

try:
    syncso.featured(location={"city": "New York"})
except SyncSoError as e:
    e.status       # 402
    e.code         # "insufficient_credits"
    e.request_id   # quote this to support
```

Rate limits (`429 rate_limited`), a busy catalogue (`503`), server errors and
dropped connections are retried twice, waiting as long as the API asks.
Quota, credit and validation errors are not. Set `max_retries=` and
`timeout=` on the client to change that. A request that never gets an
answer raises `SyncSoConnectionError`.

## Three things that trip people up

- **Times are local to the city, with no offset.** `"2027-01-13T19:00"`, never
  `datetime.utcnow().isoformat()` — a `Z` is rejected. Response times are
  wall-clock at the venue too.
- **A blank `query` is a `422`.** To browse, leave `query` out.
- **Unknown fields are rejected**, so a misspelt keyword fails instead of
  silently widening the search.

[Every field, in the API docs →](https://syncso.com/partner-api)
