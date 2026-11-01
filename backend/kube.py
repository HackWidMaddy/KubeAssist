"""Cluster sessions, manifest collection, topology and snapshot building."""

from __future__ import annotations

import copy
import logging
import os
import re
import tempfile
import threading
import time
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any
from urllib.parse import urlparse

import yaml
from kubernetes import client, config
from kubernetes.client.exceptions import ApiException
from kubernetes.dynamic import DynamicClient

log = logging.getLogger("kubeassist.kube")

MAX_RESOURCES = int(os.getenv("KUBEASSIST_MAX_RESOURCES", "1200"))
MAX_NAMESPACES_PER_SNAPSHOT = int(os.getenv("KUBEASSIST_MAX_NAMESPACES_PER_SNAPSHOT", "50"))
SNAPSHOT_TTL = float(os.getenv("KUBEASSIST_SNAPSHOT_TTL", "45"))

# Ordered by how useful each kind is for the console. Secrets are fetched so
# operators can inspect structure, but values are masked before they ever
# leave the process.
RESOURCE_SPECS: list[tuple[str, str]] = [
    ("v1", "Namespace"),
    ("v1", "Node"),
    ("apps/v1", "Deployment"),
    ("apps/v1", "StatefulSet"),
    ("apps/v1", "DaemonSet"),
    ("batch/v1", "CronJob"),
    ("batch/v1", "Job"),
    ("apps/v1", "ReplicaSet"),
    ("v1", "Pod"),
    ("v1", "Service"),
    ("v1", "Ingress"),
    ("networking.k8s.io/v1", "NetworkPolicy"),
    ("v1", "ConfigMap"),
    ("v1", "Secret"),
    ("v1", "ServiceAccount"),
    ("v1", "PersistentVolumeClaim"),
    ("v1", "PersistentVolume"),
    ("autoscaling/v2", "HorizontalPodAutoscaler"),
    ("policy/v1", "PodDisruptionBudget"),
    ("rbac.authorization.k8s.io/v1", "Role"),
    ("rbac.authorization.k8s.io/v1", "RoleBinding"),
    ("rbac.authorization.k8s.io/v1", "ClusterRole"),
    ("rbac.authorization.k8s.io/v1", "ClusterRoleBinding"),
]

WORKLOAD_KINDS = {"Deployment", "StatefulSet", "DaemonSet", "CronJob", "Job"}
GRAPH_WORKLOAD_KINDS = {"Deployment", "StatefulSet", "DaemonSet", "CronJob", "Job"}

STRIPPED_METADATA = {
    "managedFields",
    "uid",
    "resourceVersion",
    "creationTimestamp",
    "generation",
    "selfLink",
}

SECRET_MASK = "••••••••"


class KubeAssistError(Exception):
    """Base error with a message that is safe to show in the UI."""


class ConnectionFailed(KubeAssistError):
    pass


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def _to_dict(obj: Any) -> dict[str, Any]:
    if isinstance(obj, dict):
        return copy.deepcopy(obj)
    if hasattr(obj, "to_dict"):
        return obj.to_dict()
    return dict(obj)


def _metadata(manifest: dict[str, Any]) -> dict[str, Any]:
    return manifest.get("metadata") or {}


def resource_id(kind: str, namespace: str | None, name: str) -> str:
    return f"{kind}:{namespace or '_'}:{name}"


def _friendly_api_error(exc: Exception) -> str:
    if isinstance(exc, ApiException):
        detail = ""
        if exc.body:
            try:
                body = yaml.safe_load(exc.body)
                detail = (body.get("message") or "") if isinstance(body, dict) else ""
            except Exception:
                detail = str(exc.body)[:240]
        reason = exc.reason or "request failed"
        if exc.status == 401:
            return "Authentication failed (401). Check the token or kubeconfig credentials."
        if exc.status == 403:
            return f"Connected, but access is forbidden (403): {detail or 'the identity lacks permission'}"
        return f"Kubernetes API {exc.status} {reason}: {detail}".strip()
    message = str(exc)
    if "Name or service not known" in message or "getaddrinfo" in message:
        return "The API server hostname could not be resolved. Check the URL and your network/VPN."
    if "Connection refused" in message:
        return "The API server refused the connection. Check the URL, port, and that the cluster is reachable."
    if "certificate" in message.lower():
        return f"TLS verification failed: {message}. Provide the cluster CA or enable 'Skip TLS verification' for lab clusters."
    return message


def _normalize_server(server: str) -> str:
    server = server.strip()
    if not server:
        raise ConnectionFailed("API server URL is required.")
    if not re.match(r"^https?://", server):
        server = "https://" + server
    return server.rstrip("/")


@dataclass
class Session:
    id: str
    mode: str
    name: str
    credentials: dict[str, Any]
    meta: dict[str, Any] = field(default_factory=dict)
    created_at: float = field(default_factory=time.time)
    lock: threading.Lock = field(default_factory=threading.Lock)
    snapshot: dict[str, Any] | None = None
    snapshot_at: float = 0.0
    ca_file: str | None = None
    last_scan: dict[str, Any] | None = None

    @property
    def is_demo(self) -> bool:
        return self.mode == "demo"


class SessionStore:
    def __init__(self) -> None:
        self._sessions: dict[str, Session] = {}
        self._lock = threading.Lock()

    def create(self, session: Session) -> Session:
        with self._lock:
            self._sessions[session.id] = session
        return session

    def get(self, session_id: str | None) -> Session:
        if not session_id:
            raise KeyError("No cluster session was supplied.")
        with self._lock:
            session = self._sessions.get(session_id)
        if not session:
            raise KeyError("This cluster session is no longer active. Connect the cluster again.")
        return session

    def delete(self, session_id: str) -> None:
        with self._lock:
            session = self._sessions.pop(session_id, None)
        if session:
            cleanup_session(session)


store = SessionStore()


def cleanup_session(session: Session) -> None:
    if session.ca_file:
        try:
            os.unlink(session.ca_file)
        except OSError:
            pass


def _api_client(session: Session) -> client.ApiClient:
    # The Kubernetes client otherwise inherits ambient HTTP(S)_PROXY settings.
    # Local development environments may set a dead proxy that blocks cluster access.
    # Opt into a proxy explicitly with KUBEASSIST_CLUSTER_PROXY or kubeconfig proxy-url.
    configuration = client.Configuration(proxy=os.getenv("KUBEASSIST_CLUSTER_PROXY", ""))
    if session.is_demo:
        raise ConnectionFailed("Demo sessions do not use the Kubernetes API.")

    if session.mode == "kubeconfig":
        kubeconfig = session.credentials.get("kubeconfig") or ""
        try:
            config.load_kube_config_from_dict(
                kubeconfig,
                context=session.credentials.get("context") or None,
                client_configuration=configuration,
                persist_config=False,
            )
        except Exception as exc:
            raise ConnectionFailed(f"Could not load the kubeconfig: {_friendly_api_error(exc)}") from exc
        configuration.retries = 0
        return client.ApiClient(configuration)

    configuration.host = _normalize_server(session.credentials.get("server", ""))
    configuration.api_key = {"authorization": session.credentials.get("token", "")}
    configuration.api_key_prefix = {"authorization": "Bearer"}
    configuration.verify_ssl = not bool(session.credentials.get("skip_tls"))
    if configuration.verify_ssl and session.credentials.get("ca_cert"):
        if not session.ca_file:
            handle, path = tempfile.mkstemp(prefix="kubeassist-ca-", suffix=".pem")
            with os.fdopen(handle, "w", encoding="utf-8") as fh:
                fh.write(session.credentials["ca_cert"].replace("\\n", "\n"))
            session.ca_file = path
        configuration.ssl_ca_cert = session.ca_file
    if not configuration.verify_ssl:
        import urllib3

        urllib3.disable_warnings(urllib3.exceptions.InsecureRequestWarning)
    configuration.retries = 0
    return client.ApiClient(configuration)


