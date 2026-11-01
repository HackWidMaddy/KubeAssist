"""HF ZeroGPU Space chat (fine-tuned Qwen3-4B) with cluster grounding, plus
deterministic offline analysis."""

from __future__ import annotations

import json
import os
import re
import time
import asyncio
from typing import Any, AsyncIterator

import httpx

from .kube import Session, inspect_cluster_resource, manifest_yaml

# The chat model runs in a Hugging Face ZeroGPU Space (Gradio app). HF_TOKEN is
# only needed to reach private spaces or to wake a paused space; public spaces
# work without it.
HF_SPACE_STAGE_URL = "https://huggingface.co/api/spaces"
HF_SPACE_ID = os.getenv("HF_SPACE_ID", "memadmanmaddy/kubeassist-qwen3-4b")
HF_TOKEN = os.getenv("HF_TOKEN") or os.getenv("HUGGINGFACEH4_API_TOKEN") or ""
REQUEST_TIMEOUT = float(os.getenv("HF_TIMEOUT", "420"))
MAX_NEW_TOKENS = int(os.getenv("HF_MAX_NEW_TOKENS", "900"))
TEMPERATURE = float(os.getenv("HF_TEMPERATURE", "0.2"))
TOP_P = float(os.getenv("HF_TOP_P", "0.9"))
# Historical alias used by main.py meta lines.
CONFIGURED_MODEL = HF_SPACE_ID
MAX_HISTORY = 20
MAX_YAML_CHARS = 24000
MAX_DIAGNOSTIC_CALLS = 3

CLUSTER_TOOLS = [{
    "type": "function",
    "function": {
        "name": "inspect_cluster",
        "description": "Inspect current OpenShift/Kubernetes state with allowlisted read-only Kubernetes API calls. MUST call this for requests to list/check current cluster data. For current Pod events, use resource=events and object_kind=Pod; omit filters to list all accessible namespaces, or set namespace/name if provided. Never returns Secrets, environment variables, or arbitrary YAML.",
        "parameters": {
            "type": "object",
            "properties": {
                "resource": {"type": "string", "enum": ["pods", "pod_logs", "events", "nodes", "deployments", "services", "pvc", "routes"]},
                "namespace": {"type": "string", "description": "Optional namespace filter."},
                "name": {"type": "string", "description": "Optional exact resource name filter."},
                "object_kind": {"type": "string", "enum": ["Pod"], "description": "For events, optionally return only events whose involved object is a Pod."},
            },
            "required": ["resource"],
        },
    },
}]

_health_cache: tuple[float, dict[str, Any]] | None = None

# Wake-up attempts are rate-limited so a health poll cannot hammer restarts.
_last_wake: float = 0.0


class OllamaUnavailable(RuntimeError):
    """Raised when the HF ZeroGPU Space chat backend cannot serve a request."""

    pass


async def wake_space_if_needed() -> bool:
    """Restart a PAUSED/STOPPED ZeroGPU Space once per cooldown window.

    Needs HF_TOKEN with write access; public read-only tokens cannot restart."""
    global _last_wake
    if not HF_TOKEN or time.time() - _last_wake < 120:
        return False
    _last_wake = time.time()
    try:
        async with httpx.AsyncClient(timeout=15.0) as client:
            response = await client.post(
                f"{HF_SPACE_STAGE_URL}/{HF_SPACE_ID}/restart",
                headers={"Authorization": f"Bearer {HF_TOKEN}"},
            )
            return response.status_code < 300
    except httpx.HTTPError:
        return False


async def ollama_health(force: bool = False) -> dict[str, Any]:
    """Report HF Space readiness (called ollama_health for API compatibility)."""
    global _health_cache
    if not force and _health_cache and time.time() - _health_cache[0] < 15:
        return _health_cache[1]
    stage = ""
    error = ""
    try:
        async with httpx.AsyncClient(timeout=8.0) as client:
            response = await client.get(
                f"{HF_SPACE_STAGE_URL}/{HF_SPACE_ID}",
                headers=({"Authorization": f"Bearer {HF_TOKEN}"} if HF_TOKEN else {}),
            )
            response.raise_for_status()
            data = response.json()
            runtime = data.get("runtime") or {}
            stage = str(runtime.get("stage") or "")
    except Exception as exc:
        error = _short_error(exc)

    ok = stage == "RUNNING"
    if not ok and not error and stage in {"PAUSED", "STOPPED", "RUNTIME_ERROR"}:
        await wake_space_if_needed()
    error = error or ("" if ok else _stage_message(stage))
    payload = {
        "ok": ok,
        "host": HF_SPACE_ID,
        "provider": "hf",
        "stage": stage,
        "configured_model": HF_SPACE_ID,
        "model": HF_SPACE_ID,
        "models": [HF_SPACE_ID],
        "error": error,
    }
    _health_cache = (time.time(), payload)
    return payload


def _stage_message(stage: str) -> str:
    return {
        "SLEEPING": "The Space is sleeping; it will wake on the next interaction.",
        "PAUSED": "The Space is paused. Resume it from the Space settings page.",
        "STOPPED": "The Space is stopped. Restart it from the Space settings page.",
        "BUILDING": "The Space is building (a fresh boot downloads the base model; this takes a few minutes).",
        "BUILD_ERROR": "The Space failed to build. Check the build log.",
        "RUNTIME_ERROR": "The Space hit a runtime error. Check the Space log.",
        "STARTING": "The Space is starting up.",
        "RESTARTING": "The Space is restarting.",
    }.get(stage, f"The Space is not running (stage: {stage or 'unknown'}).")


