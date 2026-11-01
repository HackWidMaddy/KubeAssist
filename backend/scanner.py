"""Deterministic Kubernetes manifest hardening checks.

The scanner is intentionally dependency-free and deterministic. Every finding
points at a concrete field and includes a remediation, so results remain useful
without an LLM in the loop.
"""

from __future__ import annotations

import hashlib
import math
import re
from datetime import datetime, timezone
from typing import Any, Iterable

SEVERITY_ORDER = {"critical": 0, "high": 1, "medium": 2, "low": 3, "info": 4}
SEVERITY_WEIGHT = {"critical": 14.0, "high": 8.0, "medium": 4.0, "low": 1.5, "info": 0.3}

SKIP_NAMESPACES = {"kube-system", "kube-public", "kube-node-lease", "kube-flannel"}
GENERATED_KINDS = {"Pod", "ReplicaSet", "Job"}


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def _meta(manifest: dict[str, Any]) -> dict[str, Any]:
    return manifest.get("metadata") or {}


def _rid(manifest: dict[str, Any]) -> str:
    kind = manifest.get("kind") or "Resource"
    meta = _meta(manifest)
    return f"{kind}:{meta.get('namespace') or '_'}:{meta.get('name') or 'unnamed'}"


def _pod_spec(manifest: dict[str, Any]) -> dict[str, Any] | None:
    kind = manifest.get("kind")
    spec = manifest.get("spec") or {}
    if kind == "Pod":
        return spec
    if kind in {"Deployment", "StatefulSet", "DaemonSet", "ReplicaSet", "Job"}:
        return ((spec.get("template") or {}).get("spec")) or None
    if kind == "CronJob":
        job = ((spec.get("jobTemplate") or {}).get("spec") or {})
        return (((job.get("template") or {}).get("spec")) or None)
    return None


def _containers(manifest: dict[str, Any]) -> list[tuple[str, dict[str, Any]]]:
    spec = _pod_spec(manifest) or {}
    result: list[tuple[str, dict[str, Any]]] = []
    for field in ("initContainers", "containers"):
        for container in spec.get(field) or []:
            if isinstance(container, dict):
                result.append((field, container))
    return result


def _is_generated(manifest: dict[str, Any]) -> bool:
    kind = manifest.get("kind")
    meta = _meta(manifest)
    if kind in {"Pod", "ReplicaSet", "Job"} and meta.get("ownerReferences"):
        return True
    return False


def _digest(kind: str, namespace: str, name: str, container: str, rule: str) -> str:
    return hashlib.sha1(f"{kind}/{namespace}/{name}/{container}/{rule}".encode()).hexdigest()[:12]


def _finding(
    manifest: dict[str, Any],
    *,
    rule_id: str,
    title: str,
    severity: str,
    category: str,
    description: str,
    evidence: str,
    remediation: str,
    references: Iterable[str] = (),
    container: str = "",
) -> dict[str, Any]:
    meta = _meta(manifest)
    kind = manifest.get("kind") or "Resource"
    namespace = str(meta.get("namespace") or "")
    name = str(meta.get("name") or "")
    return {
        "id": _digest(kind, namespace, name, container, rule_id),
        "rule_id": rule_id,
        "title": title,
        "severity": severity,
        "category": category,
        "description": description,
        "evidence": evidence,
        "remediation": remediation,
        "references": list(references),
        "resource": {
            "id": _rid(manifest),
            "kind": kind,
            "namespace": namespace,
            "name": name,
        },
    }


def _image_is_mutable(image: str) -> bool:
    if "@sha256:" in image:
        return False
    last = image.rsplit("/", 1)[-1]
    if ":" not in last:
        return True
    tag = last.rsplit(":", 1)[1]
    return tag in {"latest", "stable", "main", "master", "dev"}


