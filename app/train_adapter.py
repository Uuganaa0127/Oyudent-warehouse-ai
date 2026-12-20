"""One local assistant-only QLoRA pass. --probe never imports any GPU package."""
import importlib.util
import json
import math
import os
import random
import sys
import threading
from pathlib import Path

MODELS = {
    "4b": "unsloth/Qwen3-4B-Instruct-2507-unsloth-bnb-4bit",
    "8b": "unsloth/Qwen3-8B-unsloth-bnb-4bit",
}
DEPENDENCIES = "unsloth unsloth_zoo torch triton transformers peft accelerate bitsandbytes safetensors".split()
SEED = 3407


def missing_packages():
    return [name for name in DEPENDENCIES if importlib.util.find_spec(name) is None]


def emit(percent, message, error=False):
    payload = json.dumps({"message": message, "percent": percent, "error": error}, ensure_ascii=True)
    print("\nOYTRAIN:" + payload, flush=True)


def watch_parent():
    # The local server owns the write end. Do not leave a GPU job running if it closes.
    try:
        while os.read(sys.stdin.fileno(), 1):
            pass
    finally:
        os._exit(130)


class TrainingError(Exception):
    pass


def read_examples(path):
    rows = []
    with open(path, encoding="utf-8-sig") as file:
        for line_number, line in enumerate(file, 1):
            if not line.strip():
                continue
            try:
                messages = json.loads(line)["messages"]
                if [m["role"] for m in messages] != ["system", "user", "assistant"]:
                    raise ValueError()
                if any(not isinstance(m["content"], str) or not m["content"].strip()
                       or "<|" in m["content"] or "|>" in m["content"] for m in messages):
                    raise ValueError()
                item, reply = [json.loads(m["content"]) for m in messages[1:]]
                if not all(isinstance(field, str) and field.strip()
                           for field in (item["source"], reply["en"], reply["mn"], reply["mnName"])):
                    raise ValueError()
                rows.append([{"role": m["role"], "content": m["content"]} for m in messages])
            except (ValueError, TypeError, KeyError) as exc:
                raise TrainingError(f"Invalid training row {line_number}. Check the product facts, remove chat control tokens and refresh exports.") from exc
    if not rows:
        raise TrainingError("No training rows. Approve products first.")
    return rows


def encode_example(tokenizer, conversation, limit, size="4b"):
    """Use only the reviewed assistant answer and its stop token as the learning target."""
    if size == "8b":
        # The hybrid template can insert an empty thinking block in the generation prefix.
        # Mask it exactly as served, then teach only the approved JSON and end marker.
        prefix = tokenizer.apply_chat_template(conversation[:2], tokenize=False,
                                               add_generation_prompt=True, enable_thinking=False)
        if not tokenizer.eos_token:
            raise TrainingError("Qwen3 8B tokenizer is missing its stop token. Check the model cache.")
        target = conversation[2]["content"] + tokenizer.eos_token
    else:
        prefix = tokenizer.apply_chat_template(conversation[:2], tokenize=False, add_generation_prompt=True)
        full = tokenizer.apply_chat_template(conversation, tokenize=False, add_generation_prompt=False)
        if not full.startswith(prefix):
            raise TrainingError("The model chat template did not match Qwen3 Instruct. Check the tokenizer and base model.")
        target = full[len(prefix):]
    prompt = tokenizer.encode(prefix, add_special_tokens=False)
    answer = tokenizer.encode(target, add_special_tokens=False)
    if not answer:
        raise TrainingError("An empty response cannot be used for training.")
    if len(prompt) + len(answer) > limit:
        return None  # Never truncate a bilingual JSON answer or a warning.
    return prompt + answer, [-100] * len(prompt) + answer