def _guess_name(mode: str, credentials: dict[str, Any], requested: str | None) -> str:
    if requested and requested.strip():
        return requested.strip()[:80]
    if mode == "demo":
        return "northstar-prod"
    if mode == "kubeconfig":
        try:
            parsed = yaml.safe_load(credentials.get("kubeconfig") or "") or {}
            context = credentials.get("context") or parsed.get("current-context")
            clusters = {c.get("name"): c.get("cluster", {}) for c in parsed.get("clusters", [])}
            contexts = {c.get("name"): c.get("context", {}) for c in parsed.get("contexts", [])}
            cluster_name = contexts.get(context, {}).get("cluster")
            server = clusters.get(cluster_name, {}).get("server", "")
            host = urlparse(server).hostname
            return (context or host or "cluster")[:80]
        except Exception:
            return "cluster"
    host = urlparse(_normalize_server(credentials.get("server", ""))).hostname or "cluster"
    return host[:80]


def create_session(session_id: str, payload: dict[str, Any]) -> Session:
    mode = (payload.get("mode") or "kubeconfig").lower()
    if mode not in {"kubeconfig", "token", "demo"}:
        raise ConnectionFailed("Choose 'kubeconfig', 'token', or 'demo' connection mode.")

    if mode == "demo":
        meta = {
            "name": payload.get("name") or "northstar-prod",
            "server": "demo://northstar-prod",
            "version": "v1.31.4",
            "provider": "KubeAssist demo",
        }
        return store.create(
            Session(id=session_id, mode="demo", name=meta["name"], credentials={}, meta=meta)
        )

    if mode == "kubeconfig":
        kubeconfig = (payload.get("kubeconfig") or "").strip()
        if not kubeconfig:
            raise ConnectionFailed("Paste a kubeconfig or switch to token authentication.")
        try:
            parsed = yaml.safe_load(kubeconfig)
            if not isinstance(parsed, dict) or "clusters" not in parsed:
                raise ValueError("missing clusters")
        except Exception as exc:
            raise ConnectionFailed(f"That does not look like a valid kubeconfig: {_friendly_api_error(exc)}") from exc
        credentials = {"kubeconfig": kubeconfig, "context": payload.get("context") or None}
    else:
        server = _normalize_server(payload.get("server") or "")
        token = (payload.get("token") or "").strip()
        if not token:
            raise ConnectionFailed("A bearer token is required for API server authentication.")
        credentials = {
            "server": server,
            "token": token,
            "ca_cert": payload.get("ca_cert") or "",
            "skip_tls": bool(payload.get("skip_tls")),
        }

    configured_namespaces = payload.get("namespaces") or []
    if isinstance(configured_namespaces, str):
        configured_namespaces = configured_namespaces.split(",")
    if not isinstance(configured_namespaces, list):
        raise ConnectionFailed("Namespace scope must be a comma-separated list of namespace names.")
    scope = sorted({str(name).strip() for name in configured_namespaces if str(name).strip()})
    if len(scope) > MAX_NAMESPACES_PER_SNAPSHOT or any(not re.fullmatch(r"[a-z0-9](?:[-a-z0-9]*[a-z0-9])?", name) for name in scope):
        raise ConnectionFailed(f"Namespace scope accepts up to {MAX_NAMESPACES_PER_SNAPSHOT} valid Kubernetes namespace names.")
    credentials["namespace_scope"] = scope

    session = Session(
        id=session_id,
        mode=mode,
        name=_guess_name(mode, credentials, payload.get("name")),
        credentials=credentials,
    )
    session.meta = test_connection(session)
    return store.create(session)


def test_connection(session: Session) -> dict[str, Any]:
    """Validate credentials without requiring cluster-admin inventory permissions."""
    if session.is_demo:
        return dict(session.meta)
    api_client: client.ApiClient | None = None
    try:
        api_client = _api_client(session)
        version = client.VersionApi(api_client).get_code(_request_timeout=12)
        core = client.CoreV1Api(api_client)
        warnings: list[str] = []
        node_count: int | None = None
        namespace_count: int | None = None
        namespace_names: list[str] = []
        try:
            nodes = core.list_node(_request_timeout=8)
            node_count = len(nodes.items or [])
        except ApiException as exc:
            if exc.status == 403:
                warnings.append("Node inventory is not permitted for this account; workload access can still work.")
            else:
                warnings.append(f"Node inventory unavailable: {exc.status or 'API error'}.")
        except Exception as exc:
            warnings.append(f"Node inventory unavailable: {str(exc)[:120]}")
        try:
            namespaces = core.list_namespace(_request_timeout=8)
            namespace_names = [str(ns.metadata.name) for ns in (namespaces.items or []) if ns.metadata and ns.metadata.name]
            namespace_count = len(namespace_names)
        except ApiException as exc:
            if exc.status == 403:
                try:
                    projects = _list_accessible_projects(api_client)
                    namespace_names = [str((project.get("metadata") or {}).get("name")) for project in projects if (project.get("metadata") or {}).get("name")]
                    namespace_names = sorted(set(namespace_names) | set(session.credentials.get("namespace_scope") or []))
                    namespace_count = len(namespace_names)
                    if namespace_names:
                        warnings.append(f"Cluster-wide namespace access is forbidden; found {namespace_count} accessible OpenShift project(s).")
                    else:
                        warnings.append("Namespace and OpenShift project listings returned no accessible namespaces for this account.")
                except Exception:
                    namespace_names = list(session.credentials.get("namespace_scope") or [])
                    namespace_count = len(namespace_names) if namespace_names else None
                    if namespace_names:
                        warnings.append(f"Using the {namespace_count} namespace(s) supplied for this restricted account.")
                    else:
                        warnings.append("Namespace inventory is not permitted. OpenShift project access is also unavailable; enter namespace names to enable scoped collection.")
            else:
                warnings.append(f"Namespace inventory unavailable: {exc.status or 'API error'}.")
        except Exception as exc:
            warnings.append(f"Namespace inventory unavailable: {str(exc)[:120]}")
        configured_scope = session.credentials.get("namespace_scope") or []
        if configured_scope:
            namespace_names = list(configured_scope)
            namespace_count = len(namespace_names)
            warnings.append(f"Resource discovery is limited to the {namespace_count} namespace(s) supplied for this account.")
        git_version = version.git_version or "unknown"
        name = session.name
        return {
            "name": name,
            "server": api_client.configuration.host,
            "version": git_version,
            "provider": _provider_from_version(version),
            "nodes": node_count,
            "namespaces": namespace_count,
            "namespace_names": namespace_names,
            "access_warnings": warnings,
        }
    except ApiException as exc:
        cleanup_session(session)
        session.ca_file = None
        raise ConnectionFailed(_friendly_api_error(exc)) from exc
    except ConnectionFailed:
        cleanup_session(session)
        session.ca_file = None
        raise
    except Exception as exc:
        cleanup_session(session)
        session.ca_file = None
        raise ConnectionFailed(_friendly_api_error(exc)) from exc
    finally:
        if api_client:
            api_client.close()