def _check_containers(manifest: dict[str, Any]) -> list[dict[str, Any]]:
    findings: list[dict[str, Any]] = []
    spec = _pod_spec(manifest) or {}
    pod_security = spec.get("securityContext") or {}
    pod_seccomp = (pod_security.get("seccompProfile") or {}).get("type")
    pod_run_as_non_root = pod_security.get("runAsNonRoot")
    pod_run_as_user = pod_security.get("runAsUser")
    service_account = spec.get("serviceAccountName") or spec.get("serviceAccount") or "default"
    automount = spec.get("automountServiceAccountToken")

    host_network = bool(spec.get("hostNetwork"))
    host_pid = bool(spec.get("hostPID"))
    host_ipc = bool(spec.get("hostIPC"))
    host_namespaces = [
        label
        for label, enabled in (("hostNetwork", host_network), ("hostPID", host_pid), ("hostIPC", host_ipc))
        if enabled
    ]
    if host_namespaces:
        findings.append(
            _finding(
                manifest,
                rule_id="KSV-002",
                title="Pod shares the host namespace",
                severity="high",
                category="Pod Security",
                description=(
                    "The pod joins a host namespace ("
                    + ", ".join(host_namespaces)
                    + "). This weakens isolation and may expose host processes, ports, or inter-process communication to the workload."
                ),
                evidence="spec." + " + spec.".join(host_namespaces) + " = true",
                remediation="Remove host-level namespace sharing unless the workload is a tightly controlled node agent. Never enable it for application workloads.",
                references=["https://kubernetes.io/docs/concepts/security/pod-security-standards/"],
            )
        )

    for field, container in _containers(manifest):
        cname = str(container.get("name") or "unnamed")
        display = f"{field}[{cname}]"
        security = container.get("securityContext") or {}
        image = str(container.get("image") or "")
        role = "init container" if field == "initContainers" else "container"

        if security.get("privileged") is True:
            findings.append(
                _finding(
                    manifest,
                    rule_id="KSV-001",
                    title="Privileged container",
                    severity="critical",
                    category="Pod Security",
                    description=f"The {role} '{cname}' runs with privileged: true. It has full access to the host kernel and devices, which effectively breaks container isolation.",
                    evidence=f"spec.{display}.securityContext.privileged = true",
                    remediation="Set privileged: false. If specific capabilities are needed, grant only the minimum capability and drop ALL others.",
                    references=["https://kubernetes.io/docs/tasks/configure-pod-container/security-context/"],
                    container=cname,
                )
            )

        if security.get("allowPrivilegeEscalation") is not False:
            findings.append(
                _finding(
                    manifest,
                    rule_id="KSV-003",
                    title="Privilege escalation not blocked",
                    severity="high",
                    category="Pod Security",
                    description=f"The {role} '{cname}' does not set allowPrivilegeEscalation: false. A process can gain more privileges than its parent through setuid binaries or capabilities.",
                    evidence=f"spec.{display}.securityContext.allowPrivilegeEscalation is not false",
                    remediation="Set securityContext.allowPrivilegeEscalation: false on every container.",
                    references=["https://kubernetes.io/docs/tasks/configure-pod-container/security-context/"],
                    container=cname,
                )
            )

        effective_run_as_user = security.get("runAsUser", pod_run_as_user)
        effective_non_root = security.get("runAsNonRoot", pod_run_as_non_root)
        if effective_run_as_user == 0:
            findings.append(
                _finding(
                    manifest,
                    rule_id="KSV-005",
                    title="Container runs as UID 0 (root)",
                    severity="high",
                    category="Pod Security",
                    description=f"The {role} '{cname}' explicitly runs as UID 0. Root inside the container increases the blast radius of a compromise.",
                    evidence=f"spec.{display}.securityContext.runAsUser = 0",
                    remediation="Run as a non-zero UID and set runAsNonRoot: true. Ensure the image supports an unprivileged user.",
                    references=["https://kubernetes.io/docs/tasks/configure-pod-container/security-context/"],
                    container=cname,
                )
            )
        elif effective_non_root is not True:
            findings.append(
                _finding(
                    manifest,
                    rule_id="KSV-005",
                    title="Root execution is not blocked",
                    severity="medium",
                    category="Pod Security",
                    description=f"The {role} '{cname}' does not set runAsNonRoot: true. If the image defaults to root, the container will run as root.",
                    evidence=f"spec.{display}.securityContext.runAsNonRoot is not true",
                    remediation="Set runAsNonRoot: true at the pod or container level and verify the image declares a non-root USER.",
                    references=["https://kubernetes.io/docs/concepts/security/pod-security-standards/"],
                    container=cname,
                )
            )

        added = [str(cap) for cap in (security.get("capabilities") or {}).get("add") or []]
        dangerous = {cap.upper() for cap in added} & {"ALL", "SYS_ADMIN", "NET_ADMIN", "SYS_PTRACE", "DAC_OVERRIDE", "SYS_MODULE"}
        if dangerous:
            findings.append(
                _finding(
                    manifest,
                    rule_id="KSV-006",
                    title="Dangerous Linux capability added",
                    severity="high" if "SYS_ADMIN" in dangerous or "ALL" in dangerous else "medium",
                    category="Pod Security",
                    description=f"The {role} '{cname}' adds high-impact Linux capabilities: {', '.join(sorted(dangerous))}.",
                    evidence=f"spec.{display}.securityContext.capabilities.add includes {', '.join(sorted(dangerous))}",
                    remediation="Drop ALL capabilities and add back only the specific capability required. Avoid SYS_ADMIN and ALL entirely.",
                    references=["https://kubernetes.io/docs/tasks/configure-pod-container/security-context/"],
                    container=cname,
                )
            )

        container_seccomp = (security.get("seccompProfile") or {}).get("type")
        if container_seccomp not in {"RuntimeDefault", "Localhost"} and pod_seccomp not in {"RuntimeDefault", "Localhost"}:
            findings.append(
                _finding(
                    manifest,
                    rule_id="KSV-007",
                    title="Seccomp profile is not restricted",
                    severity="low",
                    category="Pod Security",
                    description=f"The {role} '{cname}' does not use a RuntimeDefault or Localhost seccomp profile, exposing a larger kernel syscall surface.",
                    evidence=f"spec.{display}.securityContext.seccompProfile is unset",
                    remediation="Set securityContext.seccompProfile.type: RuntimeDefault at the pod level.",
                    references=["https://kubernetes.io/docs/tutorials/security/seccomp/"],
                    container=cname,
                )
            )

        if security.get("readOnlyRootFilesystem") is not True:
            findings.append(
                _finding(
                    manifest,
                    rule_id="KSV-008",
                    title="Root filesystem is writable",
                    severity="low",
                    category="Pod Security",
                    description=f"The {role} '{cname}' can write to its root filesystem. An attacker can persist tooling or modify application binaries.",
                    evidence=f"spec.{display}.securityContext.readOnlyRootFilesystem is not true",
                    remediation="Set readOnlyRootFilesystem: true and mount emptyDir volumes for paths that need writes.",
                    references=["https://kubernetes.io/docs/concepts/security/pod-security-standards/"],
                    container=cname,
                )
            )

        if security.get("procMount") == "Unmasked":
            findings.append(
                _finding(
                    manifest,
                    rule_id="KSV-009",
                    title="Host /proc is unmasked",
                    severity="high",
                    category="Pod Security",
                    description=f"The {role} '{cname}' uses procMount: Unmasked, exposing host procfs data and weakening isolation.",
                    evidence=f"spec.{display}.securityContext.procMount = Unmasked",
                    remediation="Remove procMount: Unmasked and use the default masked proc mount.",
                    container=cname,
                )
            )

        if image and _image_is_mutable(image):
            findings.append(
                _finding(
                    manifest,
                    rule_id="KSV-011",
                    title="Mutable image tag",
                    severity="medium",
                    category="Supply Chain",
                    description=f"The {role} '{cname}' uses image '{image}', which is not pinned to an immutable digest or version.",
                    evidence=f"spec.{display}.image = {image}",
                    remediation="Pin images to a specific version or, preferably, a sha256 digest and deploy via an admission policy that rejects mutable tags.",
                    references=["https://kubernetes.io/docs/concepts/containers/images/"],
                    container=cname,
                )
            )

        resources = container.get("resources") or {}
        limits = resources.get("limits") or {}
        requests = resources.get("requests") or {}
        if not limits:
            findings.append(
                _finding(
                    manifest,
                    rule_id="KSV-012",
                    title="No resource limits",
                    severity="medium",
                    category="Resource Hygiene",
                    description=f"The {role} '{cname}' has no CPU or memory limits. A runaway process can starve the node and other workloads.",
                    evidence=f"spec.{display}.resources.limits is empty",
                    remediation="Set CPU and memory limits. Start from observed usage and keep requests close to the limits.",
                    references=["https://kubernetes.io/docs/concepts/configuration/manage-resources-containers/"],
                    container=cname,
                )
            )
        elif not requests:
            findings.append(
                _finding(
                    manifest,
                    rule_id="KSV-013",
                    title="No resource requests",
                    severity="low",
                    category="Resource Hygiene",
                    description=f"The {role} '{cname}' sets limits but no requests. The scheduler has no reliable signal for placement.",
                    evidence=f"spec.{display}.resources.requests is empty",
                    remediation="Set CPU and memory requests so the scheduler can place pods and the HPA has a baseline.",
                    references=["https://kubernetes.io/docs/concepts/configuration/manage-resources-containers/"],
                    container=cname,
                )
            )

        if field == "containers":
            has_readiness = bool(container.get("readinessProbe"))
            has_liveness = bool(container.get("livenessProbe"))
            if not has_readiness or not has_liveness:
                missing = ", ".join(
                    name for name, present in (("readinessProbe", has_readiness), ("livenessProbe", has_liveness)) if not present
                )
                findings.append(
                    _finding(
                        manifest,
                        rule_id="KSV-010",
                        title="Missing health probes",
                        severity="low",
                        category="Availability",
                        description=f"The {role} '{cname}' is missing {missing}. Traffic may reach an unready pod, and failed processes may not be restarted.",
                        evidence=f"spec.{display}: {missing} missing",
                        remediation="Add liveness and readiness probes that reflect real application health, not just an open port.",
                        references=["https://kubernetes.io/docs/tasks/configure-pod-container/configure-liveness-readiness-startup-probes/"],
                        container=cname,
                    )
                )

        for env in container.get("env") or []:
            env_name = str(env.get("name") or "")
            value = env.get("value")
            if value is None:
                continue
            if re.search(r"(PASSWORD|PASSWD|SECRET|TOKEN|API[_-]?KEY|PRIVATE[_-]?KEY|CREDENTIAL)", env_name, re.IGNORECASE):
                findings.append(
                    _finding(
                        manifest,
                        rule_id="KSV-014",
                        title="Plaintext secret in environment variable",
                        severity="high",
                        category="Secrets",
                        description=f"The {role} '{cname}' embeds a credential directly in env var {env_name}. It is visible to anyone with pod read access and in manifests/CI history.",
                        evidence=f"spec.{display}.env[{env_name}] contains a literal value (value withheld)",
                        remediation="Move the value into a Secret and use valueFrom.secretKeyRef. Rotate the exposed credential.",
                        references=["https://kubernetes.io/docs/concepts/configuration/secret/"],
                        container=cname,
                    )
                )

        if security.get("privileged") is not True:
            for port in container.get("ports") or []:
                if port.get("hostPort"):
                    findings.append(
                        _finding(
                            manifest,
                            rule_id="KSV-015",
                            title="Container binds a host port",
                            severity="medium",
                            category="Network Exposure",
                            description=f"The {role} '{cname}' binds hostPort {port.get('hostPort')}. This pins the pod to a node and exposes the port on the host network.",
                            evidence=f"spec.{display}.ports[].hostPort = {port.get('hostPort')}",
                            remediation="Remove hostPort and expose the workload through a Service or Ingress instead.",
                            references=["https://kubernetes.io/docs/concepts/services-networking/"],
                            container=cname,
                        )
                    )

    volumes = spec.get("volumes") or []
    for volume in volumes:
        host_path = volume.get("hostPath")
        if not host_path:
            continue
        path = str(host_path.get("path") or "")
        sensitive = path == "/" or path.startswith(("/var/run/docker.sock", "/run/containerd", "/etc", "/var/lib/kubelet", "/proc", "/sys", "/root"))
        findings.append(
            _finding(
                manifest,
                rule_id="KSV-004",
                title="Host path mounted into pod",
                severity="critical" if sensitive else "high",
                category="Pod Security",
                description=(
                    f"Volume '{volume.get('name')}' mounts host path '{path}' into the pod. "
                    + ("This path is highly sensitive and can give the container host control." if sensitive else "Host paths bypass container filesystem isolation and can expose node data.")
                ),
                evidence=f"spec.volumes[{volume.get('name')}].hostPath.path = {path}",
                remediation="Use a PersistentVolumeClaim, emptyDir, or projected volume. If hostPath is unavoidable, mount a narrow read-only path and enforce it with admission policy.",
                references=["https://kubernetes.io/docs/concepts/storage/volumes/#hostpath"],
            )
        )

    if automount is not False and service_account == "default":
        findings.append(
            _finding(
                manifest,
                rule_id="KSV-016",
                title="Default service account token is mounted",
                severity="low",
                category="RBAC",
                description="The pod uses the default service account and does not disable token automounting. Any RBAC granted to that account is available to the workload.",
                evidence="spec.automountServiceAccountToken is not false and spec.serviceAccountName = default",
                remediation="Create a dedicated service account with minimal permissions and set automountServiceAccountToken: false when the API is not needed.",
                references=["https://kubernetes.io/docs/concepts/security/service-accounts/"],
            )
        )

    return findings


