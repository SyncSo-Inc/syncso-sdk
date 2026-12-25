"""The SyncSo API client, sync and async.

    from syncso import SyncSo
    syncso = SyncSo()                       # reads SYNCSO_API_KEY
    r = syncso.search(query="live jazz", location={"city": "New York"})

Keyword arguments are the API's own field names, sent as they are: the API
rejects a field it does not know, so a typo fails loudly instead of quietly
widening a search.
"""

from __future__ import annotations

import asyncio
import json
import os
import random
import time
from typing import Any, AsyncIterator, Dict, Iterator, List, Optional, Sequence

import httpx

from ._errors import SyncSoConnectionError, SyncSoError
from ._version import __version__

DEFAULT_BASE_URL = "https://api.syncso.com/v1"
# Local Life Intelligence reads the whole catalogue: about 4-7 s, a few more with reasons.
SLOW_TIMEOUT = 120.0
DEFAULT_TIMEOUT = 60.0

_NO_RETRY_CODES = {"quota_exceeded", "insufficient_credits"}


def _body(fields: Dict[str, Any]) -> Dict[str, Any]:
    return {k: v for k, v in fields.items() if v is not None}


def _backoff(attempt: int) -> float:
    return min(8.0, 0.5 * 2**attempt) * (0.75 + random.random() * 0.5)


def _error(res: httpx.Response) -> SyncSoError:
    request_id = res.headers.get("x-request-id")
    retry_after: Optional[float] = None
    try:
        header = float(res.headers.get("retry-after", ""))
        retry_after = header if header > 0 else None
    except ValueError:
        pass
    code, message = "unknown", f"The API answered {res.status_code}."
    try:
        payload = res.json()
        err = payload.get("error") or {}
        code = err.get("code") or code
        message = err.get("message") or message
        request_id = err.get("request_id") or request_id
        if isinstance(payload.get("retry_after_s"), (int, float)):
            retry_after = float(payload["retry_after_s"])
    except (ValueError, AttributeError):
        # Not JSON: a proxy or transport error. Keep the status.
        if res.status_code >= 500:
            code = "transport"
    return SyncSoError(res.status_code, code, message, request_id, retry_after)


def _retryable(err: SyncSoError) -> bool:
    if err.retry_after is not None:  # rate_limited, catalogue_busy
        return True
    if err.code in _NO_RETRY_CODES:
        return False
    return err.status >= 500


def _sse(lines: Iterator[str]) -> Iterator[Dict[str, Any]]:
    """Server-sent events, as {"event", "data"}; an `error` event is raised."""
    event, data = "message", []
    for line in lines:
        if line == "":
            if data:
                yield _event(event, data)
            event, data = "message", []
            continue
        if line.startswith(":"):
            continue
        field, _, value = line.partition(":")
        value = value[1:] if value.startswith(" ") else value
        if field == "event":
            event = value
        elif field == "data":
            data.append(value)
    if data:
        yield _event(event, data)


def _event(event: str, data: List[str]) -> Dict[str, Any]:
    raw = "\n".join(data)
    try:
        parsed: Any = json.loads(raw)
    except ValueError:
        parsed = raw
    if event == "error":
        err = (parsed.get("error") if isinstance(parsed, dict) else None) or {}
        raise SyncSoError(200, err.get("code", "unknown"), err.get("message", "The stream failed."), err.get("request_id"), None)
    return {"event": event, "data": parsed}


class _Base:
    def __init__(self, api_key: Optional[str], base_url: Optional[str], timeout: Optional[float], max_retries: int) -> None:
        key = api_key or os.environ.get("SYNCSO_API_KEY")
        if not key:
            raise ValueError(
                "No SyncSo API key. Pass api_key=... or set SYNCSO_API_KEY. "
                "Create one at https://syncso.com/console"
            )
        self.base_url = (base_url or os.environ.get("SYNCSO_BASE_URL") or DEFAULT_BASE_URL).rstrip("/")
        self._timeout = timeout
        self.max_retries = max_retries
        self._headers = {
            "Authorization": f"Bearer {key}",
            "User-Agent": f"syncso-python/{__version__}",
        }

    def _t(self, slow: bool) -> float:
        return self._timeout if self._timeout is not None else (SLOW_TIMEOUT if slow else DEFAULT_TIMEOUT)

    @staticmethod
    def _lookup_params(images: Optional[int], include_ai: Optional[bool]) -> Dict[str, Any]:
        params: Dict[str, Any] = {}
        if images is not None:
            params["images"] = images
        if include_ai is not None:
            params["include_ai"] = "true" if include_ai else "false"
        return params