def _short_error(exc: Exception) -> str:
    text = str(exc).replace("\n", " ").strip()
    return text[:260] if text else exc.__class__.__name__


# Keep the historical name importable for any code that still references it.
OllamaHealth = dict


class _ThinkSplitter:
    """Stream-machinery for Qwen3 <think>...</think> markers.

Chunks may arrive split mid-tag, so a trailing fragment that could grow into an
open/close marker is held back until the next chunk resolves it."""

    _OPEN = "<think>"
    _CLOSE = "</think>"

    def __init__(self) -> None:
        self.in_think = False
        self._buf = ""

    def feed(self, chunk: str) -> list[tuple[str, str]]:
        events: list[tuple[str, str]] = []
        if not chunk:
            return events
        self._buf += chunk
        while self._buf:
            if self.in_think:
                end = self._buf.find(self._CLOSE)
                if end != -1:
                    head, self._buf = self._buf[:end], self._buf[end + len(self._CLOSE):]
                    self.in_think = False
                    if head:
                        events.append(("thinking", head))
                    continue
                if len(self._buf) > len(self._CLOSE) or self._CLOSE.startswith(self._buf) is False:
                    # Cannot be the start of a close marker: emit by holding back
                    # any suffix that might become one.
                    safe = len(self._buf) - min(len(self._CLOSE) - 1, len(self._buf))
                    if safe > 0:
                        events.append(("thinking", self._buf[:safe]))
                        self._buf = self._buf[safe:]
                break
            start = self._buf.find(self._OPEN)
            if start == -1:
                safe = len(self._buf) - min(len(self._OPEN) - 1, len(self._buf))
                if safe > 0:
                    events.append(("token", self._buf[:safe]))
                    self._buf = self._buf[safe:]
                break
            if start > 0:
                events.append(("token", self._buf[:start]))
                self._buf = self._buf[start + len(self._OPEN):]
                self.in_think = True
        return events

    def flush(self) -> list[tuple[str, str]]:
        events = []
        if self._buf:
            events.append(("thinking" if self.in_think else "token", self._buf))
            self._buf = ""
        return events


def _sync_client() -> Any:
    """Build a gradio_client for the Space (runs in a worker thread)."""
    from gradio_client import Client

    try:
        return Client(HF_SPACE_ID, token=HF_TOKEN or None, verbose=False)
    except TypeError:  # gradio_client<2 style kwarg
        return Client(HF_SPACE_ID, hf_token=HF_TOKEN or None, verbose=False)


def _assemble_messages(messages: list[dict[str, Any]]) -> tuple[str, list[dict[str, str]], str]:
    """Split KubeAssist messages into Space-facing (question, history, system)."""
    system_parts = [str(m["content"]) for m in messages if m.get("role") == "system" and str(m.get("content") or "").strip()]
    convo = [m for m in messages if m.get("role") in {"user", "assistant"} and str(m.get("content") or "").strip()]
    if not convo:
        raise OllamaUnavailable("Nothing to send: no user/assistant turns in the request.")
    question = str(convo[-1]["content"])[:12000]
    history = [
        {"role": str(m["role"]), "content": str(m["content"])[:12000]}
        for m in convo[:-1]
    ][-MAX_HISTORY:]
    system_prompt = "\n\n".join(system_parts)[-8000:] or "You are KubeAssist, a helpful Kubernetes and OpenShift assistant."
    return question, history, system_prompt


def _embed_history(question: str, history: list[dict[str, str]]) -> str:
    """Render prior turns into the message text for Spaces without a history param."""
    if not history:
        return question
    lines = []
    for turn in history[-8:]:
        prefix = "User" if turn.get("role") == "user" else "Assistant"
        content = str(turn.get("content") or "").strip()
        if content:
            lines.append(f"{prefix}: {content}")
    return (
        "Previous conversation turns (context only; answer the current message):\n\n"
        + "\n\n".join(lines)
        + "\n\nCurrent user message:\n"
        + question
    )


def _chat_params(client: Any) -> list[dict[str, Any]] | None:
    """Parameter metadata of the Space /chat endpoint (None when undetectable)."""
    try:
        info = client.view_api(return_format="dict", print_info=False) or {}
        endpoints = info.get("named_endpoints") or {}
        params = (endpoints.get("/chat") or {}).get("parameters") or []
        return params or None
    except Exception:
        return None


def _prepare_call(messages: list[dict[str, Any]]) -> dict[str, Any]:
    """Build the /chat call for whatever parameter set the Space exposes.

    Returns {"client", "args", "has_history"}; call with client.submit/args."""
    question, history, system_prompt = _assemble_messages(messages)
    client = _sync_client()
    params = _chat_params(client)
    flags: list[str] = []
    has_history = False
    if params is None:
        # Documented API: message, system_prompt, max_new_tokens, temperature,
        # top_p, enable_thinking (current Space).
        flags = ["message", "system_prompt", "max_new_tokens", "temperature", "top_p", "enable_thinking"]
    else:
        for param in params:
            label = str(param.get("label") or "").lower()
            if "history" in label or "chat history" in label or (param.get("component") or "").lower() == "chatbot":
                flags.append("history")
                has_history = True
            elif "system" in label:
                flags.append("system_prompt")
            elif "max new tokens" in label:
                flags.append("max_new_tokens")
            elif "temperature" in label:
                flags.append("temperature")
            elif "top" in label and ("p" in label or "-" in label):
                flags.append("top_p")
            elif "thinking" in label:
                flags.append("enable_thinking")
            else:
                flags.append("message")
    final_question = question if has_history else _embed_history(question, history)
    values: dict[str, Any] = {
        "message": final_question,
        "history": history,
        "system_prompt": system_prompt,
        "max_new_tokens": MAX_NEW_TOKENS,
        "temperature": TEMPERATURE,
        "top_p": TOP_P,
        "enable_thinking": False,
    }
    args = [values.get(flag) for flag in flags]
    return {"client": client, "args": args, "has_history": has_history}


