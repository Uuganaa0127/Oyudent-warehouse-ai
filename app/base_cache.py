"""Cache only public Qwen3 base weights and tokenizer files. No model imports."""
import errno
import json
import os
import re
import sys
import threading
from pathlib import Path

# Keep these IDs in sync with training.mjs. Never accept a repository from a transfer.
MODELS = {
    '4b': 'unsloth/Qwen3-4B-Instruct-2507-unsloth-bnb-4bit',
    '8b': 'unsloth/Qwen3-8B-unsloth-bnb-4bit',
}
DIGITS = '[0-9]' * 5
FILES = [
    'config.json', 'generation_config.json', 'tokenizer.json', 'tokenizer_config.json',
    'special_tokens_map.json', 'added_tokens.json', 'chat_template.jinja', 'vocab.json',
    'merges.txt', 'model.safetensors', 'model.safetensors.index.json',
    f'model-{DIGITS}-of-{DIGITS}.safetensors',
]


def complete(folder, safe_open):
    root = Path(folder)
    try:
        config = json.loads((root / 'config.json').read_text(encoding='utf-8'))
        if config.get('model_type') != 'qwen3':
            return False
        for name in ('tokenizer_config.json', 'tokenizer.json'):
            if not (root / name).stat().st_size:
                return False
        weights = {'model.safetensors'}
        if not (root / 'model.safetensors').is_file():
            index = json.loads((root / 'model.safetensors.index.json').read_text(encoding='utf-8'))
            weights = set(index['weight_map'].values())
            if not weights or not all(re.fullmatch(r'model-[0-9]{5}-of-[0-9]{5}\.safetensors', f)
                                      for f in weights):
                return False
        # Read tensor metadata only. This catches truncated downloads without loading GPU weights.
        for name in weights:
            with safe_open(str(root / name), framework='numpy') as tensors:
                if not tensors.keys():
                    return False
        return True
    except Exception:
        return False


def prepare(size):
    if size not in MODELS:
        return 2
    try:
        from huggingface_hub import snapshot_download
        from safetensors import safe_open
    except ImportError:
        return 3
    options = dict(repo_id=MODELS[size], token=False, allow_patterns=FILES, max_workers=2)
    try:
        if complete(snapshot_download(**options, local_files_only=True), safe_open):
            return 0
    except Exception:
        pass  # A cold cache has no local snapshot.
    if os.environ.get('HF_HUB_OFFLINE', '').upper() in ('1', 'TRUE', 'YES', 'ON'):
        return 7
    try:
        return 0 if complete(snapshot_download(**options), safe_open) else 4
    except OSError as exc:
        return 6 if exc.errno in (errno.EACCES, errno.ENOSPC, errno.EROFS) else 5
    except Exception:
        return 5


def watch_parent():
    try:
        os.read(0, 1)
    finally:
        os._exit(1)


if __name__ == '__main__':
    threading.Thread(target=watch_parent, daemon=True).start()
    sys.exit(prepare(sys.argv[1]) if len(sys.argv) == 2 else 2)
