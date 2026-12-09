"""Lazy, local Marian translation with English as the pivot language."""
import re
import threading
import time

import torch
from transformers import MarianMTModel, MarianTokenizer

from logging import getLogger

log = getLogger("readaloud")


class Superseded(Exception):
    pass

MODELS = {
    ("en", "es"): "Helsinki-NLP/opus-mt-en-es",
    ("en", "fr"): "Helsinki-NLP/opus-mt-en-fr",
    ("en", "de"): "Helsinki-NLP/opus-mt-en-de",
    ("en", "it"): "Helsinki-NLP/opus-mt-en-it",
    ("en", "pt"): "Helsinki-NLP/opus-mt-tc-big-en-pt",
    ("en", "nl"): "Helsinki-NLP/opus-mt-en-nl",
    ("es", "en"): "Helsinki-NLP/opus-mt-es-en",
    ("fr", "en"): "Helsinki-NLP/opus-mt-fr-en",
    ("de", "en"): "Helsinki-NLP/opus-mt-de-en",
    ("it", "en"): "Helsinki-NLP/opus-mt-it-en",
    ("pt", "en"): "Helsinki-NLP/opus-mt-ROMANCE-en",
    ("nl", "en"): "Helsinki-NLP/opus-mt-nl-en",
}
_models = {}
_load_locks = {pair: threading.Lock() for pair in MODELS}
_translate_lock = threading.Lock()


def route(source: str, target: str) -> list[tuple[str, str]]:
    if source == target:
        return []
    if source == "en" or target == "en":
        return [(source, target)]
    return [(source, "en"), ("en", target)]


def get_translator(pair):
    with _load_locks[pair]:
        if pair not in _models:
            started = time.perf_counter()
            name = MODELS[pair]
            tokenizer = MarianTokenizer.from_pretrained(name)
            model = MarianMTModel.from_pretrained(name).eval().cpu()
            _models[pair] = (tokenizer, model)
            log.info("translation model %s loaded in %.2fs", name, time.perf_counter() - started)
    return _models[pair]


def _pieces(paragraph: str, tokenizer):
    sentences = re.split(r"(?<=[.!?])\s+", paragraph.strip())
    words = []
    for sentence in sentences:
        for word in sentence.split():
            word_tokens = tokenizer(word, add_special_tokens=False).input_ids
            if len(word_tokens) > 450:
                if words:
                    yield " ".join(words)
                    words = []
                for offset in range(0, len(word_tokens), 450):
                    yield tokenizer.decode(word_tokens[offset:offset + 450], skip_special_tokens=True)
                continue
            candidate = " ".join(words + [word])
            if words and len(tokenizer(candidate, add_special_tokens=True).input_ids) > 450:
                yield " ".join(words)
                words = [word]
            else:
                words.append(word)
    if words:
        yield " ".join(words)


def translate_pair(text: str, pair: tuple[str, str], stale) -> str:
    tokenizer, model = get_translator(pair)  # downloading never holds the generation lock
    paragraphs = re.split(r"(\n\s*\n)", text)
    translated = []
    with _translate_lock, torch.inference_mode():
        for paragraph in paragraphs:
            if not paragraph.strip():
                translated.append(paragraph)
                continue
            parts = []
            for piece in _pieces(paragraph, tokenizer):
                if stale():
                    raise Superseded()
                prompt = f">>por<< {piece}" if pair == ("en", "pt") else piece
                encoded = tokenizer(prompt, return_tensors="pt", truncation=True, max_length=512)
                output = model.generate(**encoded, num_beams=2,
                                        max_new_tokens=min(512, max(32, encoded.input_ids.shape[1] * 2)))
                parts.append(tokenizer.decode(output[0], skip_special_tokens=True))
            translated.append(" ".join(parts))
    return "".join(translated)


def translate(text: str, source: str, target: str, stale=lambda: False) -> str:
    started, size = time.perf_counter(), len(text)
    for pair in route(source, target):
        if stale():
            raise Superseded()
        text = translate_pair(text, pair, stale)
        if stale():
            raise Superseded()
    log.info("translate %s->%s %d chars in %.2fs", source, target, size, time.perf_counter() - started)
    return text