async def stream_hf(
    messages: list[dict[str, Any]], model: str = "",
) -> AsyncIterator[dict[str, str]]:
    """Stream Space generation as events: {"type": "thinking"|"token", "content": ...}."""
    call = await asyncio.to_thread(_prepare_call, messages)
    client = call["client"]

    def run() -> Any:
        return client.submit(*call["args"], api_name="/chat")

    job = await asyncio.to_thread(run)
    splitter = _ThinkSplitter()
    last_len = 0
    queue: asyncio.Queue[Any] = asyncio.Queue(maxsize=256)
    _SENTINEL = object()

    async def pump() -> None:
        # gradio_client's streaming iterator is synchronous and blocking, so it
        # runs in a worker thread that pushes cumulative partials into the queue.
        def produce() -> None:
            try:
                for partial in job.outputs():
                    queue.put_nowait(partial)
            except BaseException as exc:  # noqa: BLE001 - forwarded to the consumer
                queue.put_nowait(exc)
            finally:
                queue.put_nowait(_SENTINEL)

        await asyncio.to_thread(produce)

    delivery = asyncio.ensure_future(pump())
    emitted_total = 0
    try:
        while True:
            item = await asyncio.wait_for(queue.get(), timeout=REQUEST_TIMEOUT)
            if item is _SENTINEL:
                break
            if isinstance(item, BaseException):
                raise OllamaUnavailable(_short_error(item)) from item
            text = item if isinstance(item, str) else str(item)
            # The Space yields cumulative partials for each new token.
            chunk = text[last_len:]
            last_len = len(text)
            for kind, piece in splitter.feed(chunk):
                emitted_total += len(piece)
                yield {"type": kind, "content": piece}
        if emitted_total == 0:
            # Streaming yielded nothing (fast/short generation): take the final
            # result directly.
            try:
                final = await asyncio.to_thread(job.result)
            except Exception as exc:
                raise OllamaUnavailable(_short_error(exc)) from exc
            text = final if isinstance(final, str) else str(final)
            chunk = text[last_len:]
            for kind, piece in splitter.feed(chunk):
                yield {"type": kind, "content": piece}
        for kind, piece in splitter.flush():
            yield {"type": kind, "content": piece}
    except asyncio.TimeoutError as exc:
        raise OllamaUnavailable(f"The Space did not stream within {REQUEST_TIMEOUT:.0f}s.") from exc
    except OllamaUnavailable:
        raise
    except Exception as exc:
        raise OllamaUnavailable(_short_error(exc)) from exc
    finally:
        delivery.cancel()


async def hf_complete(messages: list[dict[str, Any]]) -> str:
    """Blocking completion for briefing endpoints."""
    call = await asyncio.to_thread(_prepare_call, messages)
    client = call["client"]

    def run() -> Any:
        return client.predict(*call["args"], api_name="/chat")

    try:
        result = await asyncio.to_thread(run)
        if isinstance(result, (list, tuple)) and result:
            tail = result[-1]
            if isinstance(tail, dict):
                text = str(tail.get("content") or "")
            else:
                text = str(tail)
        else:
            text = str(result)
    except Exception as exc:
        raise OllamaUnavailable(_short_error(exc)) from exc
    return strip_thinking(text).strip()


async def stream_cluster_assisted(
    messages: list[dict[str, Any]], model: str, session: Session,
) -> AsyncIterator[dict[str, str]]:
    """HF Space loop for connected clusters.

    The Space speaks plain chat (no OpenAI-style tool calls), so cluster work is
    grounded through the inventory digest already embedded in `messages`; the
    read-only checks live behind activities for Groq. Label the grounding step,
    then stream the grounded answer."""
    yield {"type": "activity", "content": "Grounding the answer in the live cluster inventory"}
    async for event in stream_hf(messages, model):
        yield event



_THINK_OPEN = "<think>"
_THINK_CLOSE = "</think>"


def split_thinking(text: str) -> tuple[str, str]:
    """Pull an inline <think>...</think> section out of a completed answer.

    Returns (thinking, answer). A dangling open tag (stream cut off) is removed too."""
    if not text:
        return "", ""
    match = re.search("<think>(.*?)</think>", text, re.DOTALL)
    if match:
        thinking = match.group(1).strip()
        answer = (text[:match.start()] + text[match.end():]).strip()
        return thinking, answer
    if _THINK_OPEN in text:
        thinking = text.split(_THINK_OPEN, 1)[1].strip()
        return thinking, ""
    return "", text


def strip_thinking(text: str) -> str:
    return split_thinking(text)[1]


