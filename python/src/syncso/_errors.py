from __future__ import annotations

from typing import Optional


class SyncSoError(Exception):
    """Every non-2xx answer, with the fields from the API's error envelope.

    `code` is the API's error code ("rate_limited", "forbidden_tier",
    "invalid_request" ...). Quote `request_id` to support about a call.
    """

    def __init__(self, status: int, code: str, message: str, request_id: Optional[str], retry_after: Optional[float]) -> None:
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message
        self.request_id = request_id
        self.retry_after = retry_after

    def __str__(self) -> str:
        rid = f" ({self.request_id})" if self.request_id else ""
        return f"{self.status} {self.code}: {self.message}{rid}"


class SyncSoConnectionError(Exception):
    """The request never got an answer: network down, DNS, or the timeout."""