def _check_workload(manifest: dict[str, Any]) -> list[dict[str, Any]]:
    findings: list[dict[str, Any]] = []
    kind = manifest.get("kind")
    meta = _meta(manifest)
    namespace = str(meta.get("namespace") or "default")
    if namespace == "default" and kind not in {"Namespace", "Node"}:
        findings.append(
            _finding(
                manifest,
                rule_id="KSV-017",
                title="Workload runs in the default namespace",
                severity="low",
                category="Resource Hygiene",
                description="The resource is deployed to the default namespace, which usually has weaker policies and no ownership boundary.",
                evidence="metadata.namespace = default",
                remediation="Move the workload into a dedicated namespace with RBAC, NetworkPolicy, and resource quotas.",
            )
        )

    if kind == "Pod" and not meta.get("ownerReferences"):
        findings.append(
            _finding(
                manifest,
                rule_id="KSV-018",
                title="Bare Pod is not managed by a controller",
                severity="medium",
                category="Availability",
                description="This Pod has no owner. If the node fails or the Pod is deleted, nothing recreates it.",
                evidence="metadata.ownerReferences is empty",
                remediation="Use a Deployment, StatefulSet, DaemonSet, or Job so the workload is reconciled automatically.",
                references=["https://kubernetes.io/docs/concepts/workloads/controllers/"],
            )
        )
    return findings


