"""A realistic demo cluster so the console is usable without credentials."""

from __future__ import annotations

import hashlib
from datetime import datetime, timezone
from typing import Any

from .kube import build_snapshot


def _created(days: int, hours: int = 0) -> str:
    from datetime import timedelta

    moment = datetime.now(timezone.utc) - timedelta(days=days, hours=hours)
    return moment.isoformat(timespec="seconds").replace("+00:00", "Z")


def _namespace(name: str, labels: dict[str, str] | None = None, days: int = 120) -> dict[str, Any]:
    return {
        "apiVersion": "v1",
        "kind": "Namespace",
        "metadata": {"name": name, "labels": labels or {}, "creationTimestamp": _created(days)},
        "status": {"phase": "Active"},
    }


def _node(
    name: str,
    roles: list[str],
    cpu: str,
    memory: str,
    pods: str,
    ip: str,
    kubelet: str = "v1.31.4",
    ready: bool = True,
) -> dict[str, Any]:
    labels = {"kubernetes.io/hostname": name, "kubernetes.io/os": "linux"}
    for role in roles:
        labels[f"node-role.kubernetes.io/{role}"] = ""
    return {
        "apiVersion": "v1",
        "kind": "Node",
        "metadata": {"name": name, "labels": labels, "creationTimestamp": _created(210)},
        "spec": {},
        "status": {
            "conditions": [{"type": "Ready", "status": "True" if ready else "False", "reason": "KubeletReady"}],
            "capacity": {"cpu": cpu, "memory": memory, "pods": pods},
            "allocatable": {"cpu": cpu, "memory": memory, "pods": pods},
            "addresses": [{"type": "InternalIP", "address": ip}, {"type": "Hostname", "address": name}],
            "nodeInfo": {
                "kubeletVersion": kubelet,
                "osImage": "Ubuntu 24.04.1 LTS",
                "containerRuntimeVersion": "containerd://1.7.22",
                "architecture": "amd64",
            },
        },
    }


def _container(
    name: str,
    image: str,
    *,
    port: int | None = None,
    resources: dict[str, Any] | None = None,
    security: dict[str, Any] | None = None,
    env: list[dict[str, Any]] | None = None,
    probes: bool = False,
    command: list[str] | None = None,
) -> dict[str, Any]:
    container: dict[str, Any] = {"name": name, "image": image}
    if command:
        container["command"] = command
    if port:
        container["ports"] = [{"containerPort": port, "protocol": "TCP"}]
    if env:
        container["env"] = env
    if resources:
        container["resources"] = resources
    if security:
        container["securityContext"] = security
    if probes:
        container["readinessProbe"] = {
            "httpGet": {"path": "/healthz", "port": port or 8080},
            "initialDelaySeconds": 5,
            "periodSeconds": 10,
        }
        container["livenessProbe"] = {
            "httpGet": {"path": "/healthz", "port": port or 8080},
            "initialDelaySeconds": 15,
            "periodSeconds": 20,
        }
    return container


def _probes_ok(port: int = 8080) -> bool:
    return True


