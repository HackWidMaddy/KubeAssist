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

ENV KUBEASSIST_HOST=0.0.0.0
EXPOSE 8000
CMD ["python", "run.py"]
