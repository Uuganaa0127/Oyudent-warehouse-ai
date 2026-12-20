"""Isolated inference process. Only accepts locally trained, validated adapters."""
import os
import re
import sys
import json
from pathlib import Path

out = sys.stdout
sys.stdout = sys.stderr
os.environ.update(HF_HUB_OFFLINE='1', TRANSFORMERS_OFFLINE='1',
                  HF_HUB_DISABLE_TELEMETRY='1', DO_NOT_TRACK='1', WANDB_DISABLED='true')
def emit(message):
    out.write("OYDATA " + json.dumps(message, ensure_ascii=True) + "\n")
    out.flush()

def main():
    folder = Path(sys.argv[1]).resolve(strict=True)
    config = json.loads((folder / 'adapter_config.json').read_text(encoding='utf-8'))
    if config.get('peft_type') != 'LORA' or not (folder / 'adapter_model.safetensors').is_file():
        raise ValueError('Missing local LoRA weights.')
    base = config.get('base_model_name_or_path', '')
    if not re.fullmatch(r'(?:(?:unsloth|Qwen)/)?Qwen3-(?:4B-Instruct-2507|8B)(?:-(?:unsloth-)?bnb-4bit)?', base, re.I):
        raise ValueError('Unsupported base model.')
    # PEFT may shorten the 8B repo to its unquantized alias. Let Unsloth map
    # that alias to the same local 4-bit cache the trainer used.
    exact = 'qwen3-8b' not in base.lower() or base.lower().endswith('-unsloth-bnb-4bit')
    from unsloth import FastLanguageModel
    import torch
    model, tokenizer = FastLanguageModel.from_pretrained(
        model_name=str(folder), max_seq_length=4096, load_in_4bit=True,
        trust_remote_code=False, local_files_only=True, use_exact_model_name=exact, token=False)
    FastLanguageModel.for_inference(model)
    emit({'ready': True})
    for raw in sys.stdin:
        try:
            request = json.loads(raw)
            text = tokenizer.apply_chat_template(request['messages'], tokenize=False,
                    add_generation_prompt=True, enable_thinking=False)
            inputs = tokenizer(text, add_special_tokens=False, return_tensors='pt').to(model.device)
            length = inputs['input_ids'].shape[1]
            if length > 3650:
                emit({'error':'Shorten the product text for this 4,096-token model.'})
                continue
            with torch.inference_mode():
                answer = model.generate(**inputs, do_sample=False, use_cache=True,
                        max_new_tokens=min(4096-length, int(request['max_tokens'])))
            result = tokenizer.decode(answer[0][length:], skip_special_tokens=True).strip()
            emit({'text':result})
        except Exception as err:
            emit({'error': 'Local adapter could not generate a translation. ' + type(err).__name__})

if __name__ == '__main__':
    try:
        main()
    except Exception as exc:
        emit({'error': 'Loading the adapter failed. Check the model cache and free GPU memory. ' + type(exc).__name__})
        sys.exit(1)