def _workload(
    kind: str,
    name: str,
    namespace: str,
    containers: list[dict[str, Any]],
    *,
    labels: dict[str, str] | None = None,
    replicas: int = 1,
    ready: int | None = None,
    pod_spec: dict[str, Any] | None = None,
    status: dict[str, Any] | None = None,
    init_containers: list[dict[str, Any]] | None = None,
    volumes: list[dict[str, Any]] | None = None,
    schedule: str | None = None,
    service_account: str | None = None,
    annotations: dict[str, str] | None = None,
    days: int = 45,
) -> dict[str, Any]:
    labels = labels or {"app": name}
    template_spec: dict[str, Any] = {"containers": containers}
    if init_containers:
        template_spec["initContainers"] = init_containers
    if volumes:
        template_spec["volumes"] = volumes
    if service_account:
        template_spec["serviceAccountName"] = service_account
    if pod_spec:
        template_spec.update(pod_spec)
    template = {"metadata": {"labels": labels}, "spec": template_spec}
    meta: dict[str, Any] = {
        "name": name,
        "namespace": namespace,
        "labels": labels,
        "creationTimestamp": _created(days),
    }
    if annotations:
        meta["annotations"] = annotations

    manifest: dict[str, Any] = {
        "apiVersion": "batch/v1" if kind == "CronJob" else "apps/v1",
        "kind": kind,
        "metadata": meta,
    }
    if kind == "CronJob":
        manifest["spec"] = {
            "schedule": schedule or "*/15 * * * *",
            "concurrencyPolicy": "Allow",
            "jobTemplate": {
                "spec": {
                    "backoffLimit": 2,
                    "template": template,
                }
            },
        }
        manifest["status"] = {"lastScheduleTime": _created(0, 1)}
        return manifest

    manifest["spec"] = {
        "replicas": replicas,
        "selector": {"matchLabels": labels},
        "template": template,
    }
    if kind == "StatefulSet":
        manifest["spec"]["serviceName"] = name
        manifest["spec"]["podManagementPolicy"] = "OrderedReady"
    if "serviceAccountName" not in template_spec:
        manifest["spec"]["template"]["spec"]["serviceAccountName"] = "default"
    desired = replicas if kind != "DaemonSet" else 3
    ready = ready if ready is not None else desired
    if status is not None:
        manifest["status"] = status
    elif kind == "DaemonSet":
        manifest["status"] = {
            "desiredNumberScheduled": desired,
            "numberReady": ready,
            "numberAvailable": ready,
            "updatedNumberScheduled": desired,
        }
    else:
        manifest["status"] = {
            "replicas": desired,
            "readyReplicas": ready,
            "availableReplicas": ready,
            "updatedReplicas": desired,
            "observedGeneration": 3,
            "conditions": [
                {"type": "Available", "status": "True" if ready >= desired else "False"},
                {"type": "Progressing", "status": "True"},
            ],
        }
    return manifest


def _service(
    name: str,
    namespace: str,
    selector: dict[str, str],
    port: int,
    target_port: int | None = None,
    svc_type: str = "ClusterIP",
    node_port: int | None = None,
    days: int = 45,
) -> dict[str, Any]:
    port_spec: dict[str, Any] = {
        "name": "http" if port not in (5432, 6379, 9090, 3000) else "tcp",
        "port": port,
        "targetPort": target_port or port,
        "protocol": "TCP",
    }
    if node_port:
        port_spec["nodePort"] = node_port
    return {
        "apiVersion": "v1",
        "kind": "Service",
        "metadata": {
            "name": name,
            "namespace": namespace,
            "labels": {"app": selector.get("app", name)},
            "creationTimestamp": _created(days),
        },
        "spec": {"type": svc_type, "selector": selector, "ports": [port_spec]},
        "status": {"loadBalancer": {}},
    }


def _ingress(
    name: str,
    namespace: str,
    host: str,
    routes: list[tuple[str, str, int]],
    *,
    tls: bool = True,
    secret_name: str = "shop-tls",
) -> dict[str, Any]:
    paths: dict[str, list[dict[str, Any]]] = {}
    for path, service, port in routes:
        paths.setdefault(service, []).append(
            {
                "path": path,
                "pathType": "Prefix",
                "backend": {"service": {"name": service, "port": {"number": port}}},
            }
        )
    rules = []
    for service, service_paths in paths.items():
        rules.append({"host": host, "http": {"paths": service_paths}})
    manifest: dict[str, Any] = {
        "apiVersion": "networking.k8s.io/v1",
        "kind": "Ingress",
        "metadata": {
            "name": name,
            "namespace": namespace,
            "labels": {"app": name},
            "creationTimestamp": _created(40),
        },
        "spec": {"ingressClassName": "nginx", "rules": rules},
        "status": {"loadBalancer": {"ingress": [{"ip": "203.0.113.24"}]}},
    }
    if tls:
        manifest["spec"]["tls"] = [{"hosts": [host], "secretName": secret_name}]
    return manifest