class SyncSo(_Base):
    """Synchronous client. Use it as a context manager, or call `close()`."""

    def __init__(
        self,
        api_key: Optional[str] = None,
        *,
        base_url: Optional[str] = None,
        timeout: Optional[float] = None,
        max_retries: int = 2,
        http_client: Optional[httpx.Client] = None,
    ) -> None:
        super().__init__(api_key, base_url, timeout, max_retries)
        self._http = http_client or httpx.Client()

    def __enter__(self) -> "SyncSo":
        return self

    def __exit__(self, *exc: object) -> None:
        self.close()

    def close(self) -> None:
        self._http.close()

    # ── endpoints ──

    def search(self, *, location: Dict[str, Any], query: Optional[str] = None, **fields: Any) -> Dict[str, Any]:
        """Events and things to do for a query, place and time, ranked. 1 credit per 50 results.

        ``detail="full"`` adds images, coordinates, the event page's details
        and detailed host descriptions to each result: 1 credit per 20
        results, 20 by default.
        Leave `query` out to browse by place and time alone. Other fields:
        time_windows, limit, cursor, ranking, media, requirements, include.
        """
        return self._request("POST", "/search", _body({"query": query, "location": location, **fields}))

    def featured(self, *, location: Dict[str, Any], **fields: Any) -> Dict[str, Any]:
        """Curated picks for a place and time, no query. On every plan.

        With `categories` (one to five names from `/meta`): everything in
        those categories, featured ones first. Other fields: time_windows,
        limit, cursor, sort, media.
        """
        return self._request("POST", "/featured", _body({"location": location, **fields}))

    def intelligence(self, message: str, **fields: Any) -> Dict[str, Any]:
        """Local Life Intelligence: the whole ask as one sentence, answered ranked.

        Show `understood` first and the results in the order they come back.
        Other fields: place, lat, lng, radius_mi, when, context, effort,
        detail, limit, reasons, links, images, include, cursor. ``effort`` is
        "low" (default, up to 100 results) or "high" (up to 200). ``detail`` is
        "basic" (default) or "full", which adds images, coordinates, page
        details and detailed host descriptions. From 2-3 credits at low and 2-5
        at high in basic, 2-6 and 2-11 in full. ``reasons=True`` puts a sentence
        on why it fits on every result that answers, 2 credits per 50; each
        row's price is ``price_label``.
        """
        return self._request("POST", "/intelligence", _body({"message": message, **fields}), slow=True)

    def intelligence_stream(self, message: str, **fields: Any) -> Iterator[Dict[str, Any]]:
        """The same answer, as it is decided. Yields {"event", "data"}:
        meta, stage, understood, result (data.item), result_patch, done.
        """
        body = _body({"message": message, **fields})
        for attempt in range(self.max_retries + 1):
            try:
                with self._http.stream(
                    "POST",
                    f"{self.base_url}/intelligence/stream",
                    json=body,
                    headers={**self._headers, "Accept": "text/event-stream"},
                    timeout=self._t(True),
                ) as res:
                    if res.status_code >= 400:
                        res.read()
                        err = _error(res)
                        if attempt < self.max_retries and _retryable(err):
                            time.sleep(err.retry_after if err.retry_after is not None else _backoff(attempt))
                            continue
                        raise err
                    yield from _sse(res.iter_lines())
                    return
            except httpx.TransportError as exc:
                if attempt < self.max_retries:
                    time.sleep(_backoff(attempt))
                    continue
                raise SyncSoConnectionError(f"Could not reach the SyncSo API: {exc}") from exc

    def experience(self, id: str, *, images: Optional[int] = None, include_ai: Optional[bool] = None) -> Dict[str, Any]:
        """One experience by id, every field. Free."""
        return self._request("GET", f"/experiences/{id}", params=self._lookup_params(images, include_ai))

    def experiences(self, ids: Sequence[str], *, images: Optional[int] = None, include_ai: Optional[bool] = None) -> Dict[str, Any]:
        """Up to 20 experiences by id, in that order; unknown ids in `not_found`. Free."""
        params = {"ids": ",".join(ids), **self._lookup_params(images, include_ai)}
        return self._request("GET", "/experiences", params=params)

    def meta(self) -> Dict[str, Any]:
        """Supported cities and vocabularies, including the requirement tags."""
        return self._request("GET", "/meta")

    def catalog(self) -> Dict[str, Any]:
        """How many experiences each city holds right now."""
        return self._request("GET", "/catalog")

    def usage(self) -> Dict[str, Any]:
        """Month-to-date requests and credits, and the limits on this key."""
        return self._request("GET", "/usage")

    # ── transport ──

    def _request(self, method: str, path: str, body: Any = None, *, params: Any = None, slow: bool = False) -> Dict[str, Any]:
        for attempt in range(self.max_retries + 1):
            try:
                res = self._http.request(
                    method, f"{self.base_url}{path}", json=body, params=params,
                    headers=self._headers, timeout=self._t(slow),
                )
            except httpx.TransportError as exc:
                if attempt < self.max_retries:
                    time.sleep(_backoff(attempt))
                    continue
                raise SyncSoConnectionError(f"Could not reach the SyncSo API: {exc}") from exc
            if res.is_success:
                try:
                    return res.json()
                except ValueError as exc:
                    raise SyncSoConnectionError(f"The API answered {res.status_code} with a body that is not JSON.") from exc
            err = _error(res)
            if attempt < self.max_retries and _retryable(err):
                time.sleep(err.retry_after if err.retry_after is not None else _backoff(attempt))
                continue
            raise err
        raise AssertionError("unreachable")