def _provider_from_version(version: Any) -> str:
    text = f"{getattr(version, 'git_version', '')} {getattr(version, 'platform', '')}".lower()
    if "eks" in text:
        return "Amazon EKS"
    if "gke" in text:
        return "Google GKE"
    if "aks" in text:
        return "Azure AKS"
    if "openshift" in text or "red hat" in text:
        return "OpenShift"
    if "k3s" in text:
        return "K3s"
    return "Kubernetes"


def _list_accessible_projects(api_client: client.ApiClient) -> list[dict[str, Any]]:
    """Use OpenShift's user-visible Projects list when cluster-wide Namespace RBAC is denied."""
    custom = client.CustomObjectsApi(api_client)
    response = custom.list_cluster_custom_object(
        "project.openshift.io", "v1", "projects",
        limit=MAX_NAMESPACES_PER_SNAPSHOT,
        _request_timeout=8,
    )
    return [item for item in (response.get("items") or []) if isinstance(item, dict)]


def snapshot_for(session: Session, force: bool = False) -> dict[str, Any]:
    with session.lock:
        if not force and session.snapshot and time.time() - session.snapshot_at < SNAPSHOT_TTL:
            return session.snapshot
        if session.is_demo:
            from .demo import demo_snapshot

            snapshot = demo_snapshot()
        else:
            snapshot = _collect_real_snapshot(session)
        snapshot["cluster"]["connected_at"] = datetime.fromtimestamp(
            session.created_at, timezone.utc
        ).isoformat(timespec="seconds").replace("+00:00", "Z")
        session.snapshot = snapshot
        session.snapshot_at = time.time()
        return snapshot


def inspect_cluster_resource(
    session: Session,
    resource: str,
    namespace: str | None = None,
    name: str | None = None,
    object_kind: str | None = None,
) -> dict[str, Any]:
    """Run a bounded, read-only diagnostic query and return a deliberately small projection."""
    allowed = {"pods", "pod_logs", "events", "nodes", "deployments", "services", "pvc", "routes"}
    if resource not in allowed:
        raise ValueError("Unsupported diagnostic resource.")
    if object_kind is not None and (resource != "events" or object_kind != "Pod"):
        raise ValueError("Only Pod events can be used as an event object-kind filter.")
    if namespace and not re.fullmatch(r"[a-z0-9](?:[-a-z0-9]*[a-z0-9])?", namespace):
        raise ValueError("Invalid namespace filter.")
    if name and not re.fullmatch(r"[a-z0-9](?:[-a-z0-9.]*[a-z0-9])?", name):
        raise ValueError("Invalid resource name filter.")
    if session.is_demo:
        snapshot = snapshot_for(session)
        rows = snapshot.get("resources") or []
        if resource == "pod_logs":
            if not namespace or not name:
                raise ValueError("Pod logs require an exact namespace and pod name.")
            selected_pod = next((r for r in rows if r.get("kind") == "Pod" and r.get("namespace") == namespace and r.get("name") == name), None)
            return {"resource": resource, "source": "demo snapshot", "pod": f"{namespace}/{name}", "logs": "Live pod logs are unavailable in the demo cluster." if selected_pod else "Pod not found in demo snapshot."}
        mapped = {"pods": "Pod", "events": "Event", "nodes": "Node", "deployments": "Deployment", "services": "Service", "pvc": "PersistentVolumeClaim", "routes": "Route"}[resource]
        selected = [r for r in rows if r.get("kind") == mapped and (not namespace or r.get("namespace") == namespace) and (not name or r.get("name") == name)]
        if resource == "events" and object_kind == "Pod":
            selected = [r for r in selected if (r.get("involved_object_kind") or (r.get("involvedObject") or {}).get("kind")) == "Pod"]
        return {"resource": resource, "source": "demo snapshot", "items": selected[:20], "count": min(len(selected), 20)}

    api_client = _api_client(session)
    try:
        core = client.CoreV1Api(api_client)
        apps = client.AppsV1Api(api_client)
        timeout = 8
        if resource == "pod_logs":
            if not namespace or not name:
                raise ValueError("Pod logs require an exact namespace and pod name.")
            text = core.read_namespaced_pod_log(name=name, namespace=namespace, tail_lines=100, limit_bytes=12000, timestamps=True, _request_timeout=timeout)
            redacted = text or ""
            redacted = re.sub(r"(?i)([\"']?(?:password|passwd|secret|token|authorization|client[_-]?secret|access[_-]?key|refresh[_-]?token|session[_-]?token|credential|connection[_-]?string|private[_-]?key)[\"']?\s*[=:]\s*)(?:\"[^\"]*\"|'[^']*'|[^\s,;]+)", r"\1[REDACTED]", redacted)
            redacted = re.sub(r"(?i)\bBearer\s+[^\s,;]+", "Bearer [REDACTED]", redacted)
            redacted = re.sub(r"\b[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b", "[REDACTED JWT]", redacted)
            redacted = re.sub(r"-----BEGIN [^-]*PRIVATE KEY-----.*?-----END [^-]*PRIVATE KEY-----", "[REDACTED PRIVATE KEY]", redacted, flags=re.DOTALL)
            return {"resource": resource, "source": "live cluster API", "pod": f"{namespace}/{name}", "logs": redacted[-12000:]}
        if resource == "pods":
            response = core.list_namespaced_pod(namespace, field_selector=f"metadata.name={name}" if name else None, limit=20, _request_timeout=timeout) if namespace else core.list_pod_for_all_namespaces(field_selector=f"metadata.name={name}" if name else None, limit=20, _request_timeout=timeout)
            items = [{"namespace": p.metadata.namespace, "name": p.metadata.name, "phase": p.status.phase, "node": p.spec.node_name, "restarts": sum(s.restart_count or 0 for s in (p.status.container_statuses or [])), "containers": [{"name": s.name, "ready": s.ready, "waiting": getattr(s.state, "waiting", None).reason if getattr(s.state, "waiting", None) else None, "terminated": getattr(s.state, "terminated", None).reason if getattr(s.state, "terminated", None) else None} for s in (p.status.container_statuses or [])]} for p in response.items or []]
        elif resource == "events":
            try:
                response = core.list_namespaced_event(namespace, field_selector=f"involvedObject.name={name}" if name else None, limit=20, _request_timeout=timeout) if namespace else core.list_event_for_all_namespaces(field_selector=f"involvedObject.name={name}" if name else None, limit=20, _request_timeout=timeout)
                event_objects = list(response.items or [])
            except ApiException as exc:
                if namespace or exc.status != 403:
                    raise
                scoped_names = session.credentials.get("namespace_scope") or session.meta.get("namespace_names") or []
                if not scoped_names and session.snapshot:
                    scoped_names = [row.get("name") for row in session.snapshot.get("namespaces") or [] if row.get("name")]
                if not scoped_names:
                    raise
                event_objects = []
                for scoped_namespace in scoped_names[:MAX_NAMESPACES_PER_SNAPSHOT]:
                    try:
                        response = core.list_namespaced_event(scoped_namespace, field_selector=f"involvedObject.name={name}" if name else None, limit=20, _request_timeout=timeout)
                        event_objects.extend(response.items or [])
                    except ApiException as namespace_exc:
                        if namespace_exc.status != 403:
                            raise
            items = [{"namespace": e.metadata.namespace, "object": e.involved_object.name, "kind": e.involved_object.kind, "type": e.type, "reason": e.reason, "message": str(e.message or "")[:500], "count": e.count, "last_seen": str(e.last_timestamp or e.event_time or "")} for e in event_objects[:60] if object_kind is None or getattr(e.involved_object, "kind", None) == object_kind]
            items.sort(key=lambda item: str(item.get("last_seen") or ""), reverse=True)
        elif resource == "nodes":
            response = core.list_node(field_selector=f"metadata.name={name}" if name else None, limit=20, _request_timeout=timeout)
            items = [{"name": n.metadata.name, "conditions": [{"type": c.type, "status": c.status, "reason": c.reason, "message": str(c.message or "")[:240]} for c in (n.status.conditions or []) if c.type in {"Ready", "MemoryPressure", "DiskPressure", "PIDPressure", "NetworkUnavailable"}]} for n in response.items or []]
        elif resource == "deployments":
            response = apps.list_namespaced_deployment(namespace, field_selector=f"metadata.name={name}" if name else None, limit=20, _request_timeout=timeout) if namespace else apps.list_deployment_for_all_namespaces(field_selector=f"metadata.name={name}" if name else None, limit=20, _request_timeout=timeout)
            items = [{"namespace": d.metadata.namespace, "name": d.metadata.name, "desired": d.spec.replicas, "ready": d.status.ready_replicas or 0, "available": d.status.available_replicas or 0, "conditions": [{"type": c.type, "reason": c.reason, "message": str(c.message or "")[:240]} for c in (d.status.conditions or []) if c.status == "False"]} for d in response.items or []]
        elif resource == "services":
            response = core.list_namespaced_service(namespace, field_selector=f"metadata.name={name}" if name else None, limit=20, _request_timeout=timeout) if namespace else core.list_service_for_all_namespaces(field_selector=f"metadata.name={name}" if name else None, limit=20, _request_timeout=timeout)
            items = [{"namespace": s.metadata.namespace, "name": s.metadata.name, "type": s.spec.type, "cluster_ip": s.spec.cluster_ip, "ports": [{"port": p.port, "target_port": str(p.target_port), "protocol": p.protocol} for p in (s.spec.ports or [])]} for s in response.items or []]
        elif resource == "routes":
            custom = client.CustomObjectsApi(api_client)
            selector = f"metadata.name={name}" if name else None
            response = custom.list_namespaced_custom_object("route.openshift.io", "v1", namespace, "routes", field_selector=selector, limit=20, _request_timeout=timeout) if namespace else custom.list_cluster_custom_object("route.openshift.io", "v1", "routes", field_selector=selector, limit=20, _request_timeout=timeout)
            items = []
            for route in response.get("items") or []:
                spec = route.get("spec") or {}
                status = route.get("status") or {}
                items.append({"namespace": (route.get("metadata") or {}).get("namespace"), "name": (route.get("metadata") or {}).get("name"), "host": spec.get("host"), "service": (spec.get("to") or {}).get("name"), "target_port": (spec.get("port") or {}).get("targetPort"), "tls_termination": (spec.get("tls") or {}).get("termination"), "conditions": [{"type": c.get("type"), "status": c.get("status"), "reason": c.get("reason"), "message": str(c.get("message") or "")[:240]} for ingress in (status.get("ingress") or []) for c in (ingress.get("conditions") or [])]} )
        else:
            response = core.list_namespaced_persistent_volume_claim(namespace, field_selector=f"metadata.name={name}" if name else None, limit=20, _request_timeout=timeout) if namespace else core.list_persistent_volume_claim_for_all_namespaces(field_selector=f"metadata.name={name}" if name else None, limit=20, _request_timeout=timeout)
            items = [{"namespace": p.metadata.namespace, "name": p.metadata.name, "phase": p.status.phase, "capacity": (p.status.capacity or {}).get("storage"), "requested": (p.spec.resources.requests or {}).get("storage"), "storage_class": p.spec.storage_class_name} for p in response.items or []]
        return {"resource": resource, "source": "live cluster API", "items": items[:20], "count": len(items[:20])}
    finally:
        api_client.close()


