"""Official Python client for the SyncSo API: live events and things to do."""

from ._client import AsyncSyncSo, SyncSo
from ._errors import SyncSoConnectionError, SyncSoError
from ._version import __version__

__all__ = ["SyncSo", "AsyncSyncSo", "SyncSoError", "SyncSoConnectionError", "__version__"]
