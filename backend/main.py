"""KubeAssist HTTP API and static frontend host."""

from __future__ import annotations

import json
import logging
import os
import sys
from pathlib import Path
from typing import Any, AsyncIterator

from fastapi import FastAPI, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
import httpx

# Load the ignored, local .env before importing modules that read configuration.
_env_file = Path(__file__).resolve().parent.parent / ".env"
if _env_file.is_file():
    for _line in _env_file.read_text(encoding="utf-8").splitlines():
        _line = _line.strip()
        if _line and not _line.startswith("#") and "=" in _line:
            _key, _value = _line.split("=", 1)
            os.environ.setdefault(_key.strip(), _value.strip().strip("\"'"))

from . import ai
from . import rag
from .kube import (
    ConnectionFailed,
    KubeAssistError,
    Session,
    cleanup_session,
    create_session,
    find_resource,
    manifest_yaml,
    public_snapshot,
    snapshot_for,
    store,
)
from .scanner import scan_resource, scan_snapshot

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("kubeassist.api")


class _WindowsAcceptNoiseFilter(logging.Filter):
    """Silence cosmetic Windows IOCP accept failure records on the proactor loop.

    When a client resets a TCP connection right at accept time (browser
    preconnect, aborted requests) asyncio reports
    `WinError 64: The specified network name is no longer available`.
    The listening socket itself stays healthy (see windows_accept_patch, which
    re-arms accepts); what can leak to the log is the discarded inner
    accept-coroutine task record, which is safe to drop."""

    _NOISE_WINERROR = {64, 121, 232, 10054}

    def filter(self, record: logging.LogRecord) -> bool:
        if record.name != "asyncio":
            return True
        exc = record.exc_info[1] if record.exc_info else None
        if isinstance(exc, OSError) and getattr(exc, "winerror", None) in self._NOISE_WINERROR:
            return False
        if "Accept failed" in record.getMessage():
            return False
        return True


if sys.platform == "win32":
    logging.getLogger("asyncio").addFilter(_WindowsAcceptNoiseFilter())

from . import rag
from .windows_accept_patch import install_windows_accept_patch

install_windows_accept_patch()

app = FastAPI(
    title="KubeAssist API",
    version="1.0.0",
    description="Kubernetes exploration, YAML, security scanning and grounded AI chat.",
)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["*"],
)

FRONTEND_DIST = Path(__file__).resolve().parent.parent / "frontend" / "dist"
# Public deployments should not accept real cluster credentials:
# set KUBEASSIST_DEMO_ONLY=true to hard-block kubeconfig/token connects server-side.
DEMO_ONLY = os.getenv("KUBEASSIST_DEMO_ONLY", "").strip().lower() in {"1", "true", "yes", "on"}


class ChatMessage(BaseModel):
    role: str
    content: str


class ChatRequest(BaseModel):
    messages: list[ChatMessage] = Field(default_factory=list)
    mode: str = "general"
    resource_id: str | None = None
    provider: str = "groq"
    model: str | None = None


class ScanRequest(BaseModel):
    resource_id: str | None = None


class BriefRequest(BaseModel):
    include_security: bool = True


def _fallback_activity(exc: Exception) -> str:
    if isinstance(exc, rag.GroqRequestTooLarge):
        return "The selected Groq model rejected the prompt as too large (context limit); switching to the HF ZeroGPU Space model"
    return "Groq keys failed; switching to the HF ZeroGPU Space model"


def _session(session_id: str | None, required: bool = True) -> Session | None:
    try:
        return store.get(session_id)
    except KeyError as exc:
        if required:
            raise HTTPException(status_code=401, detail=str(exc.args[0])) from exc
        return None


def _session_info(session: Session) -> dict[str, Any]:
    return {
        "id": session.id,
        "mode": session.mode,
        "name": session.meta.get("name") or session.name,
        "server": session.meta.get("server") or "",
        "version": session.meta.get("version") or "",
        "provider": session.meta.get("provider") or "",
        "nodes": session.meta.get("nodes"),
        "namespaces": session.meta.get("namespaces"),
        "access_warnings": session.meta.get("access_warnings") or [],
        "connected": True,
        "demo": session.is_demo,
    }


@app.exception_handler(KubeAssistError)
async def kubeassist_error_handler(_request, exc: KubeAssistError):
    from fastapi.responses import JSONResponse

    return JSONResponse(status_code=400, content={"detail": str(exc)})


