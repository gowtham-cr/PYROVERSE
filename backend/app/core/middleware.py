"""Request id propagation, access logging and last-resort error handling.

Pure ASGI (not BaseHTTPMiddleware) so streaming responses are not buffered.
Unhandled exceptions are converted to a 500 problem response here, inside the
request context, so the response and the log line carry the same request id.
"""

import json
import logging
import re
import time
import uuid

from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.core.logging import request_id_var

log = logging.getLogger("pyroverse.access")
errlog = logging.getLogger("pyroverse.errors")
INTERNAL_DETAIL = "The server could not complete the request. Quote the request id when reporting this."
_VALID_ID = re.compile(r"^[A-Za-z0-9._-]{1,64}$")


class RequestContextMiddleware:
    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        incoming = dict(scope.get("headers", [])).get(b"x-request-id", b"").decode("latin-1")
        rid = incoming if _VALID_ID.match(incoming) else uuid.uuid4().hex[:16]
        token = request_id_var.set(rid)
        state = {"status": 500, "started": False}
        start = time.perf_counter()

        async def send_wrapper(message: Message) -> None:
            if message["type"] == "http.response.start":
                state["status"], state["started"] = message["status"], True
                message["headers"] = [*message.get("headers", []), (b"x-request-id", rid.encode())]
            await send(message)

        try:
            await self.app(scope, receive, send_wrapper)
        except Exception:
            errlog.exception("unhandled error", extra={"path": scope.get("path")})
            if not state["started"]:
                body = json.dumps(
                    {
                        "type": "https://pyroverse.dev/problems/internal",
                        "title": "Internal error",
                        "status": 500,
                        "detail": INTERNAL_DETAIL,
                        "instance": scope.get("path"),
                        "request_id": rid,
                    }
                ).encode()
                await send_wrapper(
                    {
                        "type": "http.response.start",
                        "status": 500,
                        "headers": [
                            (b"content-type", b"application/problem+json"),
                            (b"content-length", str(len(body)).encode()),
                        ],
                    }
                )
                await send({"type": "http.response.body", "body": body})
        finally:
            log.info(
                "%s %s %s",
                scope.get("method"),
                scope.get("path"),
                state["status"],
                extra={"duration_ms": round((time.perf_counter() - start) * 1000, 1)},
            )
            request_id_var.reset(token)