def _pods(workloads: list[dict[str, Any]], node_names: list[str]) -> list[dict[str, Any]]:
    pods: list[dict[str, Any]] = []
    for index, workload in enumerate(workloads):
        kind = workload.get("kind")
        if kind not in {"Deployment", "StatefulSet", "DaemonSet"}:
            continue
        spec = workload.get("spec") or {}
        template = spec.get("template") or {}
        pod_spec = (template.get("spec") or {}).copy()
        labels = dict((template.get("metadata") or {}).get("labels") or {})
        status = workload.get("status") or {}
        desired = int(status.get("replicas") or status.get("desiredNumberScheduled") or 1)
        ready = int(status.get("readyReplicas") or status.get("numberReady") or desired)
        ns = workload["metadata"]["namespace"]
        name = workload["metadata"]["name"]
        for index_in_workload in range(min(desired, 4 if desired > 4 else desired)):
            ready_pod = index_in_workload < ready
            digest = hashlib.sha1(f"{ns}/{name}/{index_in_workload}".encode()).hexdigest()
            suffix = digest[:5] if kind == "Deployment" else str(index_in_workload)
            prefix = f"{name}-{digest[:9]}-{suffix}" if kind == "Deployment" else f"{name}-{suffix}"
            node = node_names[(index + index_in_workload) % len(node_names)]
            pod_spec_copy = {
                **pod_spec,
                "nodeName": node,
                "restartPolicy": "Always",
            }
            containers = pod_spec_copy.get("containers") or []
            container_statuses = []
            for container in containers:
                container_statuses.append(
                    {
                        "name": container.get("name"),
                        "image": container.get("image"),
                        "ready": ready_pod,
                        "restartCount": 0 if ready_pod else 7,
                        "started": ready_pod,
                        "state": (
                            {"running": {"startedAt": _created(1)}}
                            if ready_pod
                            else {"waiting": {"reason": "CrashLoopBackOff", "message": "back-off 5m0s restarting failed container"}}
                        ),
                    }
                )
            phase = "Running" if ready_pod else ("Running" if index_in_workload % 2 == 0 else "Pending")
            pod = {
                "apiVersion": "v1",
                "kind": "Pod",
                "metadata": {
                    "name": prefix,
                    "namespace": ns,
                    "labels": labels,
                    "creationTimestamp": _created(3, index_in_workload),
                    "ownerReferences": [
                        {
                            "apiVersion": workload.get("apiVersion"),
                            "kind": kind,
                            "name": name,
                            "uid": f"demo-{abs(hash((ns, name))) % 10**8}",
                            "controller": True,
                            "blockOwnerDeletion": True,
                        }
                    ],
                },
                "spec": pod_spec_copy,
                "status": {
                    "phase": phase,
                    "podIP": f"10.42.{index + 1}.{index_in_workload + 20}",
                    "hostIP": f"10.0.1.{11 + (index % 3)}",
                    "startTime": _created(3, index_in_workload),
                    "containerStatuses": container_statuses,
                    "conditions": [
                        {
                            "type": "Ready",
                            "status": "True" if ready_pod else "False",
                            "reason": "ContainersReady" if ready_pod else "ContainersNotReady",
                        }
                    ],
                },
            }
            if not ready_pod:
                pod["status"]["reason"] = "CrashLoopBackOff"
            pods.append(pod)
    return pods