def _collect_real_snapshot(session: Session) -> dict[str, Any]:
    warnings: list[str] = []
    try:
        api_client = _api_client(session)
        core = client.CoreV1Api(api_client)
        version = client.VersionApi(api_client).get_code(_request_timeout=12)
    except Exception as exc:
        if "api_client" in locals():
            api_client.close()
        raise ConnectionFailed(_friendly_api_error(exc)) from exc

    nodes_raw: list[dict[str, Any]] = []
    try:
        nodes_raw = [_to_dict(node) for node in core.list_node(_request_timeout=8).items or []]
    except ApiException as exc:
        if exc.status == 403:
            warnings.append("Nodes: list access is forbidden; node-level health is omitted for this account.")
        else:
            warnings.append(f"Nodes: {exc.status or 'API error'} {exc.reason or 'unavailable'}")
    except Exception as exc:
        warnings.append(f"Nodes: {str(exc)[:140]}")

    namespaces_raw: list[dict[str, Any]] = []
    try:
        namespaces_raw = [_to_dict(ns) for ns in core.list_namespace(_request_timeout=8).items or []]
    except ApiException as exc:
        if exc.status == 403:
            try:
                projects = _list_accessible_projects(api_client)
                namespaces_raw = [
                    {
                        "apiVersion": "v1",
                        "kind": "Namespace",
                        "metadata": project.get("metadata") or {},
                        "status": {"phase": (project.get("status") or {}).get("phase", "Active")},
                    }
                    for project in projects
                    if (project.get("metadata") or {}).get("name")
                ]
                if namespaces_raw:
                    warnings.append(f"Cluster-wide namespace list is forbidden; using {len(namespaces_raw)} OpenShift project(s) visible to this account.")
                else:
                    warnings.append("Cluster-wide namespace and OpenShift project listings are unavailable to this account.")
            except Exception as project_exc:
                cached_names = session.meta.get("namespace_names") or []
                namespaces_raw = [
                    {"apiVersion": "v1", "kind": "Namespace", "metadata": {"name": str(name)}, "status": {"phase": "Active"}}
                    for name in cached_names if isinstance(name, str) and name
                ]
                detail = "OpenShift project listing failed"
                if isinstance(project_exc, ApiException):
                    detail += f" ({project_exc.status or 'API error'})"
                if namespaces_raw:
                    warnings.append(f"{detail}; using project access discovered during connection.")
                else:
                    warnings.append(f"{detail}; no accessible namespaces could be discovered.")
        else:
            warnings.append(f"Namespaces: {exc.status or 'API error'} {exc.reason or 'unavailable'}")
    except Exception as exc:
        warnings.append(f"Namespaces: {str(exc)[:140]}")
    all_namespace_names = [str(_metadata(ns).get("name")) for ns in namespaces_raw if _metadata(ns).get("name")]
    configured_scope = session.credentials.get("namespace_scope") or []
    if configured_scope:
        warnings.append(f"Resource collection is scoped to {len(configured_scope)} supplied namespace(s).")
        scope_set = set(configured_scope)
        all_namespace_names = list(configured_scope)
        namespaces_raw = [ns for ns in namespaces_raw if _metadata(ns).get("name") in scope_set]
        known = {_metadata(ns).get("name") for ns in namespaces_raw}
        namespaces_raw.extend(
            {"apiVersion": "v1", "kind": "Namespace", "metadata": {"name": name}, "status": {"phase": "Active"}}
            for name in configured_scope if name not in known
        )
    namespace_names = all_namespace_names[:MAX_NAMESPACES_PER_SNAPSHOT]
    if len(all_namespace_names) > len(namespace_names):
        warnings.append(f"Namespace resource scans are capped at {MAX_NAMESPACES_PER_SNAPSHOT} namespaces.")

    raw_resources: list[dict[str, Any]] = []
    try:
        dyn = DynamicClient(api_client)
    except Exception as exc:
        api_client.close()
        raise ConnectionFailed(f"Could not initialise the Kubernetes discovery client: {exc}") from exc

    warning_events: list[dict[str, Any]] = []
    events_available = False
    try:
        for event in core.list_event_for_all_namespaces(_request_timeout=20).items or []:
            events_available = True
            event_dict = _to_dict(event)
            if event_dict.get("type") != "Warning":
                continue
            involved = event_dict.get("involvedObject") or {}
            warning_events.append(
                {
                    "namespace": event_dict.get("metadata", {}).get("namespace", ""),
                    "object": involved.get("name", ""),
                    "kind": involved.get("kind", ""),
                    "reason": event_dict.get("reason", ""),
                    "message": event_dict.get("message", ""),
                    "count": event_dict.get("count", 1),
                    "last_seen": event_dict.get("lastTimestamp") or event_dict.get("eventTime") or "",
                }
            )
    except Exception as exc:
        if isinstance(exc, ApiException) and exc.status == 403 and namespace_names:
            for namespace in namespace_names:
                try:
                    for event in core.list_namespaced_event(namespace, _request_timeout=8).items or []:
                        event_dict = _to_dict(event)
                        if event_dict.get("type") != "Warning":
                            continue
                        involved = event_dict.get("involvedObject") or {}
                        warning_events.append({
                            "namespace": event_dict.get("metadata", {}).get("namespace", namespace),
                            "object": involved.get("name", ""),
                            "kind": involved.get("kind", ""),
                            "reason": event_dict.get("reason", ""),
                            "message": event_dict.get("message", ""),
                            "count": event_dict.get("count", 1),
                            "last_seen": event_dict.get("lastTimestamp") or event_dict.get("eventTime") or "",
                        })
                    events_available = True
                except Exception:
                    continue
            if not events_available:
                warnings.append("Events: list access is not permitted.")
        else:
            warnings.append(f"Events: {str(exc)[:140]}")
    warning_events.sort(key=lambda item: str(item.get("last_seen") or ""), reverse=True)

    truncated = False
    for api_version, kind in RESOURCE_SPECS:
        # These are collected explicitly above so restricted access gets one clear warning,
        # rather than duplicate cluster-wide attempts through discovery.
        if kind in {"Namespace", "Node"}:
            continue
        if len(raw_resources) >= MAX_RESOURCES:
            truncated = True
            break
        try:
            resource = dyn.resources.get(api_version=api_version, kind=kind)
            if getattr(resource, "namespaced", False):
                if configured_scope:
                    items = []
                    for namespace in namespace_names:
                        try:
                            items.extend(resource.get(namespace=namespace, limit=min(20, MAX_RESOURCES), _request_timeout=8).items or [])
                        except Exception as namespace_exc:
                            if isinstance(namespace_exc, ApiException) and namespace_exc.status == 403:
                                warnings.append(f"{kind} in {namespace}: access forbidden")
                            elif not (isinstance(namespace_exc, ApiException) and namespace_exc.status == 404):
                                warnings.append(f"{kind} in {namespace}: {str(namespace_exc)[:120]}")
                else:
                    try:
                        items = resource.get(limit=MAX_RESOURCES, _request_timeout=8).items
                    except ApiException as exc:
                        if exc.status != 403 or not namespace_names:
                            raise
                        items = []
                        for namespace in namespace_names:
                            try:
                                items.extend(resource.get(namespace=namespace, limit=min(20, MAX_RESOURCES), _request_timeout=8).items or [])
                            except Exception as namespace_exc:
                                if isinstance(namespace_exc, ApiException) and namespace_exc.status == 403:
                                    warnings.append(f"{kind} in {namespace}: access forbidden")
                                elif not (isinstance(namespace_exc, ApiException) and namespace_exc.status == 404):
                                    warnings.append(f"{kind} in {namespace}: {str(namespace_exc)[:120]}")
            else:
                items = resource.get(limit=MAX_RESOURCES, _request_timeout=8).items
        except Exception as exc:
            if isinstance(exc, ApiException) and exc.status in (403, 404):
                warnings.append(f"{kind}: {exc.status} {exc.reason or 'not accessible'}")
                continue
            warnings.append(f"{kind}: {str(exc)[:160]}")
            continue
        for item in items:
            if len(raw_resources) >= MAX_RESOURCES:
                truncated = True
                break
            try:
                raw_resources.append(_to_dict(item))
            except Exception:
                continue

    if truncated:
        warnings.append(f"Resource listing capped at {MAX_RESOURCES} objects. Set KUBEASSIST_MAX_RESOURCES to raise the limit.")

    for item in nodes_raw:
        if not any(
            _metadata(r).get("name") == _metadata(item).get("name") and r.get("kind") == "Node"
            for r in raw_resources
        ):
            item = dict(item)
            item.setdefault("apiVersion", "v1")
            item.setdefault("kind", "Node")
            raw_resources.append(item)
    for item in namespaces_raw:
        if not any(
            _metadata(r).get("name") == _metadata(item).get("name") and r.get("kind") == "Namespace"
            for r in raw_resources
        ):
            item = dict(item)
            item.setdefault("apiVersion", "v1")
            item.setdefault("kind", "Namespace")
            raw_resources.append(item)

    meta = {
        "name": session.meta.get("name") or session.name,
        "server": session.meta.get("server") or api_client.configuration.host,
        "version": version.git_version or session.meta.get("version") or "unknown",
        "provider": session.meta.get("provider") or _provider_from_version(version),
    }
    api_client.close()
    snapshot = build_snapshot(meta, raw_resources)
    stats = snapshot.get("stats") or {}
    node_access_denied = any(warning.startswith("Nodes:") and "forbidden" in warning.lower() for warning in warnings)
    if node_access_denied:
        observed: list[tuple[float, float]] = []
        if stats.get("pods", 0):
            observed.append((0.35, stats["ready_pods"] / stats["pods"]))
        if stats.get("workloads", 0):
            observed.append((0.4, stats["ready_workloads"] / stats["workloads"]))
        if observed:
            score = sum(weight * ratio for weight, ratio in observed) / sum(weight for weight, _ in observed)
            stats["health_score"] = round(100 * score)
        else:
            # A missing node permission must not be counted as a perfect node health ratio.
            stats["health_score"] = None
    snapshot["warnings"] = warnings
    snapshot["events"] = warning_events[:40]
    return snapshot


