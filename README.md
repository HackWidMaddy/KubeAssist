<div align="center">

# ☸️ KubeAssist

### Your Kubernetes command center

**Explore clusters. Trace workloads. Catch risky YAML. Get answers grounded in OpenShift docs.**

[![Live demo](https://img.shields.io/badge/Live_demo-Open-7c5cff?style=for-the-badge)](https://kubeassist.onrender.com)
[![React](https://img.shields.io/badge/React-19-149eca?style=flat-square&logo=react&logoColor=white)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-7-3178c6?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![FastAPI](https://img.shields.io/badge/API-FastAPI-009688?style=flat-square&logo=fastapi&logoColor=white)](https://fastapi.tiangolo.com/)
[![Docker](https://img.shields.io/badge/Deploy-Docker-2496ed?style=flat-square&logo=docker&logoColor=white)](https://www.docker.com/)

<br />

| 🗺️ **See your cluster** | 🛡️ **Harden manifests** | 🤖 **Ask with context** |
|:---:|:---:|:---:|
| Follow resources and relationships in a live topology graph. | Scan YAML with 25 deterministic Kubernetes security rules. | Stream answers with bounded read-only diagnostics and OpenShift doc retrieval. |

</div>

> **Try it now:** [Open the live demo](https://kubeassist.onrender.com). The public Render deployment is demo-only: connecting real clusters is disabled. Self-host KubeAssist to connect to your own cluster.

<details>
<summary>✨ What can I do with KubeAssist?</summary>

- **Map infrastructure:** explore Kubernetes and OpenShift resources and their relationships.
- **Inspect YAML:** edit manifests and see deterministic security findings with remediation guidance.
- **Chat with context:** ask general, cluster, or manifest questions; diagnostics are read-only and bounded.
- **Ground OpenShift answers:** retrieve passages from the OpenShift 4.18 documentation index and cite their source URLs.
- **Choose an AI provider:** use the Groq key pool or the configured Hugging Face Space.

</details>

<details>
<summary>🧭 Jump to a section</summary>

- [Architecture](#architecture-overview)
- [Security model](#1-in-memory-cluster-session--security-model)
- [Infrastructure topology](#2-live-infrastructure-topology-resolver)
- [Manifest scanner](#3-deterministic-hardening-scanner)
- [AI diagnostics](#4-dual-engine-ai--bounded-diagnostic-loop)
- [Documentation RAG](#5-openshift-418-asciidoc-rag-pipeline)
- [Demo cluster](#6-realistic-built-in-sandbox-cluster-northstar-prod)
- [API reference](#api-specification)
- [Configuration](#configuration-reference)
- [Run locally](#local-setup--quickstart)
- [Docker & Render](#docker-deployment)
- [RAG indexing CLI](#documentation-rag-ingestion-cli)

</details>

---

## Architecture Overview

```mermaid
flowchart TD
    subgraph Client["Frontend (React 19 + TypeScript + Tailwind 4)"]
        UI_Connect["/connect (Kubeconfig / Token / Demo)"]
        UI_Infra["/infrastructure (React-Flow Topology + Live State)"]
        UI_Yaml["/yaml (Monaco Editor + Per-Manifest Scan/AI)"]
        UI_Sec["/security (Risk Score + Finding Explorer)"]
        UI_Chat["/assistant (Streamed Chat + Tool Badges)"]
    end

    subgraph Gateway["API Gateway (FastAPI on Port 8000)"]
        Router["HTTP & NDJSON Stream Router"]
        WinPatch["Windows Proactor IOCP Accept Patch"]
        SessionMgr["In-Memory Ephemeral Session Store (X-Session-ID)"]
        Sanitizer["Secret Redactor (Data/Env Masking)"]
    end

    subgraph ClusterEngine["Cluster Ingestion & Topology Engine"]
        K8sClient["Python Kubernetes Dynamic Client"]
        DemoCluster["Deterministic Mock Cluster (northstar-prod)"]
        GraphBuilder["Topology Resolver (Dagre / Selector Matching)"]
        DiagTools["Bounded Diagnostics Executor (Max 3 Calls)"]
    end

    subgraph SecurityEngine["Deterministic Hardening Engine"]
        RuleRegistry["25 KSV Hardening Rules"]
        MathEngine["Exponential Risk Scoring & Letter Grade (A-F)"]
    end

    subgraph AIEngine["Dual-Engine AI & RAG Subsystem"]
        subgraph GroqPool["Groq Multi-Key Pool"]
            KeyRotator["14x Key Rotator with Auto-Cooldown"]
            PromptCompactor["Context Compaction (413 Prevention)"]
        end
        subgraph HFSpace["Hugging Face ZeroGPU"]
            FineTuned["Qwen3-4B QLoRA Fine-Tuned Model"]
            SpaceWaker["Automated Space Wake/Restart Protocol"]
        end
        subgraph LocalRAG["App RAG (SQLite full-text search)"]
            SQLiteIndex["Packaged SQLite FTS index"]
        end
    end
    subgraph CLI["Separate RAG ingestion CLI"]
        AsciiDocParser["AsciiDoc Semantic Chunker"]
        QdrantDB["Local Qdrant vectors"]
        Ollama["Local Ollama embeddings"]
    end

    Client -->|HTTP / SSE / NDJSON| Gateway
    Gateway --> SessionMgr
    SessionMgr --> Sanitizer
    SessionMgr --> K8sClient
    SessionMgr --> DemoCluster

    K8sClient --> GraphBuilder
    DemoCluster --> GraphBuilder
    GraphBuilder --> UI_Infra

    Sanitizer --> RuleRegistry
    RuleRegistry --> MathEngine
    MathEngine --> UI_Sec

    Gateway --> Router
    Router --> DiagTools
    DiagTools -->|Read-Only Inspection| K8sClient
    DiagTools -->|Read-Only Inspection| DemoCluster

    Router --> AIEngine
    AIEngine --> GroqPool
    AIEngine --> HFSpace
    Router --> SQLiteIndex
    SQLiteIndex --> GroqPool
    CLI --> AsciiDocParser
    AsciiDocParser --> QdrantDB
    AsciiDocParser --> Ollama
    GroqPool -->|NDJSON Token Stream| UI_Chat
    HFSpace -->|NDJSON Token Stream| UI_Chat
```

---

## 🧩 Core Subsystems & Mechanics

### 1. 🔐 In-Memory Cluster Session & Security Model

KubeAssist implements strict operational boundaries to guarantee cluster safety and credential isolation:

- **Zero-Persistence Credentials**: Cluster credentials (raw kubeconfig YAML, server URLs, client certificates, and bearer tokens) exist exclusively in backend process RAM, indexed by client-generated `X-Session-ID` tokens stored in browser `localStorage`. No credentials touch persistent storage or disk.
- **Automatic CA Lifecycle**: Base64-encoded Certificate Authorities written to tempfiles for API client validation are isolated and unlinked automatically upon session teardown or server termination via `cleanup_session()`.
- **Pre-Transport Secret Redaction**: Secrets are sanitized server-side before manifests cross into the browser, topology graphs, or LLM context:
  - All values in `Secret.data` and `Secret.stringData` are overwritten with `••••••••`.
  - Noisy metadata (`managedFields`, `uid`, `resourceVersion`, `generation`, `selfLink`, and `kubectl.kubernetes.io/last-applied-configuration`) is stripped.
  - Workload environment variables matching regex `(PASSWORD|PASSWD|SECRET|TOKEN|API[_-]?KEY|PRIVATE[_-]?KEY|CREDENTIAL)` are flagged, and literal values are omitted from security findings.
- **Demo-Only Boundary**: Setting `KUBEASSIST_DEMO_ONLY=true` hard-blocks all external kubeconfig and token connections at the API layer, restricting public deployments to the sandbox demo cluster.

---

### 2. 🗺️ Live Infrastructure Topology Resolver

The infrastructure graph (`/infrastructure`) uses `@xyflow/react` and `dagre` to compute real-time directed hierarchical layouts:

- **Entity Collection**: Concurrently collects across 23 Kubernetes API resource specifications:
  `Namespace`, `Node`, `Deployment`, `StatefulSet`, `DaemonSet`, `CronJob`, `Job`, `ReplicaSet`, `Pod`, `Service`, `Ingress`, `NetworkPolicy`, `ConfigMap`, `Secret`, `ServiceAccount`, `PersistentVolumeClaim`, `PersistentVolume`, `HorizontalPodAutoscaler`, `PodDisruptionBudget`, `Role`, `RoleBinding`, `ClusterRole`, `ClusterRoleBinding`.
- **Selector-Based Edge Resolution**:
  - `Namespace -> Workload`: Evaluates parent-child namespace containment edges.
  - `Service -> Workload`: Matches `Service.spec.selector` key-value pairs against target `PodTemplate.metadata.labels` to construct `exposes` edges.
  - `Ingress -> Service`: Resolves Ingress HTTP rule paths (`spec.rules[].http.paths[].backend.service.name` and `defaultBackend`) to matching Services in the same namespace, drawing `routes` edges.
- **Resource Health Evaluation**: Nodes evaluate conditions (`Ready`, `MemoryPressure`, `DiskPressure`, `PIDPressure`). Workloads check desired vs ready replica state. Ingresses report warnings if TLS configuration is missing.

---

### 3. 🛡️ Deterministic Hardening Scanner

The security engine (`backend/scanner.py`) audits manifests with no external dependencies or runtime network calls. It inspects resource ASTs and applies 25 CIS-aligned hardening rules.

<details>
<summary>📊 Risk scoring model and grade bands</summary>

#### Mathematical Risk Scoring & Letter Grade Formula

The overall cluster risk score is evaluated on a non-linear asymptotic curve $[0, 100]$:

$$\text{Weighted Score} = \sum_{f \in \text{Findings}} W(f.\text{severity})$$

Where weights are defined as:
- **Critical**: `14.0`
- **High**: `8.0`
- **Medium**: `4.0`
- **Low**: `1.5`
- **Info**: `0.3`

The final risk score is computed exponentially to penalize clusters with critical vulnerabilities while preventing score saturation:

$$\text{Risk Score} = \operatorname{round}\left(100 \times \left(1 - e^{-\frac{\text{Weighted Score}}{80}}\right)\right)$$

| Risk Score Range | Letter Grade | Posture Assessment |
| :---: | :---: | :--- |
| `0 – 9` | **A** | Hardened configuration; minimal attack surface |
| `10 – 21` | **B** | Low risk; minor resource or probe omissions |
| `22 – 39` | **C** | Moderate exposure; missing network isolation or unpinned tags |
| `40 – 59` | **D** | Elevated risk; privilege escalation or root execution allowed |
| `60 – 79` | **E** | Severe risk; host paths mounted or wildcard RBAC active |
| `80 – 100` | **F** | Critical vulnerability posture; full cluster compromise possible |

</details>

<details>
<summary>📋 Browse all 25 KSV hardening rules</summary>

#### 25 Hardening Rule Catalog (KSV Series)

| Rule ID | Severity | Category | Rule Title | Trigger Condition |
| :--- | :--- | :--- | :--- | :--- |
| `KSV-001` | **Critical** | Pod Security | Privileged container | `securityContext.privileged == true` |
| `KSV-002` | **High** | Pod Security | Pod shares host namespace | `hostNetwork == true`, `hostPID == true`, or `hostIPC == true` |
| `KSV-003` | **High** | Pod Security | Privilege escalation not blocked | `securityContext.allowPrivilegeEscalation != false` |
| `KSV-004` | **Critical / High** | Pod Security | Host path mounted into pod | `volumes[].hostPath` mounted (`Critical` if `/`, `/var/run/docker.sock`, `/etc`, etc.) |
| `KSV-005` | **High / Medium** | Pod Security | Root container execution | `runAsUser == 0` (`High`) or `runAsNonRoot != true` (`Medium`) |
| `KSV-006` | **High / Medium** | Pod Security | Dangerous Linux capability | Adds `SYS_ADMIN`, `ALL` (`High`) or `NET_ADMIN`, `SYS_PTRACE`, `DAC_OVERRIDE` (`Medium`) |
| `KSV-007` | **Low** | Pod Security | Seccomp profile unconfined | `seccompProfile.type` not in `['RuntimeDefault', 'Localhost']` |
| `KSV-008` | **Low** | Pod Security | Root filesystem is writable | `securityContext.readOnlyRootFilesystem != true` |
| `KSV-009` | **High** | Pod Security | Host `/proc` is unmasked | `securityContext.procMount == 'Unmasked'` |
| `KSV-010` | **Low** | Availability | Missing health probes | Container missing `readinessProbe` or `livenessProbe` |
| `KSV-011` | **Medium** | Supply Chain | Mutable image tag | Image tag is `:latest`, `:stable`, `:dev`, or unpinned to a digest |
| `KSV-012` | **Medium** | Resource Hygiene | No resource limits | `resources.limits` is empty or undefined |
| `KSV-013` | **Low** | Resource Hygiene | No resource requests | `resources.requests` is empty or undefined |
| `KSV-014` | **High** | Secrets | Plaintext secret in environment | Environment variable name matches credential regex with static value |
| `KSV-015` | **Medium** | Network Exposure | Container binds a host port | `ports[].hostPort` specified on non-privileged container |
| `KSV-016` | **Low** | RBAC | Default service account token mounted | Uses `default` ServiceAccount with `automountServiceAccountToken != false` |
| `KSV-017` | **Low** | Resource Hygiene | Workload in default namespace | Resource deployed inside `default` namespace |
| `KSV-018` | **Medium** | Availability | Bare unmanaged Pod | Pod manifest without `metadata.ownerReferences` |
| `KSV-019` | **Medium** | Network Exposure | NodePort service exposed | `Service.spec.type == 'NodePort'` |
| `KSV-020` | **Medium** | Network Exposure | Unrestricted LoadBalancer | `LoadBalancer` service without `loadBalancerSourceRanges` |
| `KSV-021` | **Medium** | Network Exposure | Ingress missing TLS | Ingress without `spec.tls` certificate configuration |
| `KSV-022` | **Critical / High** | RBAC | Wildcard RBAC permissions | Role/ClusterRole with `*` verbs and `*` resources (`Critical` if `*` apiGroups) |
| `KSV-023` | **High** | RBAC | Broad secret access | RBAC role grants `*` verbs over `secrets` |
| `KSV-024` | **Critical** | RBAC | cluster-admin bound to workload | Non-system ServiceAccount bound to `cluster-admin` ClusterRole |
| `KSV-025` | **Medium** | Network Exposure | Namespace missing NetworkPolicy | Namespace contains workloads but lacks any `NetworkPolicy` |

</details>

---

### 4. 🤖 Dual-Engine AI & Bounded Diagnostic Loop

```mermaid
sequenceDiagram
    autonumber
    actor User
    participant UI as React Frontend
    participant API as FastAPI Backend
    participant LLM as Groq / Qwen3-4B
    participant K8s as Cluster API / Demo

    User->>UI: Submit question ("Why is checkout-backend crashing?")
    UI->>API: POST /api/ai/chat (session_id, mode="cluster", messages)
    API->>API: Inject cluster metadata & allowed tool schemas
    API->>LLM: Stream prompt with inspect_cluster tool
    LLM-->>API: Tool call: inspect_cluster(resource="pods", namespace="payments")
    API->>UI: NDJSON event: {"type": "tool_start", "name": "inspect_cluster", "args": {...}}
    API->>K8s: Execute bounded read-only inspection (Call 1/3)
    K8s-->>API: Filtered pod state: CrashLoopBackOff (exit 137 OOMKilled)
    API->>UI: NDJSON event: {"type": "tool_done", "summary": "Found 1 pod in CrashLoopBackOff"}
    API->>LLM: Return tool output to model
    LLM-->>API: Tool call: inspect_cluster(resource="pod_logs", namespace="payments", name="checkout-xxx")
    API->>UI: NDJSON event: {"type": "tool_start", "name": "pod_logs"}
    API->>K8s: Fetch last 100 log lines (Call 2/3)
    K8s-->>API: Log excerpt: "Fatal error: JavaScript heap out of memory"
    API->>UI: NDJSON event: {"type": "tool_done"}
    API->>LLM: Return log excerpt to model
    LLM-->>API: Stream diagnostic explanation & remediation YAML
    API-->>UI: Stream Markdown tokens (text chunks)
    UI-->>User: Render live markdown response with expandable tool badges
```

#### Bounded Inspection Execution
To prevent runaway queries, prompt poisoning, or denial-of-service against the API server, diagnostic execution is restricted by:
- **Maximum 3 Invocations Per Reply**: The assistant can execute at most 3 diagnostic checks per user message.
- **Strict Allowlist**: Tool calls are restricted to: `pods`, `pod_logs`, `events`, `nodes`, `deployments`, `services`, `pvc`, and `routes`.
- **Zero Shell / Write Operations**: The model cannot run `kubectl exec`, delete resources, create objects, or run arbitrary commands.
- **Small Projections**: Queries return bounded JSON projections (stripping large managed fields and binary data).

#### High-Availability Groq Multi-Key Rotation
Groq integration features production-grade resilience:
- **Key Pool**: Accepts `GROQ_API_KEYS` containing comma-separated keys (supports 14+ pooled keys).
- **Thread-Safe Cursor Rotation**: Requests rotate across healthy keys using a thread-locked round-robin cursor.
- **Adaptive Error Cooldowns**:
  - `HTTP 401 / 403`: Placed on a 600-second dead-key cooldown.
  - `HTTP 429 (Rate Limit)`: Respects the `Retry-After` header or falls back to a 60-second cooldown.
  - `HTTP 5xx / Network Errors`: Placed on a 30-second cooldown.
  - Fails over dynamically without breaking client streams.
- **Context Window Compactor (`compact_messages`)**: Detects payloads approaching model limits, dynamically truncating system, tool, and history turns from the middle while preserving head, tail, and newest user queries to eliminate `HTTP 413` errors.

#### Custom Hugging Face ZeroGPU Model (`memadmanmaddy/kubeassist-qwen3-4b`)
- Fine-tuned QLoRA checkpoint on Qwen3-4B specifically trained for Kubernetes diagnostics and OpenShift YAML remediation.
- Automatic REST-based wake-up calls (`POST https://huggingface.co/api/spaces/{id}/restart`) when spaces enter `PAUSED` or `SLEEPING` state.

---

### 5. 📚 OpenShift 4.18 AsciiDoc RAG Pipeline

KubeAssist has two related documentation-index paths. **App chat uses the packaged SQLite full-text index**; the separate ingestion CLI builds a local Qdrant vector index.

| Path | Retrieval and storage | Embeddings |
| :--- | :--- | :--- |
| App chat | SQLite FTS index at `INDEX_STATE`; retrieved excerpts are added to the Groq prompt. | No embedding service required |
| `python rag.py ingest` CLI | Local Qdrant collection in `.cache/qdrant`; progress is checkpointed in `.cache/openshift_index.sqlite3`. | Local Ollama model |

Both use the official OpenShift documentation (`enterprise-4.18`) and source links. For the app's supported flow, the assistant is instructed to cite retrieved documentation and say when the excerpts do not answer the question.

> **Hosted demo:** the SQLite index is packaged into the Docker image, so app chat can retrieve docs without a persistent Render disk. The CLI's Qdrant data is separate and is not queried by the deployed app.

---

### 6. 🧪 Realistic Built-In Sandbox Cluster (`northstar-prod`)

KubeAssist ships with `backend/demo.py`, providing a complete mock Kubernetes infrastructure without requiring cluster credentials:

- **Topology**: 3 nodes (`control-plane-01`, `worker-compute-01`, `worker-compute-02`) spread across `us-east-1a` and `us-east-1b`.
- **Namespaces**: `production`, `payments`, `monitoring`, `kube-system`, `default`.
- **Workloads**: Multi-tier deployments (`checkout-backend`, `api-gateway`, `frontend-edge`, `payment-processor`), DaemonSets (`logging-agent`), StatefulSets (`redis-cluster`), and Jobs (`db-migration`).
- **Pre-Configured Vulnerabilities**: Generates 77 hardening findings (Score: 98/100, Grade: F), including privileged containers, hostPath volume mounts on sensitive directories, wildcard `*` RBAC roles, `cluster-admin` bindings, missing probes, and unencrypted ingress traffic.

---

## 🔌 API Specification

All cluster inspection and scan routes require an `X-Session-ID` header.

<details>
<summary>📡 Expand endpoint reference</summary>

| Method | Endpoint | Description | Payload / Query Parameters |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/health` | Service health, Groq key pool status, HF Space runtime stage, and RAG index status | _None_ |
| `POST` | `/api/cluster/connect` | Establish session with demo cluster, kubeconfig YAML, or API token | `{ "mode": "demo" \| "kubeconfig" \| "token", "kubeconfig": "...", "server": "...", "token": "..." }` |
| `GET` | `/api/cluster/status` | Retrieve current cluster metadata, connected node count, and warnings | _None_ |
| `POST` | `/api/cluster/disconnect` | Destroy cluster session, clear memory structures, and remove temp CA files | _None_ |
| `GET` | `/api/explore` | Fetch complete cluster snapshot: nodes, workloads, pods, events, topology graph | `?refresh=true` (forces cache invalidation) |
| `GET` | `/api/yamls` | Get manifest inventory with kind counts and filter criteria | _None_ |
| `GET` | `/api/manifest` | Retrieve a single sanitized manifest as clean YAML | `?id=Deployment:production:checkout-backend` |
| `POST` | `/api/scan` | Execute deterministic hardening audit across the cluster or a single resource | `{ "resource_id": "Optional resource ID" }` |
| `POST` | `/api/ai/chat` | NDJSON token stream with autonomous tool execution | `{ "mode": "general" \| "cluster" \| "yaml", "messages": [...], "resource_id": "..." }` |
| `POST` | `/api/ai/infrastructure-brief`| Stream high-level operational briefing grounded in current infrastructure snapshot | `{ "include_security": true }` |
| `POST` | `/api/ai/security-brief` | Stream security remediation brief based on latest scan findings | _None_ |

</details>

---

## ⚙️ Configuration Reference

All environment variables can be placed in a `.env` file at the repository root:

<details>
<summary>⚙️ Expand environment variable reference</summary>

| Variable | Default | Purpose |
| :--- | :--- | :--- |
| `KUBEASSIST_HOST` | `127.0.0.1` | Backend HTTP binding address |
| `KUBEASSIST_PORT` | `8000` | Backend HTTP binding port |
| `KUBEASSIST_SNAPSHOT_TTL` | `45` | Cache lifetime (seconds) for collected cluster snapshots |
| `KUBEASSIST_MAX_RESOURCES` | `1200` | Maximum number of resources collected per snapshot |
| `KUBEASSIST_MAX_NAMESPACES_PER_SNAPSHOT` | `50` | Maximum namespaces traversed in full snapshot collections |
| `KUBEASSIST_CLUSTER_PROXY` | _None_ | Optional proxy URL for outgoing Kubernetes API requests |
| `KUBEASSIST_DEMO_ONLY` | `false` | When `true`, disables live kubeconfig/token authentication on public hosts |
| `GROQ_API_KEYS` | _None_ | Comma/space-separated list of Groq API keys for multi-key pool rotation |
| `GROQ_API_KEY` | _None_ | Single Groq API key fallback |
| `GROQ_MODEL` | `openai/gpt-oss-120b` | Primary Groq model used for chat and reasoning |
| `GROQ_BASE_URL` | `https://api.groq.com/openai/v1` | OpenAI-compatible endpoint URL (supports local vLLM / llama.cpp / Azure endpoints) |
| `GROQ_KEY_COOLDOWN` | `30` | Cooldown period (seconds) for transient key failures |
| `GROQ_KEY_RATE_COOLDOWN` | `60` | Cooldown period (seconds) for HTTP 429 rate limits |
| `GROQ_KEY_INVALID_COOLDOWN` | `600` | Cooldown period (seconds) for HTTP 401/403 authorization failures |
| `HF_SPACE_ID` | `memadmanmaddy/kubeassist-qwen3-4b` | Hugging Face ZeroGPU Space repository ID |
| `HF_TOKEN` | _None_ | Hugging Face token (required to wake/restart paused spaces) |
| `HF_TIMEOUT` | `420` | Timeout (seconds) for Hugging Face inference requests |
| `INDEX_STATE` | `.cache/openshift_index.sqlite3` | SQLite path tracking documentation chunking state |
| `QDRANT_COLLECTION` | `openshift_4_18_docs_v3` | Qdrant collection name for documentation vectors |

</details>

---

## 🚀 Local Setup & Quickstart

### Prerequisites
- **Python**: 3.10+
- **Node.js**: 20+ (with `npm`)
- **Git**

### 1. Clone & Environment Setup
```powershell
git clone https://github.com/memadmanmaddy/KubeAssist.git
cd KubeAssist

# Copy example environment
cp .env.example .env
```

Edit `.env` to configure your `GROQ_API_KEYS` or `HF_TOKEN`.

### 2. Backend Installation & Startup
```powershell
# Create and activate virtual environment
python -m venv .venv
.\.venv\Scripts\Activate.ps1

# Install backend dependencies
pip install -r backend/requirements.txt

# Start FastAPI server (runs on http://127.0.0.1:8000)
python run.py
```

> **Windows Proactor IOCP Accept Patch**:
> On Windows, rapid connection aborts or browser preconnect cycles can trigger `WinError 64: The specified network name is no longer available` inside asyncio's IOCP loop, terminating socket acceptance. KubeAssist installs `backend/windows_accept_patch.py`, wrapping `_ProactorBasePipeTransport` to re-arm socket accept routines automatically while suppressing cosmetic log noise.

### 3. Frontend Development
In a separate terminal:
```powershell
cd frontend
npm install
npm run dev
```
Open **http://localhost:5173** in your browser. All `/api` requests are proxied directly to the backend on `:8000`.

### 4. Production Single-Origin Build
To bundle the frontend so FastAPI serves both the API and the SPA from port `8000`:
```powershell
cd frontend
npm run build
```
Once `frontend/dist` is populated, visit **http://127.0.0.1:8000**.

---

## 🐳 Docker Deployment

Build and run a self-contained production container hosting both frontend and backend:

```powershell
# Build image
docker build -t kubeassist:latest .

# Run container
docker run -d `
  --name kubeassist `
  -p 8000:8000 `
  --env-file .env `
  kubeassist:latest
```

The container automatically serves the compiled SPA alongside the FastAPI endpoints.

### Render (free demo)

The root `render.yaml` defines a free Docker web service and enables
`KUBEASSIST_DEMO_ONLY`, so the public deployment cannot accept real cluster
credentials. The live service is [kubeassist.onrender.com](https://kubeassist.onrender.com).
To create your own instance, connect this repository as a Blueprint in the
[Render Dashboard](https://dashboard.render.com/blueprints) and deploy it, or
use the Render CLI.

The free service has an ephemeral filesystem, so it cannot retain files written
at runtime across deploys. A compressed SQLite documentation index is stored
in `rag-index/openshift_index.sqlite3.gz` (about 35 MiB); the Docker build
unpacks it to `/app/.cache/openshift_index.sqlite3` and verifies its SHA-256.
This read-only snapshot keeps the app's current SQLite full-text RAG available
without a persistent disk. The app's chat does not currently query the Qdrant
vectors; those are used by the separate `rag.py` CLI with local Ollama.
Deploying Qdrant-backed vector retrieval in the app requires a hosted Qdrant
service and an accessible embedding provider.

---

## 📚 Documentation RAG Ingestion CLI

To index or update the local OpenShift 4.18 documentation vector database:

```powershell
# Ingest local documentation into Qdrant (.cache/qdrant)
python rag.py ingest

# Query the index directly from the CLI
python rag.py ask "How do I configure an ingress controller with custom TLS certificates?"
```

---

## ✅ Verification & Quality Assurance

```powershell
# Backend syntax and import verification
python -c "import backend.main, backend.kube, backend.scanner, backend.ai, backend.rag; print('Backend modules OK')"

# Frontend static type checking and build verification
cd frontend
npm run build   # Runs 'tsc -b && vite build'
```