@app.get("/api/health")
async def health() -> dict[str, Any]:
    hf = await ai.ollama_health()
    index_state = Path(os.getenv("INDEX_STATE", ".cache/openshift_index.sqlite3"))
    return {
        "status": "ok",
        "version": "1.0.0",
        "demo_only": DEMO_ONLY,
        "hf": hf,
        "groq": {
            "configured": rag.is_configured(),
            "key_count": rag.configured_key_count(),
            "keys": rag.key_status(),
            "model": rag.MODEL,
            "models": rag.GROQ_MODELS,
            "custom_endpoint": not rag.GROQ_BASE_URL.startswith("https://api.groq.com"),
        },
        "docs_index": index_state.exists(),
        "rag": {"configured": rag.is_configured(), "index_ready": rag.index_ready()},
    }


@app.post("/api/cluster/connect")
async def connect(
    payload: dict[str, Any],
    x_session_id: str | None = Header(default=None, alias="X-Session-ID"),
) -> dict[str, Any]:
    if not x_session_id or len(x_session_id) > 128:
        raise HTTPException(status_code=400, detail="A valid X-Session-ID header is required.")
    requested_mode = str(payload.get("mode") or "")
    if DEMO_ONLY and requested_mode in {"kubeconfig", "token"}:
        raise HTTPException(
            status_code=403,
            detail=(
                "This public deployment only supports the built-in demo cluster. "
                "Run KubeAssist locally to connect a real cluster."
            ),
        )
    existing = None
    try:
        existing = store.get(x_session_id)
    except KeyError:
        existing = None
    session = create_session(x_session_id, payload)
    if existing and existing is not session:
        cleanup_session(existing)
    log.info("Connected cluster session %s (%s)", session.id[:8], session.mode)
    return {"session": _session_info(session)}


@app.get("/api/cluster/status")
async def cluster_status(x_session_id: str | None = Header(default=None, alias="X-Session-ID")) -> dict[str, Any]:
    session = _session(x_session_id, required=False)
    if not session:
        return {"connected": False}
    return {"connected": True, "session": _session_info(session)}


@app.post("/api/cluster/disconnect")
async def disconnect(x_session_id: str | None = Header(default=None, alias="X-Session-ID")) -> dict[str, Any]:
    if x_session_id:
        store.delete(x_session_id)
    return {"disconnected": True}


@app.get("/api/explore")
async def explore(
    refresh: bool = False,
    x_session_id: str | None = Header(default=None, alias="X-Session-ID"),
) -> dict[str, Any]:
    session = _session(x_session_id)
    try:
        snapshot = snapshot_for(session, force=refresh)
    except ConnectionFailed as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return public_snapshot(snapshot)


@app.get("/api/yamls")
async def list_yamls(
    x_session_id: str | None = Header(default=None, alias="X-Session-ID"),
) -> dict[str, Any]:
    session = _session(x_session_id)
    snapshot = snapshot_for(session)
    counts: dict[str, int] = {}
    for resource in snapshot.get("resources") or []:
        counts[resource["kind"]] = counts.get(resource["kind"], 0) + 1
    return {
        "resources": snapshot.get("resources") or [],
        "counts": counts,
        "total": len(snapshot.get("resources") or []),
        "is_demo": bool(snapshot.get("is_demo")),
        "collected_at": snapshot.get("collected_at"),
    }


@app.get("/api/manifest")
async def get_manifest(
    id: str,
    x_session_id: str | None = Header(default=None, alias="X-Session-ID"),
) -> dict[str, Any]:
    session = _session(x_session_id)
    snapshot = snapshot_for(session)
    manifest = find_resource(snapshot, id)
    if manifest is None:
        raise HTTPException(status_code=404, detail="That manifest is no longer present in the cluster snapshot.")
    summary = next((item for item in snapshot.get("resources") or [] if item["id"] == id), None)
    return {
        "resource": summary,
        "yaml": manifest_yaml(manifest),
        "masked": manifest.get("kind") == "Secret",
    }