async def stream_groq_cluster_assisted(
    messages: list[dict[str, Any]], session: Session, model: str | None = None,
) -> AsyncIterator[dict[str, str]]:
    """Groq loop with unbounded model wait and a strict read-only tool-call cap."""
    from . import rag

    model = model or rag.MODEL
    transcript: list[dict[str, Any]] = list(messages)
    calls_used = 0
    while True:
        tools = CLUSTER_TOOLS if calls_used < MAX_DIAGNOSTIC_CALLS else None
        try:
            message = await rag.complete(
                transcript, tools,
                model=model,
            )
        except rag.GroqRequestTooLarge:
            # The prompt exceeds this model's input-token window. Try the larger
            # default Groq model first, then a compacted transcript, before the
            # caller falls back to the HF Space model.
            if model != rag.MODEL:
                yield {"type": "activity", "content": f"{model} rejected the prompt as too large; switching to {rag.MODEL}"}
                model = rag.MODEL
                try:
                    message = await rag.complete(transcript, tools, model=model)
                except rag.GroqRequestTooLarge:
                    yield {"type": "activity", "content": "Trimming the cluster context to fit the model limit"}
                    message = await rag.complete(rag.compact_messages(transcript), tools, model=model)
            else:
                yield {"type": "activity", "content": "Prompt exceeds the model context limit; trimming and retrying"}
                message = await rag.complete(rag.compact_messages(transcript), tools, model=model)
            yield {"type": "meta", "model": model, "offline": False}
        requested_calls = message.get("tool_calls") or []
        if calls_used >= MAX_DIAGNOSTIC_CALLS:
            content = str(message.get("content") or "")
            thinking, answer = split_thinking(content)
            reasoning = str(message.get("reasoning") or "").strip() or thinking
            if reasoning:
                yield {"type": "thinking", "content": reasoning}
            yield {"type": "token", "content": answer or "I completed the three read-only checks and will summarize the evidence collected."}
            return
        if not requested_calls:
            content = str(message.get("content") or "")
            thinking, answer = split_thinking(content)
            reasoning = str(message.get("reasoning") or "").strip() or thinking
            if reasoning:
                yield {"type": "thinking", "content": reasoning}
            if answer:
                yield {"type": "token", "content": answer}
            return

        calls = requested_calls[: max(0, MAX_DIAGNOSTIC_CALLS - calls_used)]
        # Preserve the exact OpenAI-compatible call IDs so Groq can match each result.
        transcript.append({"role": "assistant", "content": message.get("content"), "tool_calls": calls})
        for call in calls:
            if calls_used >= MAX_DIAGNOSTIC_CALLS:
                break
            fn = call.get("function") or {}
            args = fn.get("arguments") or {}
            if isinstance(args, str):
                try:
                    args = json.loads(args)
                except json.JSONDecodeError:
                    args = {}
            if fn.get("name") != "inspect_cluster" or not isinstance(args, dict):
                result = {"error": "Unsupported diagnostic request. Only inspect_cluster is available."}
                label = "Rejected unsupported diagnostic request"
            else:
                resource, namespace, name, object_kind = args.get("resource"), args.get("namespace"), args.get("name"), args.get("object_kind")
                allowed = {"pods", "pod_logs", "events", "nodes", "deployments", "services", "pvc", "routes"}
                if resource not in allowed or any(v is not None and (not isinstance(v, str) or len(v) > 128) for v in (namespace, name)) or (resource == "pod_logs" and (not namespace or not name)) or (object_kind is not None and (resource != "events" or object_kind != "Pod")):
                    result = {"error": "Invalid resource or filter. The query was not run."}
                    label = "Rejected invalid diagnostic query"
                else:
                    label = (f"Reading recent logs for {namespace}/{name}" if resource == "pod_logs" else f"Checking {resource}" + (f" in {namespace}" if namespace else " across namespaces") + (f" ({name})" if name else ""))
                    yield {"type": "activity", "content": label}
                    try:
                        result = await asyncio.wait_for(
                            asyncio.to_thread(inspect_cluster_resource, session, resource, namespace, name, object_kind),
                            timeout=12.0,
                        )
                    except asyncio.TimeoutError:
                        result = {"error": "The read-only API query exceeded its 12-second limit."}
                    except Exception as exc:
                        result = {"error": str(exc)[:240]}
                    if result.get("error"):
                        yield {"type": "activity", "content": f"Could not complete {label.lower()}: {result['error']}"}
                    else:
                        detail = f"{len(str(result.get('logs') or '').splitlines())} log lines" if resource == "pod_logs" else f"{result.get('count', len(result.get('items') or []))} results"
                        yield {"type": "activity", "content": f"Completed {label.lower()} · {detail}"}
            calls_used += 1
            transcript.append({"role": "tool", "tool_call_id": call.get("id", ""), "content": json.dumps(result, ensure_ascii=False)[:12000]})

        if calls_used >= MAX_DIAGNOSTIC_CALLS:
            transcript.append({"role": "system", "content": "The diagnostic query limit has been reached. Give your best evidence-based answer from the results already collected; do not request more tools."})
