"""CPU-only encoder/decoder translation; no HTTP listener or external API."""
import ctypes
import json
import os
import re
import sys
from glossary import LANGUAGES, DISH_NAMES, protect, restore, uzbek_latin


class Translator:
    def __init__(self, path):
        import resource
        resource.setrlimit(resource.RLIMIT_AS, (1700 * 1024**2, 1700 * 1024**2))
        from llama_cpp import llama_cpp as C
        from llama_cpp import _internals
        self.C = C
        C.llama_backend_init()
        mp = C.llama_model_default_params()
        mp.n_gpu_layers = 0
        mp.use_mmap = True
        self.model = _internals.LlamaModel(path_model=path, params=mp, verbose=False)
        if not C.llama_model_has_encoder(self.model.model):
            raise RuntimeError("Expected encoder-decoder translation model")
        cp = C.llama_context_default_params()
        cp.n_ctx = 256
        cp.n_batch = 128
        cp.n_ubatch = 128
        cp.n_threads = 1
        cp.n_threads_batch = 1
        self.context = _internals.LlamaContext(model=self.model, params=cp, verbose=False)
        self.ctx = self.context.ctx
        self.start_token = C.llama_model_decoder_start_token(self.model.model)

    def tokens(self, text, target):
        ids = self.model.tokenize(("<2" + target + "> " + text).encode(), add_bos=False, special=True)
        if ids[-1] != self.model.token_eos():
            ids.append(self.model.token_eos())
        return ids

    def batch(self, ids):
        arr = (self.C.llama_token * len(ids))(*ids)
        return arr, self.C.llama_batch_get_one(arr, len(ids))

    def generate(self, ids):
        C = self.C
        C.llama_memory_clear(C.llama_get_memory(self.ctx), True)
        arr, batch = self.batch(ids)
        if C.llama_encode(self.ctx, batch):
            return ""
        token = self.start_token
        output = []
        sampler = C.llama_sampler_init_greedy()
        try:
            for _ in range(240):
                arr, batch = self.batch([token])
                if C.llama_decode(self.ctx, batch):
                    return ""
                token = C.llama_sampler_sample(sampler, self.ctx, -1)
                if C.llama_vocab_is_eog(self.model.vocab, token):
                    return self.model.detokenize(output).decode("utf-8", errors="strict").strip()
                output.append(token)
            return ""  # Never publish truncated output.
        finally:
            C.llama_sampler_free(sampler)

    def translate(self, text, target):
        # Long descriptions can lose markers or be truncated. Translate every
        # complete sentence separately and publish only if all sentences return.
        parts = [part.strip() for part in re.split(r"(?<=[.!?])\s+(?=[А-ЯЁA-Z])|[\r\n]+", text) if part.strip()]
        values = []
        for part in parts:
            # Explicit ingredient lists and compact enumerations must retain each
            # entry. Do not let neural decoding silently drop a list component.
            prefix = re.match(r"^(?:состав|ингредиенты)\s*:\s*", part, re.I)
            content = part[prefix.end():] if prefix else part
            entries = [entry.strip() for entry in re.split(r"(?<!\d),|,(?!\d)|;|\s+·\s+", content) if entry.strip()]
            compact = len(entries) >= 3 and all(len(entry.split()) <= 6 for entry in entries)
            if prefix or compact:
                translated = [self.translate_part(entry, target) for entry in entries]
                if not translated or not all(translated):
                    return ""
                label = ["Tarkibi: ", "Ingredients: ", "Таркиб: ", "İçindekiler: ", "配料：", "Ingredientes: "][LANGUAGES.index(target)] if prefix else ""
                value = label + ("、" if target == "zh" else ", ").join(translated)
            else:
                value = self.translate_part(part, target)
                if not value and 2 <= len(entries) and all(len(entry.split()) <= 10 for entry in entries):
                    translated = [self.translate_part(entry, target) for entry in entries]
                    if all(translated):
                        value = ("、" if target == "zh" else ", ").join(translated)
                if not value:
                    return ""
            values.append(value)
        return " ".join(values)

    def translate_part(self, text, target):
        # A translation-specific model, with deterministic protection for known ingredients.
        if re.search(r"<2[a-z]+>", text, re.I):
            return ""
        exact = DISH_NAMES.get(text.strip().lower())
        if exact:
            return exact[LANGUAGES.index(target)]
        source, replacements = protect(text, target)
        if source in replacements:
            return replacements[source]
        segments = [source]
        if len(self.tokens(source, target)) > 120:
            segments = []
            current = ""
            for word in source.split():
                candidate = (current + " " + word).strip()
                if len(self.tokens(candidate, target)) > 120:
                    if not current:
                        return ""
                    segments.append(current)
                    current = word
                else:
                    current = candidate
            if current:
                segments.append(current)
        def run(parts, language):
            outputs = []
            for segment in parts:
                ids = self.tokens(segment, language)
                if len(ids) > 120:
                    return ""
                translated = self.generate(ids)
                if not translated:
                    return ""
                outputs.append(translated)
            return " ".join(outputs)

        def finish(value):
            if target == "uz":
                # Reject obvious Russian fragments before converting Uzbek Cyrillic.
                if re.search(r"\b(?:из|свежих|помидоров|лука|зелени|приготовленный)\b", value, re.I):
                    return ""
                value = uzbek_latin(value)
            return restore(value, replacements).strip()

        value = finish(run(segments, target))
        if value:
            return value
        # Placeholder preservation is not equally reliable for all target
        # languages. Try natural unmasked translation, but only accept it
        # if every protected culinary term remains present.
        if len(self.tokens(text, target)) <= 120:
            raw = run([text], target)
            if target == "uz":
                raw = uzbek_latin(raw)
            if raw and all(term.casefold() in raw.casefold() for term in replacements.values()):
                return raw
        # Short ingredient-heavy Russian phrases sometimes lose a placeholder in
        # direct low-resource translation. Try an English intermediate, but only
        # publish if every protected ingredient survives both stages.
        if target != "en":
            intermediate = run(segments, "en")
            if intermediate and restore(intermediate, replacements):
                return finish(run([intermediate], target))
        return ""


def handle(model, request):
    target, texts = request["target"], request["texts"]
    if target not in LANGUAGES or not isinstance(texts, list) or not 1 <= len(texts) <= 2:
        raise ValueError("Invalid translation request")
    if any(not isinstance(text, str) or not 1 <= len(text) <= 500 for text in texts):
        raise ValueError("Invalid translation text")
    for index, text in enumerate(texts):
        try:
            value = model.translate(text, target)
        except Exception as error:
            print("MenuCase worker inference failed: " + type(error).__name__, file=sys.stderr, flush=True)
            value = ""
        message = {"index": index, "value": value}
        if "request" in request:
            message["request"] = request["request"]
        print(json.dumps(message, ensure_ascii=False), flush=True)


def main():
    model = Translator(os.environ["MENUCASE_MODEL_PATH"])
    if "--serve" not in sys.argv:
        handle(model, json.load(sys.stdin))
        return
    for line in sys.stdin:
        request = {}
        try:
            request = json.loads(line)
            handle(model, request)
        except Exception as error:
            print("MenuCase worker request failed: " + type(error).__name__, file=sys.stderr, flush=True)
        finally:
            print(json.dumps({"request": request.get("request"), "done": True}), flush=True)


if __name__ == "__main__":
    main()