@app.post("/api/scan")
async def scan(
    payload: ScanRequest,
    x_session_id: str | None = Header(default=None, alias="X-Session-ID"),
) -> dict[str, Any]:
    session = _session(x_session_id)
    snapshot = snapshot_for(session)
    if payload.resource_id:
        try:
            result = scan_resource(snapshot, payload.resource_id)
        except Exception as exc:
            log.exception("Single-resource scan failed")
            raise HTTPException(status_code=500, detail=f"Scan failed: {exc}") from exc
        if result is None:
            raise HTTPException(status_code=404, detail="Manifest not found in the current snapshot.")
        return result
    try:
        result = scan_snapshot(snapshot)
    except Exception as exc:
        log.exception("Cluster scan failed")
        raise HTTPException(status_code=500, detail=f"Scan failed: {exc}") from exc
    session.last_scan = result
    return result


@app.post("/api/ai/chat")
async def chat(
    payload: ChatRequest,
    x_session_id: str | None = Header(default=None, alias="X-Session-ID"),
) -> StreamingResponse:
    mode = payload.mode if payload.mode in {"general", "cluster", "yaml"} else "general"
    if not payload.messages:
        raise HTTPException(status_code=400, detail="At least one message is required.")
    session = _session(x_session_id, required=(mode in {"cluster", "yaml"}))
    snapshot = None
    manifest = None
    scan = None
    if session:
        try:
            snapshot = snapshot_for(session)
            if mode == "yaml":
                if not payload.resource_id:
                    raise HTTPException(status_code=400, detail="resource_id is required for YAML chat.")
                manifest = find_resource(snapshot, payload.resource_id)
                if manifest is None:
                    raise HTTPException(status_code=404, detail="The selected manifest is not in the current snapshot.")
                scan = scan_resource(snapshot, payload.resource_id)
            elif mode == "cluster":
                scan = session.last_scan
        except ConnectionFailed as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    history = [{"role": m.role, "content": m.content} for m in payload.messages]
    question = next((m["content"] for m in reversed(history) if m["role"] == "user"), "")
    provider = payload.provider if payload.provider in {"groq", "hf"} else "groq"
    use_rag = provider == "groq" and mode == "general" and rag.is_configured() and rag.index_ready()
    use_groq = provider == "groq" and rag.is_configured() and not use_rag
    health = {} if (use_rag or use_groq) else await ai.ollama_health()
    if not use_rag and not use_groq and not health.get("ok"):
        # A short-lived health-cache miss should not force the whole chat into heuristic mode.
        health = await ai.ollama_health(force=True)

    async def stream() -> AsyncIterator[str]:
        if use_rag:
            model_name = payload.model if provider == "groq" and payload.model in rag.GROQ_MODELS else rag.MODEL
            yield ndjson({"type": "meta", "mode": mode, "model": model_name, "offline": False, "context": "openshift_docs"})
            emitted = False
            try:
                passages = rag.retrieve(question)
                messages = rag.build_messages(history, passages)
                async for event in rag.stream_answer(messages, model=model_name):
                    emitted = True
                    yield ndjson(event)
                sources = rag.source_links(passages)
                if sources:
                    yield ndjson({"type": "token", "content": sources})
            except Exception as exc:
                if emitted:
                    log.exception("Groq RAG stream stopped after partial output")
                    yield ndjson({"type": "error", "message": "The Groq response was interrupted after partial output."})
                    yield ndjson({"type": "done"})
                    return
                log.warning("All Groq keys failed; trying the HF Space model: %s", exc)
                yield ndjson({"type": "activity", "content": _fallback_activity(exc)})
                local_health = await ai.ollama_health(force=True)
                if local_health.get("ok"):
                    yield ndjson({"type": "meta", "mode": mode, "model": local_health["model"], "offline": False, "context": "openshift_docs"})
                    try:
                        async for event in ai.stream_hf(messages, local_health["model"]):
                            yield ndjson(event)
                        sources = rag.source_links(passages)
                        if sources:
                            yield ndjson({"type": "token", "content": sources})
                    except Exception as fallback_exc:
                        log.exception("Local RAG fallback failed")
                        yield ndjson({"type": "error", "message": f"Documentation chat failed: {str(fallback_exc)[:240]}"})
                else:
                    yield ndjson({"type": "error", "message": "All Groq keys failed and the HF Space model is not available."})
            yield ndjson({"type": "done"})
            return

        if use_groq:
            model_name = payload.model if provider == "groq" and payload.model in rag.GROQ_MODELS else rag.MODEL
            yield ndjson({"type": "meta", "mode": mode, "model": model_name, "offline": False, "context": "cluster" if snapshot else ("manifest" if manifest else "general")})
            if mode in {"cluster", "yaml"} and rag.index_ready():
                yield ndjson({"type": "activity", "content": "Searching the OpenShift RAG index for relevant documentation"})
            passages = rag.retrieve(question) if rag.index_ready() and mode in {"cluster", "yaml"} else []
            if mode in {"cluster", "yaml"} and rag.index_ready():
                detail = f"{len(passages)} documentation passages added to the model context" if passages else "No matching documentation passages; using the supplied cluster or manifest context"
                yield ndjson({"type": "activity", "content": detail})
            messages = rag.append_context(ai.build_messages(mode, history, snapshot, manifest, scan), passages)
            emitted = False
            try:
                if mode == "cluster" and session:
                    yield ndjson({"type": "activity", "content": "Reviewing live inventory and selecting relevant read-only API checks"})
                    async for event in ai.stream_groq_cluster_assisted(messages, session, model_name):
                        if event.get("type") == "token":
                            emitted = True
                        yield ndjson(event)
                else:
                    async for event in rag.stream_answer(messages, model=model_name):
                        emitted = True
                        yield ndjson(event)
                sources = rag.source_links(passages)
                if sources:
                    yield ndjson({"type": "token", "content": sources})
            except Exception as exc:
                log.exception("Groq chat failed")
                if emitted:
                    yield ndjson({"type": "error", "message": "The Groq response was interrupted."})
                else:
                    yield ndjson({"type": "activity", "content": _fallback_activity(exc)})
                    local_health = await ai.ollama_health(force=True)
                    if not local_health.get("ok"):
                        yield ndjson({"type": "error", "message": f"All Groq keys failed, and the HF Space is unavailable: {str(exc)[:200]}"})
                    else:
                        local_model = local_health.get("model") or ai.CONFIGURED_MODEL
                        yield ndjson({"type": "meta", "mode": mode, "model": local_model, "offline": False, "context": "cluster" if snapshot else ("manifest" if manifest else "general")})
                        try:
                            if mode == "cluster" and session:
                                async for event in ai.stream_cluster_assisted(messages, local_model, session):
                                    if event.get("type") == "token":
                                        emitted = True
                                    yield ndjson(event)
                            else:
                                async for event in ai.stream_hf(messages, local_model):
                                    emitted = True
                                    yield ndjson(event)
                            sources = rag.source_links(passages)
                            if sources and emitted:
                                yield ndjson({"type": "token", "content": sources})
                        except Exception as fallback_exc:
                            log.exception("Local fallback failed")
                            yield ndjson({"type": "error", "message": f"Local fallback failed: {str(fallback_exc)[:200]}"})
            yield ndjson({"type": "done"})
            return

        selected_model = payload.model if payload.model in health.get("models", []) else health.get("model")
        yield ndjson(
            {
                "type": "meta",
                "mode": mode,
                "model": selected_model or ai.CONFIGURED_MODEL,
                "offline": not health.get("ok"),
                "context": "cluster" if snapshot else ("manifest" if manifest else "general"),
            }
        )
        if not health.get("ok"):
            reason = health.get("error") or "The HF Space model is not reachable."
            text = ai.offline_reply(question, mode, snapshot, manifest, scan, reason)
            yield ndjson({"type": "token", "content": text})
            yield ndjson({"type": "meta", "model": "local heuristic", "offline": True, "mode": mode})
            yield ndjson({"type": "done"})
            return

        rag_modes = {"general", "cluster", "yaml"} if provider == "hf" else {"cluster", "yaml"}
        rag_expected = rag.index_ready() and mode in rag_modes
        if rag_expected:
            yield ndjson({"type": "activity", "content": "Searching the OpenShift RAG index for relevant documentation"})
        passages = rag.retrieve(question) if rag_expected else []
        if rag_expected:
            detail = f"{len(passages)} documentation passages added to the model context" if passages else "No matching documentation passages; using the supplied context"
            yield ndjson({"type": "activity", "content": detail})
            if passages and provider == "hf" and mode == "general":
                yield ndjson({"type": "meta", "context": "openshift_docs"})
        messages = rag.append_context(ai.build_messages(mode, history, snapshot, manifest, scan), passages)
        emitted = False
        diagnostic_activity = False

        async def stream_model(model_name: str) -> AsyncIterator[str]:
            nonlocal emitted, diagnostic_activity
            if mode == "cluster" and session:
                yield ndjson({"type": "activity", "content": "Reviewing live inventory and selecting relevant read-only API checks"})
                async for event in ai.stream_cluster_assisted(messages, model_name, session):
                    if event.get("type") == "token":
                        emitted = True
                    elif event.get("type") == "activity":
                        diagnostic_activity = True
                    yield ndjson(event)
            else:
                async for event in ai.stream_hf(messages, model_name):
                    emitted = True
                    yield ndjson(event)

        try:
            async for line in stream_model(selected_model):
                yield line
            sources = rag.source_links(passages)
            if sources and emitted:
                yield ndjson({"type": "token", "content": sources})
        except ai.OllamaUnavailable as exc:
            log.warning("HF Space stream failed: %s", exc)
            retry_health = await ai.ollama_health(force=True) if not emitted and not diagnostic_activity else {"ok": False}
            retry_error = exc
            if retry_health.get("ok"):
                yield ndjson({"type": "meta", "mode": mode, "model": retry_health["model"], "offline": False, "context": "cluster" if snapshot else ("manifest" if manifest else "general")})
                try:
                    async for line in stream_model(retry_health["model"]):
                        yield line
                except ai.OllamaUnavailable as retry_exc:
                    retry_error = retry_exc
                except Exception as retry_exc:
                    retry_error = retry_exc
            if not emitted and not diagnostic_activity:
                text = ai.offline_reply(question, mode, snapshot, manifest, scan, str(retry_error))
                yield ndjson({"type": "token", "content": text})
                yield ndjson({"type": "meta", "model": "local heuristic", "offline": True, "mode": mode})
            elif not emitted:
                yield ndjson({"type": "error", "message": str(retry_error)})
            elif retry_error is not exc:
                yield ndjson({"type": "error", "message": str(retry_error)})
            elif emitted and retry_health.get("ok") is False and not diagnostic_activity:
                yield ndjson({"type": "error", "message": str(exc)})
        except Exception as exc:
            log.exception("Chat stream failed")
            if not emitted:
                text = ai.offline_reply(question, mode, snapshot, manifest, scan, str(exc))
                yield ndjson({"type": "token", "content": text})
                yield ndjson({"type": "meta", "model": "local heuristic", "offline": True, "mode": mode})
            else:
                yield ndjson({"type": "error", "message": "The model stream was interrupted."})
        yield ndjson({"type": "done"})

    return StreamingResponse(
        stream(),
        media_type="application/x-ndjson",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@app.post("/api/ai/infrastructure-brief")
async def infrastructure_brief(
    payload: BriefRequest,
    x_session_id: str | None = Header(default=None, alias="X-Session-ID"),
) -> dict[str, Any]:
    session = _session(x_session_id)
    snapshot = snapshot_for(session)
    scan = None
    if payload.include_security:
        scan = session.last_scan or scan_snapshot(snapshot)
        session.last_scan = scan
    return await ai.infrastructure_brief(snapshot, scan)


@app.post("/api/ai/security-brief")
async def security_brief(
    x_session_id: str | None = Header(default=None, alias="X-Session-ID"),
) -> dict[str, Any]:
    session = _session(x_session_id)
    snapshot = snapshot_for(session)
    scan = session.last_scan or scan_snapshot(snapshot)
    session.last_scan = scan
    return await ai.security_brief(snapshot, scan)


def ndjson(payload: dict[str, Any]) -> str:
    return json.dumps(payload, ensure_ascii=False) + "\n"


if FRONTEND_DIST.exists():
    assets = FRONTEND_DIST / "assets"
    if assets.exists():
        app.mount("/assets", StaticFiles(directory=str(assets)), name="assets")

    @app.get("/{full_path:path}", include_in_schema=False)
    async def serve_spa(full_path: str):
        if full_path.startswith("api/"):
            raise HTTPException(status_code=404, detail="Not found")
        candidate = (FRONTEND_DIST / full_path).resolve()
        if full_path and candidate.is_file() and FRONTEND_DIST.resolve() in candidate.parents:
            return FileResponse(candidate)
        return FileResponse(FRONTEND_DIST / "index.html")
else:

    @app.get("/", include_in_schema=False)
    async def api_root() -> dict[str, Any]:
        return {
            "service": "KubeAssist API",
            "docs": "/docs",
            "frontend": "Run `npm run dev` in frontend/, or build it with `npm run build`.",
        }
