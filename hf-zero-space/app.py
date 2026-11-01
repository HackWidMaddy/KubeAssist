"""KubeAssist Qwen3-4B chatbot — HF ZeroGPU Space (Gradio SDK).

Loads the QLoRA adapter shipped with the Space onto the exact base model it was
trained on (Qwen/Qwen3-4B) and serves a streaming chat UI.

ZeroGPU constraint: the startup container has NO GPU — real CUDA only exists
inside a @spaces.GPU function. So the base model is loaded at startup (CPU-backed
through ZeroGPU's torch patching), and the adapter attach/merge happens on the
first generation call, where the GPU worker is live. The merged model is cached
in the worker process for later calls.
"""
import spaces  # noqa: F401  -- MUST stay the first import on ZeroGPU Spaces

import os
import threading
import time

import gradio as gr
import torch
from peft import PeftModel
from transformers import AutoModelForCausalLM, AutoTokenizer, TextIteratorStreamer

BASE_MODEL = os.environ.get("BASE_MODEL", "Qwen/Qwen3-4B")
ADAPTER_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "best_adapter")

DEFAULT_SYSTEM_PROMPT = "You are KubeAssist, a helpful Kubernetes and OpenShift assistant."
MAX_INPUT_TOKENS = 4096

print(f"[startup] loading base model {BASE_MODEL} (CPU-backed) ...", flush=True)
tokenizer = AutoTokenizer.from_pretrained(ADAPTER_DIR)

_base = AutoModelForCausalLM.from_pretrained(BASE_MODEL, dtype=torch.bfloat16)
_base.eval()
print("[startup] base model loaded", flush=True)

_merged_model = None


def _get_merged_model() -> torch.nn.Module:
    """Attach + merge the QLoRA adapter on the first generation call (inside the
    GPU worker, where CUDA is real), then cache the merged model."""
    global _merged_model
    if _merged_model is not None:
        return _merged_model
    _base.to("cuda")
    merged = PeftModel.from_pretrained(_base, ADAPTER_DIR).merge_and_unload()
    merged.eval()
    torch.cuda.empty_cache()
    _merged_model = merged
    print("[gpu] adapter merged; model resident on GPU", flush=True)
    return _merged_model


@spaces.GPU(duration=120)
def _stream_generate(messages, max_new_tokens, temperature, top_p, enable_thinking):
    t0 = time.time()
    prompt = tokenizer.apply_chat_template(
        messages,
        tokenize=False,
        add_generation_prompt=True,
        enable_thinking=bool(enable_thinking),
    )
    model = _get_merged_model()
    print(f"[gpu] model ready in {time.time() - t0:.1f}s", flush=True)

    inputs = tokenizer(
        [prompt],
        return_tensors="pt",
        truncation=True,
        max_length=MAX_INPUT_TOKENS,
    ).to(model.device)

    streamer = TextIteratorStreamer(tokenizer, skip_prompt=True, skip_special_tokens=True)
    do_stream = threading.Thread(
        target=model.generate,
        kwargs={
            **inputs,
            "streamer": streamer,
            "max_new_tokens": int(max_new_tokens),
            "temperature": float(temperature),
            "top_p": float(top_p),
            "do_sample": True,
        },
        daemon=True,
    )
    do_stream.start()

    partial = ""
    for piece in streamer:
        piece = piece.replace("<|im_end|>", "")
        if piece:
            partial += piece
            yield partial
    do_stream.join()


def respond(message, history, system_prompt, max_new_tokens, temperature, top_p, enable_thinking):
    messages = _build_messages(message, history, system_prompt)
    try:
        started = time.time()
        emitted = False
        for piece in _stream_generate(messages, max_new_tokens, temperature, top_p, enable_thinking):
            emitted = True
            yield piece
        if not emitted:
            yield "⚠️ The model returned no text. Try again (the first call can be slow)."
    except Exception as exc:
        yield (
            "⚠️ Generation failed: "
            f"{str(exc)[:400] or type(exc).__name__}"
            "  \nTip: the first call can be slow and the ZeroGPU quota is limited — retry in a moment."
        )


def _build_messages(message: str, history: list, system_prompt: str) -> list[dict]:
    msgs = []
    if system_prompt.strip():
        msgs.append({"role": "system", "content": system_prompt.strip()})
    for turn in history:
        if isinstance(turn, dict) and turn.get("role") in {"user", "assistant"}:
            if turn.get("role") == "assistant" and not (turn.get("content") or "").strip():
                continue
            msgs.append({"role": turn["role"], "content": turn.get("content") or ""})
    msgs.append({"role": "user", "content": message})
    return msgs


with gr.Blocks(title="KubeAssist Qwen3-4B") as demo:
    gr.Markdown("## 🐳 KubeAssist Qwen3-4B (fine-tuned QLoRA)")
    gr.ChatInterface(
        fn=respond,
        type="messages",
        examples=[
            ["How do I configure an ingress controller in OpenShift?"],
            ["My pod is CrashLoopBackOff — what should I check?"],
        ],
        additional_inputs=[
            gr.Textbox(value=DEFAULT_SYSTEM_PROMPT, label="System prompt", lines=2),
            gr.Slider(minimum=64, maximum=1024, step=64, value=512, label="Max new tokens"),
            gr.Slider(minimum=0.0, maximum=1.5, step=0.05, value=0.7, label="Temperature"),
            gr.Slider(minimum=0.0, maximum=1.0, step=0.05, value=0.9, label="Top-p"),
            gr.Checkbox(
                value=False,
                label="Enable Qwen3 thinking mode (slower, uses more GPU quota)",
            ),
        ],
        additional_inputs_accordion=gr.Accordion(open=False, label="Model settings"),
    )

if __name__ == "__main__":
    demo.launch()