def _check_service(manifest: dict[str, Any]) -> list[dict[str, Any]]:
    spec = manifest.get("spec") or {}
    svc_type = spec.get("type") or "ClusterIP"
    if svc_type == "NodePort":
        return [
            _finding(
                manifest,
                rule_id="KSV-019",
                title="Service is exposed through a node port",
                severity="medium",
                category="Network Exposure",
                description="A NodePort service opens a port on every node. If a firewall or security group allows it, the service is reachable from outside the cluster.",
                evidence=f"spec.type = NodePort (ports: {', '.join(str(p.get('nodePort')) for p in spec.get('ports') or [] if p.get('nodePort'))})",
                remediation="Use a ClusterIP with an Ingress, or restrict node-port access at the network/firewall layer.",
                references=["https://kubernetes.io/docs/concepts/services-networking/service/#type-nodeport"],
            )
        ]
    if svc_type == "LoadBalancer" and not spec.get("loadBalancerSourceRanges"):
        return [
            _finding(
                manifest,
                rule_id="KSV-020",
                title="LoadBalancer has no source range restriction",
                severity="medium",
                category="Network Exposure",
                description="The LoadBalancer accepts traffic from any source unless the cloud or an external firewall restricts it.",
                evidence="spec.loadBalancerSourceRanges is empty",
                remediation="Set loadBalancerSourceRanges or enforce network policy/firewall rules around the ingress path.",
                references=["https://kubernetes.io/docs/concepts/services-networking/service/#loadbalancer"],
            )
        ]
    return []


