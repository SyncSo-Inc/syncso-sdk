import json

import httpx
import pytest

from syncso import AsyncSyncSo, SyncSo, SyncSoConnectionError, SyncSoError


def client(handler, **kw):
    return SyncSo(api_key="k", http_client=httpx.Client(transport=httpx.MockTransport(handler)), **kw)


def test_sends_key_body_and_drops_none():
    seen = {}

    def handler(req):
        seen["url"] = str(req.url)
        seen["auth"] = req.headers["authorization"]
        seen["body"] = json.loads(req.content)
        return httpx.Response(200, json={"experiences": [], "meta": {"credits_charged": 1}})

    client(handler).search(location={"city": "New York"}, detail="full", limit=5)
    assert seen["url"] == "https://api.syncso.com/v1/search"
    assert seen["auth"] == "Bearer k"
    assert seen["body"] == {"location": {"city": "New York"}, "detail": "full", "limit": 5}  # query=None left out


def test_retries_after_rate_limit():
    calls = []

    def handler(req):
        calls.append(1)
        if len(calls) == 1:
            return httpx.Response(429, json={"error": {"code": "rate_limited", "message": "slow"}, "retry_after_s": 0.01})
        return httpx.Response(200, json={"ok": True})

    assert client(handler).usage() == {"ok": True}
    assert len(calls) == 2


@pytest.mark.parametrize("status,code", [(429, "quota_exceeded"), (422, "invalid_request"), (402, "insufficient_credits")])
def test_never_retries_final_errors(status, code):
    calls = []

    def handler(req):
        calls.append(1)
        return httpx.Response(status, json={"error": {"code": code, "message": "no", "request_id": "req_1"}})

    with pytest.raises(SyncSoError) as e:
        client(handler).usage()
    assert (e.value.status, e.value.code, e.value.request_id) == (status, code, "req_1")
    assert len(calls) == 1


def test_connection_error_after_retries():
    calls = []

    def handler(req):
        calls.append(1)
        raise httpx.ConnectError("down")

    with pytest.raises(SyncSoConnectionError):
        client(handler, max_retries=1).usage()
    assert len(calls) == 2


STREAM = (
    'event: meta\ndata: {"request_id":"r"}\n\n'
    'event: understood\ndata: {"text":"about 900 things on"}\n\n'
    'event: result\ndata: {"rank":1,"item":{"id":"a","title":"A"}}\n\n'
    'event: done\ndata: {"request_id":"r","meta":{"credits_charged":2}}\n\n'
)


def test_stream_events():
    events = list(client(lambda req: httpx.Response(200, text=STREAM)).intelligence_stream("x"))
    assert [e["event"] for e in events] == ["meta", "understood", "result", "done"]
    assert events[2]["data"]["item"]["title"] == "A"


def test_stream_error_event_raises():
    body = 'event: meta\ndata: {"request_id":"r"}\n\nevent: error\ndata: {"error":{"code":"internal","message":"boom"}}\n\n'
    with pytest.raises(SyncSoError, match="boom"):
        list(client(lambda req: httpx.Response(200, text=body)).intelligence_stream("x"))


def test_async_stream():
    import asyncio

    async def run():
        s = AsyncSyncSo(api_key="k", http_client=httpx.AsyncClient(transport=httpx.MockTransport(lambda r: httpx.Response(200, text=STREAM))))
        return [e["event"] async for e in s.intelligence_stream("x")]

    assert asyncio.run(run()) == ["meta", "understood", "result", "done"]


def test_no_key(monkeypatch):
    monkeypatch.delenv("SYNCSO_API_KEY", raising=False)
    with pytest.raises(ValueError, match="SYNCSO_API_KEY"):
        SyncSo()