# ---------------------------------------------------------------------------
# Snapshot and topology building


def _labels(manifest: dict[str, Any]) -> dict[str, str]:
    return {str(k): str(v) for k, v in (_metadata(manifest).get("labels") or {}).items()}


def _pod_spec(manifest: dict[str, Any]) -> dict[str, Any] | None:
    kind = manifest.get("kind")
    spec = manifest.get("spec") or {}
    if kind == "Pod":
        return spec
    if kind in {"Deployment", "StatefulSet", "DaemonSet", "ReplicaSet", "Job"}:
        return ((spec.get("template") or {}).get("spec")) or {}
    if kind == "CronJob":
        return ((((spec.get("jobTemplate") or {}).get("spec") or {}).get("template") or {}).get("spec")) or {}
    return None


def _pod_labels(manifest: dict[str, Any]) -> dict[str, str]:
    kind = manifest.get("kind")
    if kind == "Pod":
        return _labels(manifest)
    spec = manifest.get("spec") or {}
    template = (spec.get("template") or {}) if kind != "CronJob" else (
        (((spec.get("jobTemplate") or {}).get("spec") or {}).get("template")) or {}
    )
    return {str(k): str(v) for k, v in ((template.get("metadata") or {}).get("labels") or {}).items()}


def _images(manifest: dict[str, Any]) -> list[str]:
    spec = _pod_spec(manifest) or {}
    images: list[str] = []
    for key in ("initContainers", "containers"):
        for container in spec.get(key) or []:
            image = container.get("image")
            if image and image not in images:
                images.append(image)
    return images