def _check_ingress(manifest: dict[str, Any]) -> list[dict[str, Any]]:
    spec = manifest.get("spec") or {}
    if spec.get("tls"):
        return []
    return [
        _finding(
            manifest,
            rule_id="KSV-021",
            title="Ingress has no TLS configuration",
            severity="medium",
            category="Network Exposure",
            description="Traffic routed by this Ingress is not configured for TLS, so credentials and payloads may cross the network in cleartext.",
            evidence="spec.tls is empty",
            remediation="Add a TLS block referencing a certificate Secret and redirect HTTP to HTTPS at the controller.",
            references=["https://kubernetes.io/docs/concepts/services-networking/ingress/#tls"],
        )
    ]


def _check_rbac(manifest: dict[str, Any]) -> list[dict[str, Any]]:
    findings: list[dict[str, Any]] = []
    kind = manifest.get("kind")
    if kind in {"Role", "ClusterRole"}:
        for index, rule in enumerate(manifest.get("rules") or []):
            verbs = {str(v) for v in rule.get("verbs") or []}
            resources = {str(r) for r in rule.get("resources") or []}
            api_groups = {str(g) for g in rule.get("apiGroups") or []}
            if "*" in verbs and "*" in resources:
                findings.append(
                    _finding(
                        manifest,
                        rule_id="KSV-022",
                        title="RBAC rule grants wildcard permissions",
                        severity="critical" if "*" in api_groups else "high",
                        category="RBAC",
                        description=(
                            f"rules[{index}] grants all verbs on all resources"
                            + (" across all API groups" if "*" in api_groups else "")
                            + ". This is equivalent to broad administrative access."
                        ),
                        evidence=f"rules[{index}].verbs includes * and resources includes *",
                        remediation="Replace wildcards with the exact resources and verbs the workload needs. Split broad roles into smaller, purpose-specific bindings.",
                        references=["https://kubernetes.io/docs/reference/access-authn-authz/rbac/#referring-to-resources"],
                    )
                )
            elif "*" in verbs and ("secrets" in resources or "*" in resources):
                findings.append(
                    _finding(
                        manifest,
                        rule_id="KSV-023",
                        title="Broad secret access",
                        severity="high",
                        category="RBAC",
                        description=f"rules[{index}] grants wildcard verbs over Secrets. This allows disclosure or tampering with every credential the role can see.",
                        evidence=f"rules[{index}].verbs includes * and resources includes secrets",
                        remediation="Restrict Secret access to named resources and minimal verbs. Prefer workload identity or external secret injection.",
                        references=["https://kubernetes.io/docs/reference/access-authn-authz/rbac/"],
                    )
                )
    if kind in {"RoleBinding", "ClusterRoleBinding"}:
        role_ref = manifest.get("roleRef") or {}
        role_name = str(role_ref.get("name") or "")
        if role_name == "cluster-admin":
            subjects = manifest.get("subjects") or []
            risky = [
                subject
                for subject in subjects
                if str(subject.get("kind")) == "ServiceAccount"
                and str(subject.get("namespace") or "") not in SKIP_NAMESPACES
                and not str(subject.get("name") or "").startswith("system:")
            ]
            if risky or kind == "ClusterRoleBinding" and not subjects:
                subject_text = ", ".join(
                    f"{s.get('namespace')}/{s.get('name')}" for s in risky
                ) or "an unspecified subject"
                findings.append(
                    _finding(
                        manifest,
                        rule_id="KSV-024",
                        title="cluster-admin bound to a workload identity",
                        severity="critical",
                        category="RBAC",
                        description=f"This binding grants cluster-admin to {subject_text}. A compromised workload can control the entire cluster.",
                        evidence="roleRef.name = cluster-admin",
                        remediation="Remove the cluster-admin binding. Create a narrow Role for the workload and bind it in a single namespace.",
                        references=["https://kubernetes.io/docs/reference/access-authn-authz/rbac/#user-facing-roles"],
                    )
                )
    return findings