def system_prompt(mode: str) -> str:
    grounding = {
        "cluster": "The user is asking about their connected cluster. Use the supplied cluster inventory as ground truth. Prefer concrete resource names and namespaces. When the user asks for current cluster state or troubleshooting (including pods, pod events, logs, nodes, deployments, services, PVCs, or Routes), you MUST choose and call the relevant inspect_cluster read-only API tool before answering. The model decides which API query is relevant; do not substitute generic command instructions when a live query is available. Never use an oc/kubectl shell command: inspect_cluster calls the authenticated Kubernetes/OpenShift API directly, so no CLI binary is required on the host. Do not expose private chain-of-thought; chat activity shows the checks being performed.",
        "yaml": "The user is asking about a specific Kubernetes manifest. Analyze the exact YAML supplied. Reference field paths precisely.",
        "general": "The user is asking a general Kubernetes question. Be accurate, practical, and explicit about assumptions.",
    }.get(mode, "Be helpful and accurate.")
    return (
        "You are KubeAssist, a senior Kubernetes SRE and cloud-native security engineer embedded in an operations console.\n"
        f"{grounding}\n\n"
        "Rules:\n"
        "- Answer in concise Markdown. Lead with the answer, then supporting detail. Use short headings and bullet lists.\n"
        "- Never invent resources, logs, events, or findings that are not in the supplied context. If data is missing, say what you need.\n"
        "- Never reveal Secret values, tokens, passwords, or private keys. Secret data is redacted by the platform; do not ask for it.\n"
        "- In general Kubernetes guidance, commands may be shown as examples. In connected-cluster mode, prefer the authenticated read-only API tools for live checks and do not tell the user to run a command instead of performing an available API check.\n"
        "- For incidents, structure the answer as: likely causes, checks to run, safest next action. Prioritize evidence from the context.\n"
        "- For security questions, order recommendations by exploitability and blast radius.\n"
        "- In connected-cluster mode, use inspect_cluster for live-data and troubleshooting requests. For pod events, request resource=events and object_kind=Pod; include a namespace and/or exact pod name when known. Use additional checks only when evidence calls for them. Each call uses the Kubernetes/OpenShift API directly, never a local oc/kubectl process.\n"
        "- All diagnostic tools are read-only and allowlisted. Never attempt writes, arbitrary shell execution, exec into containers, or secret retrieval. The API limits troubleshooting to three diagnostic calls and a fixed time budget; stop when the tool limit is reached. Never claim a check ran unless its tool result confirms it.\n"
    )


def _workloads(snapshot: dict[str, Any]) -> list[dict[str, Any]]:
    manifests = snapshot.get("_manifests") or {}
    rows = []
    for rid, manifest in manifests.items():
        if manifest.get("kind") in {"Deployment", "StatefulSet", "DaemonSet", "CronJob", "Job"}:
            rows.append((rid, manifest))
    return rows


def cluster_digest(snapshot: dict[str, Any], *, include_events: bool = True, max_workloads: int = 50) -> str:
    cluster = snapshot.get("cluster") or {}
    stats = snapshot.get("stats") or {}
    lines = [
        f"Cluster: {cluster.get('name')} ({cluster.get('provider') or 'Kubernetes'} {cluster.get('version') or ''})".strip(),
        f"Health score: {stats.get('health_score')}% · {stats.get('nodes')} nodes · {stats.get('namespaces')} namespaces · {stats.get('pods')} pods ({stats.get('ready_pods')} ready) · {stats.get('workloads')} workloads · {stats.get('services')} services · {stats.get('ingresses')} ingresses",
        f"Resource inventory: {stats.get('resources')} objects · {stats.get('secrets')} secrets (values redacted) · {stats.get('network_policies')} network policies",
    ]
    limitations = [str(warning) for warning in (snapshot.get("warnings") or []) if re.search(r"forbidden|not permitted|access denied|not accessible", str(warning), re.I)]
    if limitations:
        lines.append("Inventory permission limits (do not interpret missing resources as zero): " + "; ".join(limitations[:12]))
    nodes = snapshot.get("nodes") or []
    if nodes:
        lines.append("Nodes:")
        for node in nodes[:12]:
            lines.append(
                f"- {node.get('name')}: {node.get('status')} · roles={','.join(node.get('roles') or [])} · "
                f"{node.get('pods')} pods · cpu={node.get('cpu')} mem={node.get('memory')}"
            )
    namespaces = snapshot.get("namespaces") or []
    if namespaces:
        lines.append("Namespaces: " + ", ".join(
            f"{ns.get('name')} ({ns.get('ready_pods')}/{ns.get('pods')} pods ready)" for ns in namespaces[:20]
        ))
    rows = _workloads(snapshot)
    if rows:
        lines.append("Workloads:")
        for _, manifest in rows[:max_workloads]:
            meta = manifest.get("metadata") or {}
            status = manifest.get("status") or {}
            spec = manifest.get("spec") or {}
            kind = manifest.get("kind")
            desired = spec.get("replicas", status.get("desiredNumberScheduled", ""))
            ready = status.get("readyReplicas", status.get("numberReady", ""))
            if kind == "CronJob":
                ready_text = f"schedule={spec.get('schedule')}"
            elif kind == "Job":
                ready_text = f"succeeded={status.get('succeeded', 0)}"
            else:
                ready_text = f"{ready}/{desired} ready"
            images = []
            spec_template = (
                ((spec.get("template") or {}).get("spec"))
                or ((((spec.get("jobTemplate") or {}).get("spec") or {}).get("template") or {}).get("spec"))
                or {}
            )
            for container in (spec_template.get("containers") or [])[:3]:
                if container.get("image"):
                    images.append(container["image"])
            lines.append(
                f"- {meta.get('namespace')}/{meta.get('name')} {kind} · {ready_text}"
                + (f" · {', '.join(images)}" if images else "")
            )
    services = snapshot.get("resources") or []
    svc_rows = [r for r in services if r.get("kind") == "Service"]
    if svc_rows:
        lines.append("Services: " + ", ".join(
            f"{r.get('namespace')}/{r.get('name')} ({r.get('summary')})" for r in svc_rows[:24]
        ))
    ing_rows = [r for r in services if r.get("kind") == "Ingress"]
    if ing_rows:
        lines.append("Ingresses: " + ", ".join(
            f"{r.get('namespace')}/{r.get('name')} ({r.get('summary')})" for r in ing_rows[:16]
        ))
    unhealthy = snapshot.get("unhealthy") or []
    if unhealthy:
        lines.append("Unhealthy workloads: " + ", ".join(
            f"{row.get('namespace')}/{row.get('name')} ({row.get('state')})" for row in unhealthy[:20]
        ))
    if include_events:
        events = snapshot.get("events") or []
        if events:
            lines.append("Recent warning events:")
            for event in events[:12]:
                lines.append(
                    f"- {event.get('namespace')}/{event.get('object')} {event.get('reason')}: {str(event.get('message'))[:220]}"
                )
    return "\n".join(lines)


