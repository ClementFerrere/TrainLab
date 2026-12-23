"""Stand-ins for server-only dependencies, for the in-browser edition (Pyodide).

The public site runs this same backend inside the visitor's browser: there is no web
server, no network access to Garmin or Strava, and no threads. These stubs let
backend.app import unchanged; its route table is then called directly by
backend.browser. Install them before importing anything else from the backend.
Never used by the local app."""
from __future__ import annotations

import sys
import threading
import types


class _Anything:
    """A class, function or value nobody calls in the browser."""

    def __init__(self, *args, **kwargs):
        pass

    def __call__(self, *args, **kwargs):
        return _Anything()

    def __getattr__(self, name):
        return _Anything()


def _module(name: str, **attrs) -> types.ModuleType:
    m = types.ModuleType(name)
    m.__dict__.update(attrs)

    def other(attr: str):  # PEP 562: any other name resolves too, each to its own class
        if attr.startswith("__"):
            raise AttributeError(attr)
        cls = type(attr, (_Anything,), {})
        setattr(m, attr, cls)
        return cls

    m.__getattr__ = other
    sys.modules[name] = m
    return m


class HTTPException(Exception):
    def __init__(self, status_code: int, detail: str | None = None):
        super().__init__(detail)
        self.status_code = status_code
        self.detail = detail


class FastAPI:
    """Records routes like FastAPI does, so backend.browser can dispatch to them."""

    def __init__(self, *args, **kwargs):
        self.routes: list[tuple[str, str, object]] = []

    def _route(self, method: str, path: str, **_kw):
        def deco(fn):
            self.routes.append((method, path, fn))
            return fn
        return deco

    def get(self, path, **kw):
        return self._route("GET", path, **kw)

    def put(self, path, **kw):
        return self._route("PUT", path, **kw)

    def post(self, path, **kw):
        return self._route("POST", path, **kw)

    def delete(self, path, **kw):
        return self._route("DELETE", path, **kw)

    def middleware(self, _kind):
        return lambda fn: fn

    def mount(self, *args, **kwargs):
        pass


def install() -> None:
    _module("truststore", inject_into_ssl=lambda: None)
    _module("dotenv", load_dotenv=lambda *a, **k: False)
    _module("httpx", Client=_Anything, HTTPStatusError=type("HTTPStatusError", (Exception,), {}),
            HTTPError=type("HTTPError", (Exception,), {}), Response=_Anything)
    fastapi = _module("fastapi", FastAPI=FastAPI, HTTPException=HTTPException, Body=lambda *a, **k: None,
                      Request=_Anything)
    fastapi.responses = _module("fastapi.responses")
    fastapi.staticfiles = _module("fastapi.staticfiles")
    # FIT files are decoded in JavaScript (Garmin's JS SDK), then fit.parse_messages.
    _module("garmin_fit_sdk")
    # Lab and ML pages are not part of the public edition: skip ~25 MB of downloads.
    for name in ("scipy", "scipy.stats", "sklearn", "sklearn.base", "sklearn.ensemble", "sklearn.impute",
                 "sklearn.inspection", "sklearn.linear_model", "sklearn.metrics", "sklearn.model_selection",
                 "sklearn.pipeline", "sklearn.preprocessing"):
        _module(name)
    sys.modules["scipy"].stats = sys.modules["scipy.stats"]
    # No threads in the browser: "rebuild in the background" simply runs now.
    threading.Thread.start = lambda self: self.run()