def demo_manifests() -> list[dict[str, Any]]:
    resources: list[dict[str, Any]] = []
    resources.extend(
        [
            _namespace("shop", {"pod-security.kubernetes.io/enforce": "baseline", "team": "commerce"}),
            _namespace("payments", {"team": "fintech"}),
            _namespace("observability", {"team": "platform"}),
            _namespace("platform", {"team": "platform"}),
        ]
    )
    nodes = [
        _node("control-plane-1", ["control-plane"], "8", "32Gi", "110", "10.0.1.10"),
        _node("worker-1", ["worker"], "16", "64Gi", "110", "10.0.1.11"),
        _node("worker-2", ["worker"], "16", "64Gi", "110", "10.0.1.12"),
    ]
    resources.extend(nodes)

    hardened = {
        "allowPrivilegeEscalation": False,
        "runAsNonRoot": True,
        "readOnlyRootFilesystem": True,
        "capabilities": {"drop": ["ALL"]},
        "seccompProfile": {"type": "RuntimeDefault"},
    }
    standard_resources = {
        "requests": {"cpu": "100m", "memory": "128Mi"},
        "limits": {"cpu": "500m", "memory": "512Mi"},
    }

    workloads: list[dict[str, Any]] = []
    workloads.append(
        _workload(
            "Deployment",
            "frontend",
            "shop",
            [
                _container(
                    "web",
                    "nginxinc/nginx-unprivileged:1.27.1-alpine",
                    port=8080,
                    resources=standard_resources,
                    security=hardened,
                    probes=True,
                )
            ],
            replicas=3,
            ready=3,
            labels={"app": "frontend", "tier": "web"},
            annotations={"deployment.kubernetes.io/revision": "8"},
        )
    )
    workloads.append(
        _workload(
            "Deployment",
            "cart-api",
            "shop",
            [
                _container(
                    "api",
                    "ghcr.io/northstar/cart-api:latest",
                    port=8080,
                    env=[
                        {"name": "DB_HOST", "value": "payments-db.payments.svc.cluster.local"},
                        {"name": "DB_PASSWORD", "value": "northstar-demo-password"},
                        {"name": "LOG_LEVEL", "value": "debug"},
                    ],
                    security={
                        "privileged": True,
                        "allowPrivilegeEscalation": True,
                        "runAsUser": 0,
                        "readOnlyRootFilesystem": False,
                        "capabilities": {"add": ["NET_ADMIN", "SYS_ADMIN"]},
                    },
                )
            ],
            replicas=3,
            ready=2,
            labels={"app": "cart-api", "tier": "api"},
            volumes=[
                {
                    "name": "docker-sock",
                    "hostPath": {"path": "/var/run/docker.sock", "type": "Socket"},
                }
            ],
            pod_spec={
                "volumes": [
                    {
                        "name": "docker-sock",
                        "hostPath": {"path": "/var/run/docker.sock", "type": "Socket"},
                    }
                ],
                "hostNetwork": True,
                "hostPID": True,
            },
        )
    )
    workloads.append(
        _workload(
            "StatefulSet",
            "redis",
            "shop",
            [
                _container(
                    "redis",
                    "redis:7.4-alpine",
                    port=6379,
                    resources={"requests": {"cpu": "50m", "memory": "64Mi"}},
                    probes=True,
                )
            ],
            replicas=1,
            ready=1,
            labels={"app": "redis", "tier": "cache"},
            volumes=[{"name": "data", "emptyDir": {}}],
        )
    )
    workloads.append(
        _workload(
            "Deployment",
            "order-worker",
            "shop",
            [
                _container(
                    "worker",
                    "ghcr.io/northstar/order-worker:1.8.2",
                    resources=standard_resources,
                    security=hardened,
                )
            ],
            replicas=2,
            ready=2,
            labels={"app": "order-worker", "tier": "worker"},
        )
    )

    workloads.append(
        _workload(
            "Deployment",
            "payment-api",
            "payments",
            [
                _container(
                    "api",
                    "ghcr.io/northstar/payments:2.4.1",
                    port=8080,
                    resources={
                        "requests": {"cpu": "250m", "memory": "256Mi"},
                        "limits": {"cpu": "750m", "memory": "768Mi"},
                    },
                    security={
                        "allowPrivilegeEscalation": False,
                        "runAsNonRoot": True,
                        "readOnlyRootFilesystem": False,
                        "capabilities": {"drop": ["ALL"]},
                    },
                    probes=True,
                )
            ],
            replicas=2,
            ready=2,
            labels={"app": "payment-api", "tier": "api"},
            pod_spec={"automountServiceAccountToken": True},
        )
    )
    workloads.append(
        _workload(
            "StatefulSet",
            "payment-db",
            "payments",
            [
                _container(
                    "postgres",
                    "postgres:16.3",
                    port=5432,
                    resources={
                        "requests": {"cpu": "500m", "memory": "1Gi"},
                        "limits": {"cpu": "2", "memory": "4Gi"},
                    },
                    env=[
                        {"name": "POSTGRES_DB", "value": "payments"},
                        {"name": "POSTGRES_USER", "value": "payments"},
                        {"name": "POSTGRES_PASSWORD", "value": "demo-db-password"},
                    ],
                    security={
                        "privileged": True,
                        "allowPrivilegeEscalation": True,
                    },
                )
            ],
            replicas=1,
            ready=1,
            labels={"app": "payments-db", "tier": "database"},
            volumes=[
                {
                    "name": "data",
                    "hostPath": {"path": "/mnt/payments-data", "type": "DirectoryOrCreate"},
                }
            ],
            pod_spec={
                "volumes": [
                    {
                        "name": "data",
                        "hostPath": {"path": "/mnt/payments-data", "type": "DirectoryOrCreate"},
                    }
                ],
                "hostIPC": True,
            },
            service_account="payment-api",
        )
    )
    workloads.append(
        _workload(
            "CronJob",
            "reconcile",
            "payments",
            [
                _container(
                    "reconcile",
                    "ghcr.io/northstar/reconcile:latest",
                    command=["/bin/reconcile", "--dry-run=false"],
                )
            ],
            labels={"app": "reconcile"},
            schedule="*/15 * * * *",
            service_account="default",
        )
    )
    workloads.append(
        _workload(
            "StatefulSet",
            "prometheus",
            "observability",
            [
                _container(
                    "prometheus",
                    "prom/prometheus:v2.54.1",
                    port=9090,
                    resources={
                        "requests": {"cpu": "500m", "memory": "1Gi"},
                        "limits": {"cpu": "2", "memory": "4Gi"},
                    },
                )
            ],
            replicas=1,
            ready=0,
            labels={"app": "prometheus", "tier": "monitoring"},
            volumes=[
                {
                    "name": "data",
                    "hostPath": {"path": "/var/lib/prometheus", "type": "DirectoryOrCreate"},
                }
            ],
            pod_spec={
                "volumes": [
                    {
                        "name": "data",
                        "hostPath": {"path": "/var/lib/prometheus", "type": "DirectoryOrCreate"},
                    }
                ],
                "hostNetwork": True,
                "hostPID": True,
            },
        )
    )
    workloads.append(
        _workload(
            "Deployment",
            "grafana",
            "observability",
            [
                _container(
                    "grafana",
                    "grafana/grafana:11.2.0",
                    port=3000,
                    resources=standard_resources,
                    env=[
                        {"name": "GF_SECURITY_ADMIN_USER", "value": "admin"},
                        {"name": "GF_SECURITY_ADMIN_PASSWORD", "value": "northstar-grafana"},
                    ],
                )
            ],
            replicas=2,
            ready=2,
            labels={"app": "grafana", "tier": "monitoring"},
        )
    )
    workloads.append(
        _workload(
            "Deployment",
            "ingress-nginx-controller",
            "platform",
            [
                _container(
                    "controller",
                    "registry.k8s.io/ingress-nginx/controller:v1.11.3",
                    port=443,
                    resources={
                        "requests": {"cpu": "100m", "memory": "128Mi"},
                        "limits": {"cpu": "1", "memory": "512Mi"},
                    },
                    security={
                        "allowPrivilegeEscalation": True,
                        "runAsNonRoot": False,
                        "capabilities": {"add": ["NET_BIND_SERVICE"], "drop": ["ALL"]},
                    },
                )
            ],
            replicas=2,
            ready=2,
            labels={"app.kubernetes.io/name": "ingress-nginx", "app": "ingress-nginx"},
            pod_spec={
                "hostNetwork": True,
                "dnsPolicy": "ClusterFirstWithHostNet",
                "terminationGracePeriodSeconds": 300,
            },
            service_account="ingress-nginx",
        )
    )
    workloads.append(
        _workload(
            "Deployment",
            "cert-manager",
            "platform",
            [
                _container(
                    "controller",
                    "quay.io/jetstack/cert-manager-controller:v1.16.1",
                    resources=standard_resources,
                    security={
                        "allowPrivilegeEscalation": False,
                        "runAsNonRoot": True,
                        "readOnlyRootFilesystem": True,
                        "capabilities": {"drop": ["ALL"]},
                        "seccompProfile": {"type": "RuntimeDefault"},
                    },
                )
            ],
            replicas=1,
            ready=1,
            labels={"app": "cert-manager", "app.kubernetes.io/component": "controller"},
            service_account="cert-manager",
        )
    )
    workloads.append(
        _workload(
            "Deployment",
            "metrics-server",
            "platform",
            [
                _container(
                    "metrics-server",
                    "registry.k8s.io/metrics-server/metrics-server:v0.7.2",
                    resources=standard_resources,
                    security={
                        "allowPrivilegeEscalation": False,
                        "runAsNonRoot": True,
                        "capabilities": {"drop": ["ALL"]},
                    },
                )
            ],
            replicas=1,
            ready=1,
            labels={"app": "metrics-server"},
            service_account="metrics-server",
        )
    )
    resources.extend(workloads)

    resources.extend(
        [
            _service("frontend", "shop", {"app": "frontend"}, 80, 8080),
            _service("cart-api", "shop", {"app": "cart-api"}, 80, 8080),
            _service("redis", "shop", {"app": "redis"}, 6379),
            _service("payment-api", "payments", {"app": "payment-api"}, 80, 8080),
            _service("payments-db", "payments", {"app": "payments-db"}, 5432, svc_type="NodePort", node_port=30432),
            _service("prometheus", "observability", {"app": "prometheus"}, 9090),
            _service("grafana", "observability", {"app": "grafana"}, 80, 3000),
            _service("ingress-nginx", "platform", {"app": "ingress-nginx"}, 443, 443, svc_type="LoadBalancer"),
        ]
    )
    resources.extend(
        [
            _ingress(
                "shop",
                "shop",
                "shop.northstar.example",
                [("/", "frontend", 80), ("/api", "cart-api", 80)],
                tls=True,
            ),
            _ingress(
                "grafana",
                "observability",
                "grafana.northstar.example",
                [("/", "grafana", 80)],
                tls=True,
                secret_name="grafana-tls",
            ),
            _ingress(
                "payments",
                "payments",
                "pay.northstar.example",
                [("/", "payment-api", 80)],
                tls=False,
            ),
        ]
    )

    resources.extend(
        [
            {
                "apiVersion": "networking.k8s.io/v1",
                "kind": "NetworkPolicy",
                "metadata": {"name": "shop-default", "namespace": "shop", "creationTimestamp": _created(60)},
                "spec": {
                    "podSelector": {},
                    "policyTypes": ["Ingress", "Egress"],
                    "ingress": [
                        {
                            "from": [
                                {"namespaceSelector": {"matchLabels": {"kubernetes.io/metadata.name": "shop"}}},
                                {"namespaceSelector": {"matchLabels": {"kubernetes.io/metadata.name": "platform"}}},
                            ]
                        }
                    ],
                    "egress": [
                        {"to": [{"namespaceSelector": {"matchLabels": {"kubernetes.io/metadata.name": "shop"}}}]},
                        {"ports": [{"protocol": "TCP", "port": 53}, {"protocol": "UDP", "port": 53}]},
                    ],
                },
            },
            {
                "apiVersion": "v1",
                "kind": "ConfigMap",
                "metadata": {"name": "app-config", "namespace": "shop", "creationTimestamp": _created(80)},
                "data": {
                    "FEATURE_CHECKOUT_V2": "true",
                    "DEFAULT_CURRENCY": "USD",
                    "LOG_FORMAT": "json",
                },
            },
            {
                "apiVersion": "v1",
                "kind": "Secret",
                "type": "Opaque",
                "metadata": {"name": "db-credentials", "namespace": "payments", "creationTimestamp": _created(80)},
                "data": {
                    "username": "cGF5bWVudHM=",
                    "password": "ZGVtby1kYi1wYXNzd29yZA==",
                },
            },
            {
                "apiVersion": "v1",
                "kind": "ServiceAccount",
                "metadata": {"name": "default", "namespace": "shop", "creationTimestamp": _created(120)},
            },
            {
                "apiVersion": "v1",
                "kind": "ServiceAccount",
                "metadata": {"name": "payment-api", "namespace": "payments", "creationTimestamp": _created(90)},
            },
            {
                "apiVersion": "v1",
                "kind": "PersistentVolumeClaim",
                "metadata": {"name": "payment-db-data", "namespace": "payments", "creationTimestamp": _created(90)},
                "spec": {
                    "accessModes": ["ReadWriteOnce"],
                    "storageClassName": "gp3",
                    "resources": {"requests": {"storage": "100Gi"}},
                },
                "status": {"phase": "Bound"},
            },
            {
                "apiVersion": "autoscaling/v2",
                "kind": "HorizontalPodAutoscaler",
                "metadata": {"name": "cart-api", "namespace": "shop", "creationTimestamp": _created(30)},
                "spec": {
                    "scaleTargetRef": {"apiVersion": "apps/v1", "kind": "Deployment", "name": "cart-api"},
                    "minReplicas": 3,
                    "maxReplicas": 12,
                    "metrics": [
                        {
                            "type": "Resource",
                            "resource": {
                                "name": "cpu",
                                "target": {"type": "Utilization", "averageUtilization": 70},
                            },
                        }
                    ],
                },
                "status": {"currentReplicas": 3, "desiredReplicas": 3},
            },
            {
                "apiVersion": "policy/v1",
                "kind": "PodDisruptionBudget",
                "metadata": {"name": "frontend", "namespace": "shop", "creationTimestamp": _created(30)},
                "spec": {"minAvailable": 2, "selector": {"matchLabels": {"app": "frontend"}}},
            },
            {
                "apiVersion": "rbac.authorization.k8s.io/v1",
                "kind": "ClusterRole",
                "metadata": {"name": "shop-debug", "creationTimestamp": _created(25)},
                "rules": [{"apiGroups": ["*"], "resources": ["*"], "verbs": ["get", "list", "watch"]}],
            },
            {
                "apiVersion": "rbac.authorization.k8s.io/v1",
                "kind": "ClusterRoleBinding",
                "metadata": {"name": "shop-debug-binding", "creationTimestamp": _created(25)},
                "roleRef": {"apiGroup": "rbac.authorization.k8s.io", "kind": "ClusterRole", "name": "shop-debug"},
                "subjects": [{"kind": "ServiceAccount", "name": "default", "namespace": "shop"}],
            },
            {
                "apiVersion": "rbac.authorization.k8s.io/v1",
                "kind": "ClusterRoleBinding",
                "metadata": {"name": "shop-default-cluster-admin", "creationTimestamp": _created(25)},
                "roleRef": {"apiGroup": "rbac.authorization.k8s.io", "kind": "ClusterRole", "name": "cluster-admin"},
                "subjects": [{"kind": "ServiceAccount", "name": "default", "namespace": "shop"}],
            },
            {
                "apiVersion": "rbac.authorization.k8s.io/v1",
                "kind": "Role",
                "metadata": {"name": "payments-deployer", "namespace": "payments", "creationTimestamp": _created(60)},
                "rules": [
                    {
                        "apiGroups": ["", "apps", "batch"],
                        "resources": ["*"],
                        "verbs": ["get", "list", "create", "update", "patch", "delete"],
                    }
                ],
            },
            {
                "apiVersion": "rbac.authorization.k8s.io/v1",
                "kind": "RoleBinding",
                "metadata": {"name": "payments-deployer", "namespace": "payments", "creationTimestamp": _created(60)},
                "roleRef": {"apiGroup": "rbac.authorization.k8s.io", "kind": "Role", "name": "payments-deployer"},
                "subjects": [{"kind": "ServiceAccount", "name": "payment-api", "namespace": "payments"}],
            },
        ]
    )

    resources.extend(_pods(workloads, ["control-plane-1", "worker-1", "worker-2"]))
    return resources