def _pod_ready(pod: dict[str, Any]) -> bool:
    status = pod.get("status") or {}
    if status.get("phase") != "Running":
        return False
    statuses = status.get("containerStatuses") or []
    if statuses:
        return all(bool(s.get("ready")) for s in statuses)
    return True


def _workload_status(manifest: dict[str, Any]) -> tuple[str, str]:
    kind = manifest.get("kind")
    spec = manifest.get("spec") or {}
    status = manifest.get("status") or {}
    if kind in {"Deployment", "StatefulSet", "ReplicaSet"}:
        desired = int(spec.get("replicas", 1) or 0)
        ready = int(status.get("readyReplicas") or 0)
        if desired == 0:
            return "neutral", "0/0 ready"
        if ready >= desired:
            return "healthy", f"{ready}/{desired} ready"
        return "degraded", f"{ready}/{desired} ready"
    if kind == "DaemonSet":
        desired = int(status.get("desiredNumberScheduled") or 0)
        ready = int(status.get("numberReady") or 0)
        if desired == 0:
            return "neutral", "0/0 ready"
        return ("healthy" if ready >= desired else "degraded"), f"{ready}/{desired} ready"
    if kind == "Job":
        desired = int(spec.get("completions", 1) or 1)
        succeeded = int(status.get("succeeded") or 0)
        active = int(status.get("active") or 0)
        if succeeded >= desired:
            return "healthy", "Completed"
        if active:
            return "warning", f"{active} active"
        return "warning", "Pending"
    if kind == "CronJob":
        if spec.get("suspend"):
            return "warning", "Suspended"
        return "healthy", str(spec.get("schedule") or "Scheduled")
    if kind == "Pod":
        phase = status.get("phase") or "Unknown"
        if phase == "Running" and _pod_ready(manifest):
            return "healthy", "Running"
        if phase in {"Failed", "Unknown"}:
            return "degraded", phase
        return "warning", phase
    return "neutral", ""


def _summary_for(manifest: dict[str, Any]) -> str:
    kind = manifest.get("kind")
    namespace = _metadata(manifest).get("namespace")
    if kind in WORKLOAD_KINDS:
        _, ready = _workload_status(manifest)
        images = _images(manifest)
        return f"{ready} · {images[0].split('/')[-1]}" if images else ready
    if kind == "Pod":
        _, state = _workload_status(manifest)
        node = (manifest.get("spec") or {}).get("nodeName")
        return f"{state} · {node}" if node else state
    if kind == "Service":
        spec = manifest.get("spec") or {}
        ports = ", ".join(
            str(p.get("port")) + ("/" + str(p.get("protocol")) if p.get("protocol") else "")
            for p in spec.get("ports") or []
        )
        return f"{spec.get('type') or 'ClusterIP'}" + (f" · {ports}" if ports else "")
    if kind == "Ingress":
        hosts = [rule.get("host") for rule in (manifest.get("spec") or {}).get("rules") or [] if rule.get("host")]
        return ", ".join(hosts[:2]) or "No host"
    if kind == "Namespace":
        return str((manifest.get("status") or {}).get("phase") or "Active")
    if kind == "Node":
        return "Ready" if _node_ready(manifest) else "NotReady"
    if kind == "Secret":
        return str(manifest.get("type") or "Opaque")
    if kind == "ConfigMap":
        keys = list((manifest.get("data") or {}).keys())
        return f"{len(keys)} key{'s' if len(keys) != 1 else ''}"
    if kind in {"Role", "ClusterRole"}:
        return f"{len(manifest.get('rules') or [])} rule set(s)"
    if kind in {"RoleBinding", "ClusterRoleBinding"}:
        role = (manifest.get("roleRef") or {}).get("name")
        return f"→ {role}" if role else "Binding"
    if namespace:
        return namespace
    return ""


def _node_ready(node: dict[str, Any]) -> bool:
    for condition in (node.get("status") or {}).get("conditions") or []:
        if condition.get("type") == "Ready":
            return condition.get("status") == "True"
    return False


def _node_info(node: dict[str, Any], pods_by_node: dict[str, int]) -> dict[str, Any]:
    meta = _metadata(node)
    name = str(meta.get("name") or "node")
    labels = _labels(node)
    roles = [
        key.split("/", 1)[1]
        for key in labels
        if key.startswith("node-role.kubernetes.io/") and key.split("/", 1)[1]
    ]
    if not roles:
        roles = ["worker"]
    capacity = (node.get("status") or {}).get("capacity") or {}
    addresses = (node.get("status") or {}).get("addresses") or []
    internal_ip = next((a.get("address") for a in addresses if a.get("type") == "InternalIP"), "")
    node_info = (node.get("status") or {}).get("nodeInfo") or {}
    return {
        "name": name,
        "status": "Ready" if _node_ready(node) else "NotReady",
        "roles": roles,
        "version": node_info.get("kubeletVersion") or "",
        "os": node_info.get("osImage") or "",
        "cpu": capacity.get("cpu") or "",
        "memory": capacity.get("memory") or "",
        "pods": pods_by_node.get(name, 0),
        "pod_capacity": capacity.get("pods") or "",
        "internal_ip": internal_ip,
        "created": meta.get("creationTimestamp") or "",
        "schedulable": not bool((node.get("spec") or {}).get("unschedulable")),
    }


