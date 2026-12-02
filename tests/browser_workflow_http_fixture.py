"""Disposable console server for tests/browser_workflow_request_nodes.js."""
import json
from unittest.mock import patch

import httpx

from browser_console_fixture import main
from stock_predict_mailer.control.workflow_http import TARGETS_ENV

HOST = "quotes.fixture.invalid"
TARGETS = {"demo_QUOTES": {
    "url": f"https://{HOST}/quote", "method": "GET", "headers": ["X-Workflow-Mode", "X-Api-Key"], "show_endpoint": True,
}}


def respond(request):
    if request.url.host != HOST or request.url.path != "/quote" or request.method != "GET":
        raise httpx.ConnectError("Fixture only accepts the synthetic quote target", request=request)
    symbol = request.url.params.get("symbol")
    if symbol == "FAIL":
        return httpx.Response(503)
    return httpx.Response(200, json={"quote": 27, "symbol": symbol, "mode": request.headers.get("X-Workflow-Mode")})


if __name__ == "__main__":
    client = httpx.AsyncClient
    with (patch.dict("os.environ", {TARGETS_ENV: json.dumps(TARGETS)}),
          patch.object(httpx, "AsyncClient", side_effect=lambda **kwargs: client(
              transport=httpx.MockTransport(respond), **kwargs))):
        main()