def demo_snapshot() -> dict[str, Any]:
    meta = {
        "name": "northstar-prod",
        "server": "demo://northstar-prod",
        "version": "v1.31.4",
        "provider": "KubeAssist demo",
    }
    snapshot = build_snapshot(meta, demo_manifests())
    snapshot["warnings"] = []
    snapshot["is_demo"] = True
    snapshot["events"] = [
        {
            "namespace": "shop",
            "object": "cart-api-6b7b9d7c4f-2xk9p",
            "kind": "Pod",
            "reason": "BackOff",
            "message": "Back-off restarting failed container api in pod cart-api-6b7b9d7c4f-2xk9p_shop",
            "count": 17,
            "last_seen": _created(0, 1),
        },
        {
            "namespace": "shop",
            "object": "cart-api-6b7b9d7c4f-2xk9p",
            "kind": "Pod",
            "reason": "Unhealthy",
            "message": "Readiness probe failed: connection refused on port 8080",
            "count": 9,
            "last_seen": _created(0, 1),
        },
        {
            "namespace": "observability",
            "object": "prometheus-0",
            "kind": "Pod",
            "reason": "FailedScheduling",
            "message": "0/3 nodes are available: 3 node(s) didn't have free ports for the requested pod ports.",
            "count": 6,
            "last_seen": _created(0, 2),
        },
        {
            "namespace": "payments",
            "object": "reconcile-29384711",
            "kind": "Job",
            "reason": "Failed",
            "message": "Job has reached the specified backoff limit",
            "count": 3,
            "last_seen": _created(1, 2),
        },
    ]
    return snapshot
