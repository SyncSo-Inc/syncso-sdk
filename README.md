# SyncSo SDKs

Official clients for the [SyncSo API](https://syncso.com/partner-api): live
events and things to do across New York and the San Francisco Bay Area —
searched, curated, and recommended with a reason for each.

| Language | Install | Source |
|---|---|---|
| TypeScript / JavaScript | `npm install @syncso/sdk` | [`typescript/`](typescript/) |
| Python | `pip install syncso` | [`python/`](python/) |

Create a key in the [API console](https://syncso.com/console), then:

```ts
import SyncSo from "@syncso/sdk";
const { experiences } = await new SyncSo().search({ query: "live jazz", location: { city: "New York" } });
```

```python
from syncso import SyncSo
experiences = SyncSo().search(query="live jazz", location={"city": "New York"})["experiences"]
```

Building an AI agent? You may not need an SDK at all: point any MCP client at
our servers — setup is on the console's Get started page.

A full example app is in
[syncso-api-starter](https://github.com/SyncSo-Inc/syncso-api-starter).