def training_profile(size, free):
    """Select limits before attempting any model download. Free VRAM belongs to one card."""
    gib = free / 1024**3
    if size == "8b":
        if gib < 9:
            raise TrainingError(f"Qwen3 8B needs at least 9 GiB free on one GPU for this profile. "
                                f"{gib:.2f} GiB available. On an RTX 4070 12 GB, unload models in Studio "
                                "and close other GPU apps, then retry or choose 4B.")
        return dict(limit=1024 if gib >= 10 else 768, rank=4, targets=["q_proj", "v_proj"], lr=5e-5)
    if size != "4b":
        raise TrainingError("Select Qwen3 4B or 8B for training.")
    if gib < 4:
        raise TrainingError("Under 4 GiB of free GPU memory. Unload translation and other GPU models, then retry.")
    return dict(limit=1024 if gib < 7 else 1536, rank=8,
                targets=["q_proj", "k_proj", "v_proj", "o_proj"], lr=8e-5)


def train(size="4b"):
    if sys.stdin is None or sys.stdin.isatty():
        raise TrainingError("Use the Warehouse training button to launch this worker.")
    threading.Thread(target=watch_parent, daemon=True).start()
    missing = missing_packages()
    if missing:
        raise TrainingError("Repair your Unsloth environment. Missing " + ", ".join(missing))
    rows = read_examples("Unsloth-train.jsonl")
    for name in ("candidate", "adapter"):
        if Path(name).exists():
            raise TrainingError("An output directory already exists. Start a fresh job.")
    # Public model access only. No external trackers, telemetry or model push.
    os.environ.update(UNSLOTH_DISABLE_STATISTICS="1", UNSLOTH_AUTO_INSTALL="0", WANDB_MODE="disabled",
                      HF_HUB_DISABLE_TELEMETRY="1", HF_HUB_DISABLE_IMPLICIT_TOKEN="1",
                      HF_TOKEN_PATH=str(Path.cwd() / ".no_token"), TOKENIZERS_PARALLELISM="false")
    if os.name == "nt":
        os.environ.setdefault("UNSLOTH_COMPILE_DISABLE", "1")
    emit(2, f"Checking Unsloth and CUDA for {len(rows)} approved training examples.")
    from unsloth import FastLanguageModel  # Must precede Transformers and PEFT.
    import torch

    if not torch.cuda.is_available():
        raise TrainingError("CUDA is unavailable. Update the NVIDIA driver and use a CUDA-enabled Unsloth Python environment.")
    # Use a single GPU, never replicate the batch or combine VRAM across cards.
    free, device = max((torch.cuda.mem_get_info(i)[0], i) for i in range(torch.cuda.device_count()))
    torch.cuda.set_device(device)
    profile = training_profile(size, free)
    if not torch.cuda.is_bf16_supported():
        raise TrainingError("This trainer needs a BF16-capable NVIDIA GPU and a compatible CUDA driver.")
    limit, rank = profile["limit"], profile["rank"]
    random.Random(SEED).shuffle(rows)
    torch.manual_seed(SEED)
    emit(6, f"{torch.cuda.get_device_name(device)} · {free / 1024**3:.1f} GiB free. Loading Qwen3 {size.upper()} in 4-bit. First use downloads the public model.")
    model, tokenizer = FastLanguageModel.from_pretrained(
        model_name=MODELS[size], max_seq_length=limit, dtype=torch.bfloat16, load_in_4bit=True,
        trust_remote_code=False, token=False, use_exact_model_name=True, device_map={"": device},
        use_gradient_checkpointing=True,
    )
    emit(22, "Checking chat templates and masking all input tokens.")
    pairs = [pair for row in rows if (pair := encode_example(tokenizer, row, limit, size)) is not None]
    if not pairs:
        raise TrainingError(f"All examples exceed {limit} tokens. Shorten the source facts and reviewed descriptions.")
    skipped = len(rows) - len(pairs)
    emit(26, f"{len(pairs)} usable rows. {skipped} skipped above {limit} tokens. Setting up rank-{rank} QLoRA.")
    model = FastLanguageModel.get_peft_model(
        model, r=rank, lora_alpha=rank * 2, lora_dropout=0, bias="none",
        target_modules=profile["targets"],
        use_gradient_checkpointing=True, random_state=SEED,
    )
    FastLanguageModel.for_training(model, use_gradient_checkpointing=True)
    model.config.use_cache = False
    model.train()
    trainable = [(name, param) for name, param in model.named_parameters() if param.requires_grad]
    if not trainable or any("lora_" not in name.lower() for name, _ in trainable):
        raise TrainingError("Expected only LoRA adapter weights to be trainable. Repair Unsloth and PEFT before retrying.")
    params = [p for _, p in trainable]
    optimizer = torch.optim.AdamW(params, lr=profile["lr"], weight_decay=0.01, foreach=False)
    batch = 4
    steps = math.ceil(len(pairs) / batch)
    losses = []
    emit(30, f"One training pass, {steps} optimizer steps. The base model stays frozen.")
    for step, start in enumerate(range(0, len(pairs), batch), 1):
        group = pairs[start:start + batch]
        optimizer.zero_grad(set_to_none=True)
        group_loss = 0.0
        for ids, labels in group:
            inputs = torch.tensor([ids], dtype=torch.long, device=f"cuda:{device}")
            targets = torch.tensor([labels], dtype=torch.long, device=f"cuda:{device}")
            with torch.autocast("cuda", dtype=torch.bfloat16):
                loss = model(input_ids=inputs, labels=targets, use_cache=False).loss.float()
            if not torch.isfinite(loss).item():
                raise TrainingError("Unstable loss. Review your data and check CUDA and Unsloth compatibility.")
            group_loss += loss.detach().item() / len(group)
            (loss / len(group)).backward()
            del loss, inputs, targets
        torch.nn.utils.clip_grad_norm_(params, 1.0, error_if_nonfinite=True)
        optimizer.step()
        losses.append(group_loss)
        if step == 1 or step == steps or step % max(1, steps // 100) == 0:
            emit(30 + 64 * step / steps, f"Step {step}/{steps} · training loss {group_loss:.4f}")

    emit(96, "Saving a new adapter and tokenizer. Current translation model is unchanged.")
    Path("candidate").mkdir(exist_ok=False)
    model.save_pretrained("candidate", safe_serialization=True, save_embedding_layers=False)
    tokenizer.save_pretrained("candidate")
    metrics = dict(base=MODELS[size], size=size, trained=len(pairs), skipped=skipped, sequence_limit=limit,
                   rank=rank, target_modules=profile["targets"], learning_rate=profile["lr"],
                   steps=steps, training_loss=sum(losses) / steps, evaluated=False)
    with open("metrics.json", "x", encoding="utf-8") as file:
        json.dump(metrics, file, indent=2)
    emit(99, f"Trained on {len(pairs)} records, skipped {skipped}. Verifying output files.")


def friendly_error(exc):
    if isinstance(exc, TrainingError):
        return str(exc)
    description = (type(exc).__name__ + " " + str(exc)).lower()
    if "out of memory" in description or "outofmemory" in description:
        return "GPU memory ran out. Unload models in Studio and close other GPU apps before retrying, or choose 4B."
    if "no space" in description or "disk full" in description:
        return "Disk full. Free space for the model cache and new adapter."
    if any(s in description for s in ("huggingface", "connection", "timeout", "http", "download", "offline")):
        return "Could not download the public base model. Check internet and Hugging Face access, then retry."
    if "cuda" in description or "nvidia" in description or "triton" in description:
        return "CUDA or Triton is unavailable. Update the NVIDIA driver and repair the Unsloth training environment."
    return type(exc).__name__ + " during training. Repair Unsloth Studio and check model cache, disk access and Python package compatibility."


if __name__ == "__main__":
    if sys.argv[1:] == ["--probe"]:
        missing = missing_packages()
        print("Missing: " + ", ".join(missing) if missing else "Training packages detected.")
        sys.exit(1 if missing else 0)
    if sys.argv[1:] != ["--train"] and not (
            len(sys.argv) == 3 and sys.argv[1] == "--train" and sys.argv[2] in MODELS):
        sys.exit("Use the Warehouse training button or --probe.")
    try:
        train(sys.argv[2] if len(sys.argv) == 3 else "4b")
    except Exception as err:
        emit(0, friendly_error(err), error=True)
        sys.exit(1)
