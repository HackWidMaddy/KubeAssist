---
title: KubeAssist Qwen3-4B
emoji: 🐳
colorFrom: blue
colorTo: purple
sdk: gradio
sdk_version: "5.34.0"
app_file: app.py
pinned: false
short_description: Fine-tuned Qwen3-4B (KubeAssist QLoRA) chatbot on ZeroGPU
---

# KubeAssist Qwen3-4B — ZeroGPU Space

Chat UI for the fine-tuned **KubeAssist QLoRA adapter** (`best_adapter/`, r=8, alpha=16)
attached to the base model **`Qwen/Qwen3-4B`**.

The Space:

1. Loads `Qwen/Qwen3-4B` in bf16 at startup (ZeroGPU keeps the weights off the GPU until used).
2. Attaches and merges the local `best_adapter/` LoRA adapters.
3. Runs generation inside `@spaces.GPU` so it draws time only from the ZeroGPU quota.

Notes:
- The adapter was trained on the **exact** base model `Qwen/Qwen3-4B` — do not swap bases.
- Free ZeroGPU quota is roughly 5 minutes of GPU time per day per user; enable_thinking is
  off by default so answers stay short and quota lasts longer.