def build_snapshot(cluster_meta: dict[str, Any], raw_resources: list[dict[str, Any]]) -> dict[str, Any]:
    resources = [r for r in raw_resources if r.get("kind")]
    pods = [r for r in resources if r.get("kind") == "Pod"]
    nodes_raw = [r for r in resources if r.get("kind") == "Node"]
    namespaces_raw = [r for r in resources if r.get("kind") == "Namespace"]

    pods_by_node: dict[str, int] = {}
    for pod in pods:
        node_name = (pod.get("spec") or {}).get("nodeName")
        if node_name:
            pods_by_node[node_name] = pods_by_node.get(node_name, 0) + 1

    nodes = [_node_info(node, pods_by_node) for node in nodes_raw]
    namespaces = sorted(
        {
            str(_metadata(r).get("name"))
            for r in namespaces_raw
            if _metadata(r).get("name")
        }
        | {
            str(_metadata(r).get("namespace"))
            for r in resources
            if _metadata(r).get("namespace")
        }
    )

    summaries: list[dict[str, Any]] = []
    manifest_index: dict[str, dict[str, Any]] = {}
    health_counts = {"healthy": 0, "warning": 0, "degraded": 0, "neutral": 0}
    for manifest in resources:
        meta = _metadata(manifest)
        name = str(meta.get("name") or "")
        kind = str(manifest.get("kind"))
        namespace = meta.get("namespace")
        if not name:
            continue
        health, _ = _workload_status(manifest) if kind in WORKLOAD_KINDS or kind == "Pod" else ("neutral", "")
        health_counts[health] = health_counts.get(health, 0) + 1
        cleaned = clean_manifest(manifest)
        yaml_text = yaml.safe_dump(cleaned, sort_keys=False, allow_unicode=True, default_flow_style=False)
        rid = resource_id(kind, namespace, name)
        manifest_index[rid] = manifest
        summaries.append(
            {
                "id": rid,
                "kind": kind,
                "api_version": manifest.get("apiVersion") or "",
                "namespace": namespace or "",
                "name": name,
                "health": health,
                "images": _images(manifest),
                "labels": _labels(manifest),
                "created": meta.get("creationTimestamp") or "",
                "summary": _summary_for(manifest),
                "size": len(yaml_text),
            }
        )

    summaries.sort(key=lambda item: (_kind_rank(item["kind"]), item["namespace"], item["name"]))

    workloads = [r for r in resources if r.get("kind") in GRAPH_WORKLOAD_KINDS]
    services = [r for r in resources if r.get("kind") == "Service"]
    ingresses = [r for r in resources if r.get("kind") == "Ingress"]

    workload_health = [_workload_status(w) for w in workloads]
    ready_workloads = sum(1 for status, _ in workload_health if status == "healthy")
    unhealthy = [
        {"name": _metadata(w).get("name"), "namespace": _metadata(w).get("namespace"), "kind": w.get("kind"), "state": state[1]}
        for w, state in zip(workloads, workload_health)
        if state[0] in {"degraded", "warning"}
    ][:20]
    ready_pods = sum(1 for pod in pods if _pod_ready(pod))
    ready_nodes = sum(1 for node in nodes if node["status"] == "Ready")
    pod_ratio = ready_pods / len(pods) if pods else 1.0
    workload_ratio = ready_workloads / len(workloads) if workloads else 1.0
    node_ratio = ready_nodes / len(nodes) if nodes else 1.0
    health_score = round(100 * (0.35 * pod_ratio + 0.4 * workload_ratio + 0.25 * node_ratio))

    stats = {
        "nodes": len(nodes),
        "ready_nodes": ready_nodes,
        "namespaces": len([n for n in namespaces if n]),
        "pods": len(pods),
        "ready_pods": ready_pods,
        "workloads": len(workloads),
        "ready_workloads": ready_workloads,
        "services": len(services),
        "ingresses": len(ingresses),
        "configmaps": sum(1 for r in resources if r.get("kind") == "ConfigMap"),
        "secrets": sum(1 for r in resources if r.get("kind") == "Secret"),
        "network_policies": sum(1 for r in resources if r.get("kind") == "NetworkPolicy"),
        "resources": len(summaries),
        "unhealthy": len(unhealthy),
        "health_score": max(0, min(100, health_score)),
    }

    cluster = {
        **cluster_meta,
        "nodes": len(nodes),
        "namespaces": stats["namespaces"],
        "pods": len(pods),
        "resources": len(summaries),
    }

    graph = _build_graph(cluster, resources, namespaces, nodes)
    namespace_rows = []
    for name in namespaces:
        if not name:
            continue
        ns_workloads = [w for w in workloads if _metadata(w).get("namespace") == name]
        ns_pods = [p for p in pods if _metadata(p).get("namespace") == name]
        ns_ready = sum(1 for p in ns_pods if _pod_ready(p))
        ns_health = "healthy"
        if any(_workload_status(w)[0] == "degraded" for w in ns_workloads) or (
            ns_pods and ns_ready < len(ns_pods)
        ):
            ns_health = "degraded"
        ns_raw = next((n for n in namespaces_raw if _metadata(n).get("name") == name), None)
        namespace_rows.append(
            {
                "name": name,
                "status": ((ns_raw or {}).get("status") or {}).get("phase") or "Active",
                "health": ns_health,
                "pods": len(ns_pods),
                "ready_pods": ns_ready,
                "workloads": len(ns_workloads),
                "labels": _labels(ns_raw) if ns_raw else {},
                "created": _metadata(ns_raw).get("creationTimestamp") if ns_raw else "",
            }
        )
    namespace_rows.sort(key=lambda row: (row["health"] != "degraded", row["name"]))

    return {
        "cluster": cluster,
        "collected_at": utc_now(),
        "nodes": nodes,
        "namespaces": namespace_rows,
        "stats": stats,
        "graph": graph,
        "resources": summaries,
        "unhealthy": unhealthy,
        "warnings": [],
        "events": [],
        "_manifests": manifest_index,
    }


def _kind_rank(kind: str) -> int:
    order = [
        "Namespace",
        "Node",
        "Deployment",
        "StatefulSet",
        "DaemonSet",
        "CronJob",
        "Job",
        "ReplicaSet",
        "Pod",
        "Service",
        "Ingress",
        "NetworkPolicy",
        "ConfigMap",
        "Secret",
        "ServiceAccount",
        "PersistentVolumeClaim",
        "PersistentVolume",
        "HorizontalPodAutoscaler",
        "PodDisruptionBudget",
        "Role",
        "RoleBinding",
        "ClusterRole",
        "ClusterRoleBinding",
    ]
    try:
        return order.index(kind)
    except ValueError:
        return len(order)