def _check_namespace_aggregate(
    manifest: dict[str, Any],
    namespaces_with_workloads: set[str],
    namespaces_with_policies: set[str],
) -> list[dict[str, Any]]:
    namespace = str(_meta(manifest).get("name") or "")
    if namespace in namespaces_with_workloads and namespace not in namespaces_with_policies and namespace not in SKIP_NAMESPACES:
        return [
            _finding(
                manifest,
                rule_id="KSV-025",
                title="Namespace has no NetworkPolicy",
                severity="medium",
                category="Network Exposure",
                description="Workloads in this namespace are not covered by a NetworkPolicy. By default, all pods can reach all other pods across the cluster.",
                evidence=f"no NetworkPolicy found in namespace {namespace}",
                remediation="Add a default-deny ingress/egress policy, then allow only required flows explicitly.",
                references=["https://kubernetes.io/docs/concepts/services-networking/network-policies/"],
            )
        ]
    return []


def scan_manifest(manifest: dict[str, Any]) -> list[dict[str, Any]]:
    kind = manifest.get("kind")
    if _is_generated(manifest) or kind in {"Node"}:
        return []
    findings: list[dict[str, Any]] = []
    findings.extend(_check_workload(manifest))
    if _pod_spec(manifest) is not None:
        findings.extend(_check_containers(manifest))
    if kind == "Service":
        findings.extend(_check_service(manifest))
    if kind == "Ingress":
        findings.extend(_check_ingress(manifest))
    if kind in {"Role", "ClusterRole", "RoleBinding", "ClusterRoleBinding"}:
        findings.extend(_check_rbac(manifest))
    return findings