def build_messages(
    mode: str,
    history: list[dict[str, str]],
    snapshot: dict[str, Any] | None,
    manifest: dict[str, Any] | None,
    scan: dict[str, Any] | None = None,
) -> list[dict[str, str]]:
    messages = [{"role": "system", "content": system_prompt(mode)}]
    context_parts: list[str] = []
    if snapshot and mode in {"cluster", "yaml"}:
        context_parts.append("CLUSTER INVENTORY (ground truth):\n" + cluster_digest(snapshot))
    if manifest and mode == "yaml":
        meta = manifest.get("metadata") or {}
        yaml_text = manifest_yaml(manifest)
        if len(yaml_text) > MAX_YAML_CHARS:
            yaml_text = yaml_text[:MAX_YAML_CHARS] + "\n# ... truncated by KubeAssist ..."
        context_parts.append(
            f"SELECTED MANIFEST: {manifest.get('kind')} {meta.get('namespace') or ''}/{meta.get('name') or ''}\n"
            f"```yaml\n{yaml_text}\n```"
        )
    if scan:
        summary = scan.get("summary") or {}
        top = (scan.get("findings") or [])[:15]
        lines = [
            "STATIC SECURITY SCAN (deterministic, ground truth):",
            f"Risk {summary.get('risk_score')}/100 (grade {summary.get('grade')}), {summary.get('total')} findings: "
            f"{summary.get('critical')} critical, {summary.get('high')} high, {summary.get('medium')} medium, {summary.get('low')} low.",
        ]
        for finding in top:
            resource = finding.get("resource") or {}
            lines.append(
                f"- [{finding.get('severity')}] {resource.get('namespace')}/{resource.get('name')} {resource.get('kind')}: "
                f"{finding.get('title')} — {finding.get('remediation')}"
            )
        context_parts.append("\n".join(lines))
    if context_parts:
        messages.append({"role": "system", "content": "\n\n".join(context_parts)})
    cleaned: list[dict[str, str]] = []
    for message in history[-MAX_HISTORY:]:
        role = message.get("role")
        content = str(message.get("content") or "")[:12000]
        if role in {"user", "assistant"} and content.strip():
            cleaned.append({"role": role, "content": content})
    messages.extend(cleaned)
    while messages and messages[-1]["role"] != "user":
        messages.pop()
    return messages


async def answer_once(messages: list[dict[str, str]]) -> tuple[str, str, bool]:
    """Return (content, model, offline) for AI briefing endpoints."""
    health = await ollama_health()
    if not health.get("ok"):
        raise OllamaUnavailable(health.get("error") or "The HF Space is not running.")
    try:
        content = await hf_complete(messages)
        if content.strip():
            return content.strip(), health["model"], False
    except OllamaUnavailable:
        raise
    except Exception as exc:
        raise OllamaUnavailable(_short_error(exc)) from exc
    raise OllamaUnavailable("The model returned an empty response.")


async def infrastructure_brief(snapshot: dict[str, Any], scan: dict[str, Any] | None) -> dict[str, Any]:
    digest = cluster_digest(snapshot)
    prompt = (
        "Produce an infrastructure briefing for the operator of this cluster. Use exactly this structure:\n"
        "## Posture\nTwo or three sentences on overall health.\n"
        "## What needs attention\n3-5 bullets, most urgent first, with resource names.\n"
        "## Suggested next moves\n3 concrete actions.\n"
        "Do not invent data. Keep it under 260 words.\n\n" + digest
    )
    if scan:
        summary = scan.get("summary") or {}
        prompt += (
            f"\n\nSecurity scan: risk {summary.get('risk_score')}/100, grade {summary.get('grade')}, "
            f"{summary.get('critical')} critical / {summary.get('high')} high findings. "
            "Mention security posture briefly, but do not repeat every finding."
        )
    messages = [
        {"role": "system", "content": system_prompt("cluster")},
        {"role": "user", "content": prompt},
    ]
    try:
        content, model, _ = await answer_once(messages)
        return {"summary": content, "model": model, "offline": False, "generated_at": _now()}
    except OllamaUnavailable as exc:
        return {
            "summary": offline_infrastructure_brief(snapshot, scan),
            "model": "local heuristic",
            "offline": True,
            "error": str(exc),
            "generated_at": _now(),
        }


async def security_brief(snapshot: dict[str, Any], scan: dict[str, Any]) -> dict[str, Any]:
    findings = scan.get("findings") or []
    summary = scan.get("summary") or {}
    lines = [
        "Static scan findings, already ordered by severity:",
        f"Risk {summary.get('risk_score')}/100 (grade {summary.get('grade')}); "
        f"{summary.get('critical')} critical, {summary.get('high')} high, {summary.get('medium')} medium, {summary.get('low')} low.",
    ]
    for finding in findings[:25]:
        resource = finding.get("resource") or {}
        lines.append(
            f"- [{finding.get('severity')}] {resource.get('kind')} {resource.get('namespace')}/{resource.get('name')}: "
            f"{finding.get('title')}. Evidence: {finding.get('evidence')}. Fix: {finding.get('remediation')}"
        )
    prompt = (
        "Create a remediation plan from these deterministic Kubernetes security findings. "
        "Structure:\n## Priority actions\n5 numbered actions, highest risk first, each naming resources affected.\n"
        "## Quick wins\n3 bullets that reduce exposure with low operational risk.\n"
        "Do not invent findings. Do not include secrets. Keep it under 280 words.\n\n" + "\n".join(lines)
    )
    messages = [
        {"role": "system", "content": system_prompt("cluster")},
        {"role": "user", "content": prompt},
    ]
    try:
        content, model, _ = await answer_once(messages)
        return {"summary": content, "model": model, "offline": False, "generated_at": _now()}
    except OllamaUnavailable as exc:
        return {
            "summary": offline_security_brief(scan),
            "model": "local heuristic",
            "offline": True,
            "error": str(exc),
            "generated_at": _now(),
        }