def _build_graph(
    cluster: dict[str, Any],
    resources: list[dict[str, Any]],
    namespace_names: list[str],
    nodes: list[dict[str, Any]],
) -> dict[str, Any]:
    graph_nodes: list[dict[str, Any]] = [
        {
            "id": "cluster",
            "kind": "Cluster",
            "label": cluster.get("name") or "cluster",
            "namespace": "",
            "status": "healthy",
            "meta": {
                "version": cluster.get("version") or "",
                "nodes": str(len(nodes)),
                "pods": str(cluster.get("pods") or 0),
            },
            "resource_id": None,
        }
    ]
    graph_edges: list[dict[str, Any]] = []
    known_ids: set[str] = {"cluster"}

    workloads = [r for r in resources if r.get("kind") in GRAPH_WORKLOAD_KINDS]
    services = [r for r in resources if r.get("kind") == "Service"]
    ingresses = [r for r in resources if r.get("kind") == "Ingress"]

    used_namespaces: set[str] = set()
    for manifest in workloads + services + ingresses:
        ns = _metadata(manifest).get("namespace")
        if ns:
            used_namespaces.add(str(ns))

    for ns in namespace_names:
        if not ns or ns not in used_namespaces:
            continue
        pods_in_ns = [r for r in resources if r.get("kind") == "Pod" and _metadata(r).get("namespace") == ns]
        ready = sum(1 for pod in pods_in_ns if _pod_ready(pod))
        ns_workloads = [w for w in workloads if _metadata(w).get("namespace") == ns]
        status = "healthy"
        if pods_in_ns and ready < len(pods_in_ns):
            status = "degraded"
        elif any(_workload_status(w)[0] == "degraded" for w in ns_workloads):
            status = "degraded"
        node_id = f"Namespace:{ns}"
        known_ids.add(node_id)
        graph_nodes.append(
            {
                "id": node_id,
                "kind": "Namespace",
                "label": ns,
                "namespace": ns,
                "status": status,
                "meta": {
                    "pods": str(len(pods_in_ns)),
                    "workloads": str(len(ns_workloads)),
                },
                "resource_id": node_id,
            }
        )
        graph_edges.append(
            {
                "id": f"e:cluster->{node_id}",
                "source": "cluster",
                "target": node_id,
                "kind": "contains",
            }
        )

    for manifest in workloads:
        meta = _metadata(manifest)
        ns = str(meta.get("namespace") or "")
        name = str(meta.get("name") or "")
        rid = resource_id(str(manifest.get("kind")), ns, name)
        status, ready = _workload_status(manifest)
        images = _images(manifest)
        graph_nodes.append(
            {
                "id": rid,
                "kind": manifest.get("kind"),
                "label": name,
                "namespace": ns,
                "status": status,
                "meta": {
                    "ready": ready,
                    "image": images[0] if images else "",
                },
                "resource_id": rid,
            }
        )
        known_ids.add(rid)
        ns_id = f"Namespace:{ns}"
        if ns_id in known_ids:
            graph_edges.append({"id": f"e:{ns_id}->{rid}", "source": ns_id, "target": rid, "kind": "contains"})

    service_ids: set[str] = set()
    for manifest in services:
        meta = _metadata(manifest)
        ns = str(meta.get("namespace") or "")
        name = str(meta.get("name") or "")
        rid = resource_id("Service", ns, name)
        service_ids.add(rid)
        spec = manifest.get("spec") or {}
        ports = ", ".join(str(port.get("port")) for port in spec.get("ports") or [] if port.get("port"))
        graph_nodes.append(
            {
                "id": rid,
                "kind": "Service",
                "label": name,
                "namespace": ns,
                "status": "healthy",
                "meta": {"type": spec.get("type") or "ClusterIP", "ports": ports},
                "resource_id": rid,
            }
        )
        known_ids.add(rid)
        selector = spec.get("selector") or {}
        matched = False
        if selector:
            for workload in workloads:
                if _metadata(workload).get("namespace") != ns:
                    continue
                labels = _pod_labels(workload)
                if all(labels.get(str(k)) == str(v) for k, v in selector.items()):
                    edge = {
                        "id": f"e:{rid}->{resource_id(str(workload.get('kind')), ns, str(_metadata(workload).get('name') or ''))}",
                        "source": rid,
                        "target": resource_id(str(workload.get("kind")), ns, str(_metadata(workload).get("name") or "")),
                        "kind": "exposes",
                    }
                    graph_edges.append(edge)
                    matched = True
        if not matched:
            ns_id = f"Namespace:{ns}"
            if ns_id in known_ids:
                graph_edges.append({"id": f"e:{ns_id}->{rid}", "source": ns_id, "target": rid, "kind": "contains"})

    service_names = {
        (_metadata(s).get("namespace"), _metadata(s).get("name")) for s in services
    }
    for manifest in ingresses:
        meta = _metadata(manifest)
        ns = str(meta.get("namespace") or "")
        name = str(meta.get("name") or "")
        rid = resource_id("Ingress", ns, name)
        spec = manifest.get("spec") or {}
        backend_names: set[str] = set()
        for rule in spec.get("rules") or []:
            for path in ((rule.get("http") or {}).get("paths") or []):
                backend = (path.get("backend") or {}).get("service") or {}
                if backend.get("name"):
                    backend_names.add(str(backend["name"]))
        default_backend = (spec.get("defaultBackend") or {}).get("service") or {}
        if default_backend.get("name"):
            backend_names.add(str(default_backend["name"]))
        tls = bool(spec.get("tls"))
        graph_nodes.append(
            {
                "id": rid,
                "kind": "Ingress",
                "label": name,
                "namespace": ns,
                "status": "healthy" if tls else "warning",
                "meta": {
                    "tls": "TLS" if tls else "No TLS",
                    "backends": ", ".join(sorted(backend_names)) or "none",
                },
                "resource_id": rid,
            }
        )
        known_ids.add(rid)
        served = False
        for backend_name in backend_names:
            if (ns, backend_name) in service_names:
                target = resource_id("Service", ns, backend_name)
                graph_edges.append({"id": f"e:{rid}->{target}", "source": rid, "target": target, "kind": "routes"})
                served = True
        if not served:
            ns_id = f"Namespace:{ns}"
            if ns_id in known_ids:
                graph_edges.append({"id": f"e:{ns_id}->{rid}", "source": ns_id, "target": rid, "kind": "contains"})

    # Drop edges that point at entities filtered out of the graph.
    graph_edges = [
        edge for edge in graph_edges if edge["source"] in known_ids and edge["target"] in known_ids
    ]
    edge_ids: set[str] = set()
    unique_edges = []
    for edge in graph_edges:
        if edge["id"] in edge_ids:
            continue
        edge_ids.add(edge["id"])
        unique_edges.append(edge)

    return {"nodes": graph_nodes, "edges": unique_edges}


def clean_manifest(manifest: dict[str, Any]) -> dict[str, Any]:
    """Return a copy suitable for display: no status, no noisy metadata, no secret values."""
    clean = copy.deepcopy(manifest)
    meta = clean.get("metadata")
    if isinstance(meta, dict):
        for key in STRIPPED_METADATA:
            meta.pop(key, None)
        annotations = meta.get("annotations")
        if isinstance(annotations, dict):
            annotations.pop("kubectl.kubernetes.io/last-applied-configuration", None)
            if not annotations:
                meta.pop("annotations", None)
        if not meta.get("namespace"):
            meta.pop("namespace", None)
    clean.pop("status", None)
    if clean.get("kind") == "Secret":
        for field in ("data", "stringData"):
            values = clean.get(field)
            if isinstance(values, dict):
                clean[field] = {key: SECRET_MASK for key in values}
    return clean


def manifest_yaml(manifest: dict[str, Any]) -> str:
    return yaml.safe_dump(
        clean_manifest(manifest),
        sort_keys=False,
        allow_unicode=True,
        default_flow_style=False,
    )


def find_resource(snapshot: dict[str, Any], rid: str) -> dict[str, Any] | None:
    return (snapshot.get("_manifests") or {}).get(rid)


def public_snapshot(snapshot: dict[str, Any]) -> dict[str, Any]:
    """Drop server-only manifest bodies before sending a snapshot to the browser."""
    return {key: value for key, value in snapshot.items() if not key.startswith("_")}