class AsyncSyncSo(_Base):
    """The same client for asyncio. `async with AsyncSyncSo() as syncso: ...`"""

    def __init__(
        self,
        api_key: Optional[str] = None,
        *,
        base_url: Optional[str] = None,
        timeout: Optional[float] = None,
        max_retries: int = 2,
        http_client: Optional[httpx.AsyncClient] = None,
    ) -> None:
        super().__init__(api_key, base_url, timeout, max_retries)
        self._http = http_client or httpx.AsyncClient()

    async def __aenter__(self) -> "AsyncSyncSo":
        return self

    async def __aexit__(self, *exc: object) -> None:
        await self.close()

    async def close(self) -> None:
        await self._http.aclose()

    async def search(self, *, location: Dict[str, Any], query: Optional[str] = None, **fields: Any) -> Dict[str, Any]:
        return await self._request("POST", "/search", _body({"query": query, "location": location, **fields}))

    async def featured(self, *, location: Dict[str, Any], **fields: Any) -> Dict[str, Any]:
        return await self._request("POST", "/featured", _body({"location": location, **fields}))

    async def intelligence(self, message: str, **fields: Any) -> Dict[str, Any]:
        return await self._request("POST", "/intelligence", _body({"message": message, **fields}), slow=True)

    async def intelligence_stream(self, message: str, **fields: Any) -> AsyncIterator[Dict[str, Any]]:
        body = _body({"message": message, **fields})
        for attempt in range(self.max_retries + 1):
            try:
                async with self._http.stream(
                    "POST",
                    f"{self.base_url}/intelligence/stream",
                    json=body,
                    headers={**self._headers, "Accept": "text/event-stream"},
                    timeout=self._t(True),
                ) as res:
                    if res.status_code >= 400:
                        await res.aread()
                        err = _error(res)
                        if attempt < self.max_retries and _retryable(err):
                            await asyncio.sleep(err.retry_after if err.retry_after is not None else _backoff(attempt))
                            continue
                        raise err
                    buffer: List[str] = []
                    async for line in res.aiter_lines():
                        buffer.append(line)
                        if line == "":
                            for ev in _sse(iter(buffer)):
                                yield ev
                            buffer = []
                    for ev in _sse(iter(buffer)):
                        yield ev
                    return
            except httpx.TransportError as exc:
                if attempt < self.max_retries:
                    await asyncio.sleep(_backoff(attempt))
                    continue
                raise SyncSoConnectionError(f"Could not reach the SyncSo API: {exc}") from exc

    async def experience(self, id: str, *, images: Optional[int] = None, include_ai: Optional[bool] = None) -> Dict[str, Any]:
        return await self._request("GET", f"/experiences/{id}", params=self._lookup_params(images, include_ai))

    async def experiences(self, ids: Sequence[str], *, images: Optional[int] = None, include_ai: Optional[bool] = None) -> Dict[str, Any]:
        params = {"ids": ",".join(ids), **self._lookup_params(images, include_ai)}
        return await self._request("GET", "/experiences", params=params)

    async def meta(self) -> Dict[str, Any]:
        return await self._request("GET", "/meta")

    async def catalog(self) -> Dict[str, Any]:
        return await self._request("GET", "/catalog")

    async def usage(self) -> Dict[str, Any]:
        return await self._request("GET", "/usage")

    async def _request(self, method: str, path: str, body: Any = None, *, params: Any = None, slow: bool = False) -> Dict[str, Any]:
        for attempt in range(self.max_retries + 1):
            try:
                res = await self._http.request(
                    method, f"{self.base_url}{path}", json=body, params=params,
                    headers=self._headers, timeout=self._t(slow),
                )
            except httpx.TransportError as exc:
                if attempt < self.max_retries:
                    await asyncio.sleep(_backoff(attempt))
                    continue
                raise SyncSoConnectionError(f"Could not reach the SyncSo API: {exc}") from exc
            if res.is_success:
                try:
                    return res.json()
                except ValueError as exc:
                    raise SyncSoConnectionError(f"The API answered {res.status_code} with a body that is not JSON.") from exc
            err = _error(res)
            if attempt < self.max_retries and _retryable(err):
                await asyncio.sleep(err.retry_after if err.retry_after is not None else _backoff(attempt))
                continue
            raise err
        raise AssertionError("unreachable")
