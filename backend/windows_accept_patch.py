"""Windows-only resilience patch for asyncio's proactor accept path.

CPython's `BaseProactorEventLoop._start_serving` closes the *listening* socket
whenever a pending accept fails with any OSError (asyncio/proactor_events.py,
"Accept failed on a socket"). On Windows a client can legitimately reset the
TCP connection before the accept completes (browser preconnect, aborted
requests, scanners); the failed accept then surfaces as
`WinError 64: The specified network name is no longer available` (or 10054 /
10053). The stock behavior turns one harmless client reset into a zombie
server: the process stays alive but never accepts again, so every later
request is refused until restart.

This patch replaces `_start_serving` with a version that treats a small set of
error codes as transient resets: it keeps the listening socket open, logs at
debug level, and re-arms the accept, instead of closing the socket. Fatal
errors keep the original behavior.

Pinned against CPython 3.14; if future CPython versions change the mechanics
the patch fails safe (it verifies the expected method exists and no-ops
otherwise).
"""
from __future__ import annotations

import logging
import os
import sys

log = logging.getLogger("kubeassist.windows")

# WSAECONNRESET (10054), WSAECONNABORTED (10053), ERROR_NETNAME_DELETED (64),
# ERROR_PORT_UNREACHABLE (121), ERROR_CONNECTION_REFUSED (232): a client gone
# before accept() completed. Never the listening socket's fault.
_TRANSIENT_ACCEPT_WINERROR = frozenset({64, 121, 232, 10053, 10054})


def install_windows_accept_patch() -> bool:
    if os.getenv("KUBEASSIST_NO_ACCEPT_PATCH", "").lower() in {"1", "true", "yes", "on"}:
        return False
    if sys.platform != "win32":
        return False
    from asyncio import proactor_events
    from asyncio import exceptions as aio_exceptions
    from asyncio import trsock

    base = proactor_events.BaseProactorEventLoop
    if getattr(base, "_kubeassist_accept_patch", False):
        return False

    # `_accept_futures` / `_proactor` are instance attributes, so verify the
    # expected mechanics structurally instead: _start_serving must still take
    # the parameters this patch reproduces from CPython 3.14's implementation.
    import inspect

    try:
        signature = inspect.signature(base._start_serving)
    except (TypeError, ValueError):
        return False
    expected = {"protocol_factory", "sock", "sslcontext", "server", "backlog", "ssl_handshake_timeout", "ssl_shutdown_timeout"}
    if not expected.issubset(signature.parameters):
        return False

    _logger = proactor_events.logger

    def _start_serving(self, protocol_factory, sock,
                       sslcontext=None, server=None, backlog=100,
                       ssl_handshake_timeout=None,
                       ssl_shutdown_timeout=None):

        def loop(f=None):
            try:
                if f is not None:
                    conn, addr = f.result()
                    if self._debug:
                        _logger.debug("%r got a new connection from %r: %r",
                                      server, addr, conn)
                    protocol = protocol_factory()
                    if sslcontext is not None:
                        self._make_ssl_transport(
                            conn, protocol, sslcontext, server_side=True,
                            extra={'peername': addr}, server=server,
                            ssl_handshake_timeout=ssl_handshake_timeout,
                            ssl_shutdown_timeout=ssl_shutdown_timeout)
                    else:
                        self._make_socket_transport(
                            conn, protocol,
                            extra={'peername': addr}, server=server)
                if self.is_closed():
                    return
                f = self._proactor.accept(sock)
            except OSError as exc:
                winerror = getattr(exc, "winerror", None)
                if winerror in _TRANSIENT_ACCEPT_WINERROR and sock.fileno() != -1:
                    # A client connection reset while accept() was pending.
                    # Keep the listening socket open and serve the backlog.
                    _logger.debug("Transient accept failure (winerror %s) on %r; keeping the listener open",
                                  winerror, sock)
                    self.call_soon(loop)
                    return
                if sock.fileno() != -1:
                    self.call_exception_handler({
                        'message': 'Accept failed on a socket',
                        'exception': exc,
                        'socket': trsock.TransportSocket(sock),
                    })
                    sock.close()
                elif self._debug:
                    _logger.debug("Accept failed on socket %r",
                                  sock, exc_info=True)
            except aio_exceptions.CancelledError:
                sock.close()
            else:
                self._accept_futures[sock.fileno()] = f
                f.add_done_callback(loop)

        self.call_soon(loop)

    base._start_serving = _start_serving
    base._kubeassist_accept_patch = True
    log.info("Windows proactor accept patch installed (reset-tolerant accepts)")
    return True