def offline_reply(
    question: str,
    mode: str,
    snapshot: dict[str, Any] | None,
    manifest: dict[str, Any] | None,
    scan: dict[str, Any] | None,
    reason: str,
) -> str:
    q = question.lower()
    preface = (
        "> **Local analysis mode** — the HF Space is not reachable, so this answer comes from deterministic "
        "checks and your cluster inventory, not a language model.\n\n"
    )
    if mode == "yaml" and manifest:
        meta = manifest.get("metadata") or {}
        body = [
            f"### {manifest.get('kind')} `{meta.get('namespace', '')}/{meta.get('name', '')}`",
            "",
        ]
        if scan:
            summary = scan.get("summary") or {}
            findings = scan.get("findings") or []
            body.append(
                f"Static analysis found **{summary.get('total', 0)} issues** "
                f"(risk {summary.get('risk_score', 0)}/100, grade {summary.get('grade', 'A')})."
            )
            if findings:
                body.append("")
                for finding in findings[:8]:
                    body.append(f"- **{finding['severity'].upper()}** · {finding['title']} — {finding['remediation']}")
            else:
                body.append("No high-signal issues matched the built-in checks. This is not a full audit.")
        else:
            body.append("Run **Scan this manifest** for deterministic security checks.")
        if "network" in q:
            body.append("\nA default-deny NetworkPolicy plus explicit allows is the safest baseline.")
        elif "resource" in q or "limit" in q:
            body.append("\nSet CPU and memory requests/limits on every container, then tune from observed usage.")
        body.append("\n\nSwitch the chat provider to Groq (or start the HF Space) for model-written explanations and fixes.")
        return preface + "\n".join(body)

    if mode == "cluster" and snapshot:
        stats = snapshot.get("stats") or {}
        cluster = snapshot.get("cluster") or {}
        warnings = [str(warning) for warning in (snapshot.get("warnings") or [])]
        limited = lambda *terms: any(any(term in warning.lower() for term in terms) and re.search(r"forbidden|not permitted|access denied|not accessible|403", warning, re.I) for warning in warnings)
        node_limited = limited("node")
        pod_limited = limited("pod")
        workload_limited = limited("deployment", "statefulset", "daemonset", "cronjob", "job", "replicaset")
        inventory_limited = node_limited or pod_limited or workload_limited
        health_text = "unknown (inventory access is restricted)" if inventory_limited else f"{stats.get('health_score')}%"
        nodes_text = "not visible (RBAC restriction)" if node_limited else f"{stats.get('ready_nodes')}/{stats.get('nodes')} ready"
        pods_text = "not visible (RBAC restriction)" if pod_limited else f"{stats.get('ready_pods')}/{stats.get('pods')} ready"
        workloads_text = "partially visible (RBAC restriction)" if workload_limited else f"{stats.get('ready_workloads')}/{stats.get('workloads')} fully ready"
        body = [
            f"### {cluster.get('name')} at a glance",
            "",
            f"- Health: **{health_text}**",
            f"- Nodes: **{nodes_text}**",
            f"- Pods: **{pods_text}**",
            f"- Workloads: **{workloads_text}**",
        ]
        if warnings:
            body.append("\n**Access limitations**")
            body.extend(f"- {warning}" for warning in warnings if re.search(r"forbidden|not permitted|access denied|403", warning, re.I))
            body[:] = body[:12]
        unhealthy = snapshot.get("unhealthy") or []
        if unhealthy:
            body.append("\n**Needs attention**")
            for row in unhealthy[:8]:
                body.append(f"- `{row.get('namespace')}/{row.get('name')}` ({row.get('kind')}): {row.get('state')}")
        if any(word in q for word in ("crash", "pending", "not ready", "unhealthy", "broken", "fail")):
            body.extend(
                [
                    "",
                    "**Triage path**",
                    "1. `kubectl describe pod <pod> -n <namespace>` — inspect Events at the bottom.",
                    "2. `kubectl logs <pod> -n <namespace> --previous` — read the crashed container's last logs.",
                    "3. Check image pulls, missing Secrets/ConfigMaps, resource pressure, and node taints.",
                ]
            )
        if any(word in q for word in ("security", "vuln", "harden", "risk")):
            body.append("\nOpen **Security** and run a scan to see deterministic findings across all manifests.")
        if scan:
            summary = scan.get("summary") or {}
            body.append(
                f"\n**Security posture:** risk {summary.get('risk_score')}/100, grade {summary.get('grade')}, "
                f"{summary.get('critical')} critical and {summary.get('high')} high findings."
            )
        body.append("\n\nStart the HF Space (or switch the provider to Groq) for full conversational analysis.")
        return preface + "\n".join(body)

    general = [
        "> **Local analysis mode** — no model provider is available. Configure Groq or the HF Space.",
        "",
        "I can still help with deterministic tasks inside KubeAssist:",
        "- Explore your cluster topology and workload health",
        "- Scan every manifest for security misconfigurations",
        "- Filter and inspect YAML",
        "",
    ]
    if any(word in q for word in ("deployment", "statefulset")):
        general.extend(
            [
                "**Deployment vs StatefulSet**",
                "- A Deployment manages interchangeable replicas with random pod names and no stable identity.",
                "- A StatefulSet provides stable pod names, ordered rollout, and optional per-pod storage. Use it for databases and clustered systems.",
                "- For stateless APIs and web frontends, a Deployment is almost always the right choice.",
            ]
        )
    elif "networkpolicy" in q.replace(" ", ""):
        general.extend(
            [
                "**NetworkPolicy baseline** — default deny, then explicit allows:",
                "```yaml\napiVersion: networking.k8s.io/v1\nkind: NetworkPolicy\nmetadata:\n  name: default-deny\n  namespace: app\nspec:\n  podSelector: {}\n  policyTypes: [Ingress, Egress]\n```",
                "Then add allows for DNS egress and the specific service-to-service flows you need.",
            ]
        )
    elif any(word in q for word in ("ingress", "tls", "https")):
        general.extend(
            [
                "For TLS at the edge, attach a certificate Secret in the Ingress `spec.tls` block and redirect HTTP to HTTPS at the ingress controller. Keep backend traffic on ClusterIP services.",
            ]
        )
    else:
        general.append(
            f"You asked: “{question.strip()}”. Model inference is unavailable, so I cannot give a grounded answer to that question right now."
        )
    general.append(f"\n_HF Space error: {reason[:180]}_")
    return "\n".join(general)


