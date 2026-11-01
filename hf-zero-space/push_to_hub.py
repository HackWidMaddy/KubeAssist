"""One-command deployer: push this Space (plus the QLoRA adapter from the zip) to Hugging Face.

Usage (from D:\\KubeAssist):
    .venv\\Scripts\\activate
    pip install huggingface_hub
    setx HF_TOKEN hf_xxx          # one-time, from https://huggingface.co/settings/tokens (token_type=Write)
    python push_to_hub.py [space_name]
"""
from __future__ import annotations

import os
import sys
import zipfile
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
SPACE_DIR = Path(__file__).resolve().parent
CHECKPOINT_ZIP = REPO_ROOT / "KubeAssist_Qwen3_4B_best_QLoRA_checkpoint.zip"
DEFAULT_SPACE = "kubeassist-qwen3-4b"


def load_hf_token() -> str | None:
    """Token from env, or from the repo-root .env (HF_TOKEN / HUGGINGFACEH4_API_TOKEN)."""
    env = os.environ.get("HF_TOKEN") or os.environ.get("HUGGINGFACEH4_API_TOKEN")
    if env:
        return env
    dotenv = REPO_ROOT / ".env"
    if dotenv.is_file():
        for line in dotenv.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, value = line.split("=", 1)
            if key.strip() in {"HF_TOKEN", "HUGGINGFACEH4_API_TOKEN"}:
                return value.strip().strip("\"'")
    return None


def extract_adapter() -> Path:
    target = SPACE_DIR / "best_adapter"
    if (target / "adapter_model.safetensors").is_file():
        print(f"[ok] {target} already extracted")
        return target
    print(f"[..] extracting best_adapter/ from {CHECKPOINT_ZIP.name} ...")
    with zipfile.ZipFile(CHECKPOINT_ZIP) as archive:
        archive.extractall(SPACE_DIR, members=[
            n for n in archive.namelist() if n.startswith("best_adapter/") and n != "best_adapter/"
        ])
    print(f"[ok] extracted to {target}")
    return target


def main() -> None:
    space_name = sys.argv[1] if len(sys.argv) > 1 else DEFAULT_SPACE
    token = load_hf_token()
    if not token:
        sys.exit(
            "No Hugging Face token found. Create one at https://huggingface.co/settings/tokens\n"
            "(type: Write), then `setx HF_TOKEN hf_xxx` or add HF_TOKEN=hf_xxx to D:\\KubeAssist\\.env"
        )

    extract_adapter()

    from huggingface_hub import HfApi
    from huggingface_hub.hf_api import SpaceHardware

    api = HfApi(token=token)
    username = api.whoami()["name"]
    repo_id = f"{username}/{space_name}"
    created = False
    space_sdk_was_static = False
    try:
        print(f"[..] creating space {repo_id} (sdk=gradio) ...")
        api.create_repo(repo_id, repo_type="space", space_sdk="gradio", exist_ok=True)
        created = True
    except Exception as exc:
        if "402" in str(exc) or "Payment Required" in str(exc):
            # Free accounts can only create STATIC spaces outright. Free ZeroGPU
            # hosting is created by upgrading the (static) space's hardware below.
            print(f"[..] cpu-basic requires PRO ({exc.__class__.__name__}); creating a free static space instead ...")
            api.create_repo(repo_id, repo_type="space", space_sdk="static", exist_ok=True)
            created = True
            space_sdk_was_static = True
        else:
            raise
    if not created:
        return
    print(f"[..] uploading {SPACE_DIR} -> {repo_id} ...")
    api.upload_folder(
        folder_path=str(SPACE_DIR),
        repo_id=repo_id,
        repo_type="space",
        commit_message="KubeAssist Qwen3-4B QLoRA ZeroGPU space",
    )
    print(f"[done] files are on https://huggingface.co/spaces/{repo_id}")

    if space_sdk_was_static:
        # Move the Space onto the shared free GPU (ZeroGPU) — required to run app.py.
        try:
            print("[..] requesting ZeroGPU hardware (free, shared) ...")
            api.request_space_hardware(repo_id, hardware=SpaceHardware.ZERO_A10G)
            print("[ok] ZeroGPU hardware requested — open the Space and let it build.")
        except Exception as exc:
            print(
                "[!] Could not switch to ZeroGPU from the API "
                f"({exc.__class__.__name__}).\n"
                f"    Do it by hand instead — it is 2 clicks in the browser:\n"
                f"      1. open https://huggingface.co/spaces/{repo_id}/settings\n"
                f"      2. in 'Space hardware' pick ZeroGPU (Nvidia) and confirm.\n"
                "    (= also what the site itself says: free accounts can host up to\n"
                "     two ZeroGPU Spaces, subject to account eligibility — a verified\n"
                "     email is usually the missing eligibility part.)\n"
                "\n"
                "    Or: create the Space manually at https://huggingface.co/new-space\n"
                "    (SDK: Gradio, hardware: ZeroGPU) and re-run this script; it will\n"
                "    just upload the files into the existing Space."
            )


if __name__ == "__main__":
    main()
