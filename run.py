"""KubeAssist launcher: `python run.py` (equivalent to `python -m uvicorn
backend.main:app` with configurable host/port via KUBEASSIST_HOST/KUBEASSIST_PORT).

The default Windows proactor event loop is kept on purpose: it is the loop
CPython ships for uvicorn on Windows. Its accept path used to treat a client
reset during accept as fatal (closing the listening socket); that behavior is
made resilient by backend/windows_accept_patch.py, which re-arms accepts for
transient reset error codes instead of killing the listener. Cosmetic log
records from that path are filtered in backend/main.py.
"""
from __future__ import annotations

import os


if __name__ == "__main__":
    import uvicorn

    # Render/Railway/Fly-style platforms inject PORT; local runs keep KUBEASSIST_PORT.
    port = int(os.getenv("PORT") or os.getenv("KUBEASSIST_PORT", "8000"))
    uvicorn.run(
        "backend.main:app",
        host=os.getenv("KUBEASSIST_HOST", "127.0.0.1"),
        port=port,
    )