def offline_infrastructure_brief(snapshot: dict[str, Any], scan: dict[str, Any] | None) -> str:
    cluster = snapshot.get("cluster") or {}
    stats = snapshot.get("stats") or {}
    unhealthy = snapshot.get("unhealthy") or []
    nodes = snapshot.get("nodes") or []
    not_ready_nodes = [node for node in nodes if node.get("status") != "Ready"]
    lines = [
        "## Posture",
        f"**{cluster.get('name')}** scores **{stats.get('health_score')}%** on availability. "
        f"{stats.get('ready_workloads')} of {stats.get('workloads')} workloads are fully ready across "
        f"{stats.get('namespaces')} namespaces.",
        "",
        "## What needs attention",
    ]
    issues = 0
    for row in unhealthy[:5]:
        lines.append(f"- `{row.get('namespace')}/{row.get('name')}` ({row.get('kind')}) is {row.get('state')}.")
        issues += 1
    for node in not_ready_nodes[:3]:
        lines.append(f"- Node **{node.get('name')}** is {node.get('status')}.")
        issues += 1
    if scan:
        summary = scan.get("summary") or {}
        if summary.get("critical") or summary.get("high"):
            lines.append(
                f"- Security scan found **{summary.get('critical', 0)} critical** and **{summary.get('high', 0)} high** findings "
                f"(risk {summary.get('risk_score')}/100)."
            )
            issues += 1
    if not issues:
        lines.append("- No degraded workloads or failing nodes were detected in the current snapshot.")
    lines.extend(["", "## Suggested next moves"])
    if unhealthy:
        first = unhealthy[0]
        lines.append(
            f"1. Inspect `{first.get('namespace')}/{first.get('name')}` with `kubectl describe` and previous container logs."
        )
    else:
        lines.append("1. Validate that probes and resource limits match observed production behavior.")
    if scan and (scan.get("summary") or {}).get("critical"):
        lines.append("2. Remove privileged containers and host mounts before addressing lower-severity hygiene issues.")
    else:
        lines.append("2. Run a security scan from the Security workspace to establish a hardening baseline.")
    lines.append("3. Add NetworkPolicy coverage to namespaces that currently have none.")
    lines.append("\n_No model provider is available; this briefing is generated deterministically from the snapshot._")
    return "\n".join(lines)


def offline_security_brief(scan: dict[str, Any]) -> str:
    summary = scan.get("summary") or {}
    findings = scan.get("findings") or []
    critical = [f for f in findings if f.get("severity") == "critical"]
    high = [f for f in findings if f.get("severity") == "high"]
    lines = [
        f"## Priority actions",
        f"Risk is **{summary.get('risk_score')}/100 (grade {summary.get('grade')})** with "
        f"**{summary.get('critical')} critical** and **{summary.get('high')} high** findings.",
        "",
    ]
    actions = 0
    seen: set[str] = set()
    for finding in critical + high:
        resource = finding.get("resource") or {}
        key = f"{resource.get('namespace')}/{resource.get('name')}/{finding.get('rule_id')}"
        if key in seen:
            continue
        seen.add(key)
        actions += 1
        lines.append(
            f"{actions}. **{finding.get('title')}** in `{resource.get('namespace')}/{resource.get('name')}` — "
            f"{finding.get('remediation')}"
        )
        if actions >= 5:
            break
    if actions == 0:
        lines.append("No critical or high findings were detected. Keep image pinning and probe coverage under review.")
    lines.extend(["", "## Quick wins"])
    lines.append("- Drop all Linux capabilities and set `allowPrivilegeEscalation: false` across workloads.")
    lines.append("- Add default-deny NetworkPolicies to namespaces without coverage.")
    lines.append("- Replace plaintext environment credentials with Secret references and rotate exposed values.")
    lines.append("\n_No model provider is available; this plan is generated deterministically from scan results._")
    return "\n".join(lines)


def _now() -> str:
    from datetime import datetime, timezone

    return datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")
