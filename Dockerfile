# KubeAssist container: builds the React app, serves it from FastAPI.
# Works on Render, Railway, HF Spaces, Azure Container Apps, any Docker host.

# ---- stage 1: build the frontend ----
FROM node:22-alpine AS client
WORKDIR /src/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

# ---- stage 2: python backend + built frontend ----
FROM python:3.12-slim AS app
WORKDIR /app
COPY backend/requirements.txt ./requirements.txt
RUN pip install --no-cache-dir -r requirements.txt
COPY backend ./backend
COPY kubeassist_rag ./kubeassist_rag
COPY rag.py run.py ./
COPY --from=client /src/frontend/dist ./frontend/dist
COPY rag-index/openshift_index.sqlite3.gz /tmp/openshift_index.sqlite3.gz

ARG RAG_INDEX_SHA256=2756AE1C6E67C35C7074EFAE6093D76005FE8762763ED55AFB97867EE0CCD202
RUN python -c "import gzip, hashlib, os, shutil; from pathlib import Path; source=Path('/tmp/openshift_index.sqlite3.gz'); target=Path('/app/.cache/openshift_index.sqlite3'); target.parent.mkdir(parents=True, exist_ok=True); src=gzip.open(source, 'rb'); dst=target.open('wb'); shutil.copyfileobj(src, dst); src.close(); dst.close(); index=target.open('rb'); actual=hashlib.file_digest(index, 'sha256').hexdigest(); index.close(); expected=os.environ['RAG_INDEX_SHA256'].lower(); assert actual == expected, 'RAG index SHA-256 mismatch'; source.unlink()"

ENV KUBEASSIST_HOST=0.0.0.0
ENV INDEX_STATE=/app/.cache/openshift_index.sqlite3
EXPOSE 8000
CMD ["python", "run.py"]