def _grade(risk: float) -> str:
    if risk >= 80:
        return "F"
    if risk >= 60:
        return "E"
    if risk >= 40:
        return "D"
    if risk >= 22:
        return "C"
    if risk >= 10:
        return "B"
    return "A"


def _summarize(findings: list[dict[str, Any]], resources_scanned: int, snapshot: dict[str, Any]) -> dict[str, Any]:
    counts = {"critical": 0, "high": 0, "medium": 0, "low": 0, "info": 0}
    for finding in findings:
        counts[finding["severity"]] = counts.get(finding["severity"], 0) + 1
    weighted = sum(SEVERITY_WEIGHT.get(finding["severity"], 0) for finding in findings)
    risk_score = round(100 * (1 - math.exp(-weighted / 80))) if weighted else 0
    categories: dict[str, int] = {}
    kinds: dict[str, int] = {}
    namespaces: dict[str, int] = {}
    for finding in findings:
        categories[finding["category"]] = categories.get(finding["category"], 0) + 1
        kinds[finding["resource"]["kind"]] = kinds.get(finding["resource"]["kind"], 0) + 1
        ns = finding["resource"]["namespace"] or "(cluster)"
        namespaces[ns] = namespaces.get(ns, 0) + 1

    return {
        "scanned_at": _now(),
        "scope": {
            "resources": resources_scanned,
            "cluster": (snapshot.get("cluster") or {}).get("name", ""),
            "mode": "entire-cluster",
        },
        "summary": {
            **counts,
            "total": len(findings),
            "risk_score": risk_score,
            "grade": _grade(risk_score),
        },
        "by_category": [
            {"category": name, "count": count}
            for name, count in sorted(categories.items(), key=lambda pair: (-pair[1], pair[0]))
        ],
        "by_kind": [
            {"kind": name, "count": count}
            for name, count in sorted(kinds.items(), key=lambda pair: (-pair[1], pair[0]))
        ],
        "by_namespace": [
            {"namespace": name, "count": count}
            for name, count in sorted(namespaces.items(), key=lambda pair: (-pair[1], pair[0]))
        ],
        "findings": sorted(
            findings,
            key=lambda item: (
                SEVERITY_ORDER.get(item["severity"], 9),
                item["resource"]["namespace"],
                item["resource"]["name"],
                item["title"],
            ),
        ),
    }


def scan_snapshot(snapshot: dict[str, Any]) -> dict[str, Any]:
    manifests: dict[str, dict[str, Any]] = snapshot.get("_manifests") or {}
    findings: list[dict[str, Any]] = []
    namespaces_with_workloads: set[str] = set()
    namespaces_with_policies: set[str] = set()
    for manifest in manifests.values():
        kind = manifest.get("kind")
        ns = str(_meta(manifest).get("namespace") or "")
        if kind in {"Deployment", "StatefulSet", "DaemonSet", "CronJob", "Job", "Pod"} and ns:
            namespaces_with_workloads.add(ns)
        if kind == "NetworkPolicy" and ns:
            namespaces_with_policies.add(ns)
    for manifest in manifests.values():
        findings.extend(scan_manifest(manifest))
        if manifest.get("kind") == "Namespace":
            findings.extend(_check_namespace_aggregate(manifest, namespaces_with_workloads, namespaces_with_policies))
    return _summarize(findings, len(manifests), snapshot)


def scan_resource(snapshot: dict[str, Any], resource_id: str) -> dict[str, Any] | None:
    manifest = (snapshot.get("_manifests") or {}).get(resource_id)
    if manifest is None:
        return None
    findings = scan_manifest(manifest)
    return _summarize(findings, 1, snapshot) | {
        "scope": {"resources": 1, "cluster": (snapshot.get("cluster") or {}).get("name", ""), "mode": "single-resource"}
    }
