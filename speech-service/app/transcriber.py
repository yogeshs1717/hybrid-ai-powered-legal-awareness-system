"""Transcriber wrapper using faster-whisper.

Handles model loading, audio decoding, repetition suppression, and script normalization.
Runs locally on CPU with int8 quantization.
Preserves original spoken language and wording (no silent translation).
"""

from __future__ import annotations

import logging
import os
import re
import subprocess
import threading
import unicodedata
from pathlib import Path
from typing import Optional, Tuple

# Compatibility patch: PyAV 14+ removed the 'metadata_errors' parameter from av.open.
# faster-whisper 1.2.x still passes metadata_errors='ignore', which raises a TypeError in av 19+.
try:
    import av

    _orig_av_open = av.open

    def _safe_av_open(*args, **kwargs):
        kwargs.pop("metadata_errors", None)
        return _orig_av_open(*args, **kwargs)

    av.open = _safe_av_open
except ImportError:
    pass

logger = logging.getLogger("speech_service.transcriber")


def convert_to_wav_16k(audio_path: str) -> Tuple[str, bool]:
    """Convert any incoming audio file to standard 16kHz mono 16-bit PCM WAV using ffmpeg.

    This ensures complete compatibility with browser MediaRecorder WebM/Opus, OGG, and MP4 formats,
    repairing missing metadata headers and demuxing reliably.

    Returns:
        Tuple of (effective_audio_path, is_temporary_file).
    """
    out_path = f"{audio_path}.16k.wav"
    try:
        cmd = [
            "ffmpeg",
            "-y",
            "-nostdin",
            "-threads",
            "1",
            "-i",
            audio_path,
            "-ar",
            "16000",
            "-ac",
            "1",
            "-c:a",
            "pcm_s16le",
            out_path,
        ]
        result = subprocess.run(
            cmd,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            check=False,
            timeout=20,
        )
        if result.returncode == 0 and os.path.exists(out_path) and os.path.getsize(out_path) > 0:
            return out_path, True
        logger.warning(
            "ffmpeg audio conversion exited with code %d: %s. Using original audio file.",
            result.returncode,
            result.stderr.decode("utf-8", errors="replace"),
        )
    except Exception as exc:
        logger.warning("ffmpeg audio conversion encountered error: %s. Using original audio file.", exc)

    return audio_path, False

# Unicode mapping from Devanagari (0x0900-0x097F) to Kannada (0x0C80-0x0CFF)
# Used when Whisper outputs Kannada phonetics in Devanagari script.
DEV_TO_KN_MAP = {
    # Independent vowels
    "\u0905": "\u0C85",  # A
    "\u0906": "\u0C86",  # AA
    "\u0907": "\u0C87",  # I
    "\u0908": "\u0C88",  # II
    "\u0909": "\u0C89",  # U
    "\u090A": "\u0C8A",  # UU
    "\u090B": "\u0C8B",  # Vocalic R
    "\u090E": "\u0C8E",  # Short E
    "\u090F": "\u0C8F",  # E -> Long E
    "\u0910": "\u0C90",  # AI
    "\u0912": "\u0C92",  # Short O
    "\u0913": "\u0C93",  # O -> Long O
    "\u0914": "\u0C94",  # AU
    # Signs
    "\u0901": "\u0C81",  # Candrabindu
    "\u0902": "\u0C82",  # Anusvara
    "\u0903": "\u0C83",  # Visarga
    # Consonants
    "\u0915": "\u0C95",  # KA
    "\u0916": "\u0C96",  # KHA
    "\u0917": "\u0C97",  # GA
    "\u0918": "\u0C98",  # GHA
    "\u0919": "\u0C99",  # NGA
    "\u091A": "\u0C9A",  # CA
    "\u091B": "\u0C9B",  # CHA
    "\u091C": "\u0C9C",  # JA
    "\u091D": "\u0C9D",  # JHA
    "\u091E": "\u0C9E",  # NYA
    "\u091F": "\u0C9F",  # TTA
    "\u0920": "\u0CA0",  # TTHA
    "\u0921": "\u0CA1",  # DDA
    "\u0922": "\u0CA2",  # DDHA
    "\u0923": "\u0CA3",  # NNA
    "\u0924": "\u0CA4",  # TA
    "\u0925": "\u0CA5",  # THA
    "\u0926": "\u0CA6",  # DA
    "\u0927": "\u0CA7",  # DHA
    "\u0928": "\u0CA8",  # NA
    "\u092A": "\u0CAA",  # PA
    "\u092B": "\u0CAB",  # PHA
    "\u092C": "\u0CAC",  # BA
    "\u092D": "\u0CAD",  # BHA
    "\u092E": "\u0CAE",  # MA
    "\u092F": "\u0CAF",  # YA
    "\u0930": "\u0CB0",  # RA
    "\u0932": "\u0CB2",  # LA
    "\u0933": "\u0CB3",  # LLA
    "\u0935": "\u0CB5",  # VA
    "\u0936": "\u0CB6",  # SHA
    "\u0937": "\u0CB7",  # SSA
    "\u0938": "\u0CB8",  # SA
    "\u0939": "\u0CB9",  # HA
    # Dependent vowel signs (Matras)
    "\u093E": "\u0CBE",  # AA sign
    "\u093F": "\u0CBF",  # I sign
    "\u0940": "\u0CC0",  # II sign
    "\u0941": "\u0CC1",  # U sign
    "\u0942": "\u0CC2",  # UU sign
    "\u0943": "\u0CC3",  # Vocalic R sign
    "\u0944": "\u0CC4",  # Vocalic RR sign
    "\u0946": "\u0CC6",  # Short E sign
    "\u0947": "\u0CC7",  # E sign -> Long E sign
    "\u0948": "\u0CC8",  # AI sign
    "\u094A": "\u0CCA",  # Short O sign
    "\u094B": "\u0CCB",  # O sign -> Long O sign
    "\u094C": "\u0CCC",  # AU sign
    "\u094D": "\u0CCD",  # Virama (halant)
    # Nukhtas & Urdu/Persian sounds mapped to Kannada bases
    "\u0958": "\u0C95",  # QA -> KA
    "\u0959": "\u0C96",  # KHHA -> KHA
    "\u095A": "\u0C97",  # GHHA -> GA
    "\u095B": "\u0C9C",  # ZA -> JA
    "\u095C": "\u0CA1",  # DDDHA -> DDA
    "\u095D": "\u0CA2",  # RHA -> DDHA
    "\u095E": "\u0CAB",  # FA -> PHA
    # Candra vowels & extended Devanagari letters mapped to closest Kannada equivalents
    "\u090D": "\u0C8E",  # Candra E -> E
    "\u0911": "\u0C92",  # Candra O -> O
    "\u0929": "\u0CA8",  # NNNA -> NA
    "\u0931": "\u0CB0",  # RRA -> RA
    "\u0934": "\u0CB3",  # LLLA -> LLA
    "\u0945": "\u0CC6",  # Candra E sign -> E sign
    "\u0949": "\u0CCA",  # Candra O sign -> O sign
    "\u095F": "\u0CAF",  # YYA -> YA
    "\u0972": "\u0C85",  # Candra A -> A
    "\u097B": "\u0C97",  # GGA -> GA
    "\u097C": "\u0C9C",  # JJA -> JA
    "\u097E": "\u0CA1",  # DDDA -> DDA
    "\u097F": "\u0CAC",  # BBA -> BA
    # Digits
    "\u0966": "\u0CE6",  # 0
    "\u0967": "\u0CE7",  # 1
    "\u0968": "\u0CE8",  # 2
    "\u0969": "\u0CE9",  # 3
    "\u096A": "\u0CEA",  # 4
    "\u096B": "\u0CEB",  # 5
    "\u096C": "\u0CEC",  # 6
    "\u096D": "\u0CED",  # 7
    "\u096E": "\u0CEE",  # 8
    "\u096F": "\u0CEF",  # 9
    # Punctuation
    "\u0964": ".",       # Danda
    "\u0965": ".",       # Double danda
    "\u0970": ".",       # Abbreviation sign
}


def devanagari_to_kannada(text: str) -> str:
    """Converts text containing Devanagari script into native Kannada script."""
    text = text.replace("\u093C", "")  # strip nukhta
    res = []
    for ch in text:
        if ch in DEV_TO_KN_MAP:
            res.append(DEV_TO_KN_MAP[ch])
        elif 0x0900 <= ord(ch) <= 0x097F:
            if 0x0951 <= ord(ch) <= 0x0954:
                continue  # skip Vedic stress marks
            kn_ch = chr(ord(ch) + 0x0380)
            if unicodedata.category(kn_ch) != "Cn":
                res.append(kn_ch)
        else:
            res.append(ch)
    return "".join(res)


def _collapse_consecutive_substrings(word: str, max_unit_len: int = 6, min_repeats: int = 3) -> str:
    """Collapse consecutive repeated character/syllable loops in O(N) time."""
    n = len(word)
    if n < 4:
        return word
    out: list[str] = []
    i = 0
    while i < n:
        collapsed = False
        upper = min(max_unit_len, (n - i) // min_repeats)
        for k in range(1, upper + 1):
            unit = word[i : i + k]
            if unit.isdigit():
                continue
            count = 1
            while i + (count + 1) * k <= n and word[i + count * k : i + (count + 1) * k] == unit:
                count += 1
            if count >= min_repeats:
                out.append(unit)
                i += count * k
                collapsed = True
                break
        if not collapsed:
            out.append(word[i])
            i += 1
    return "".join(out)


def clean_repetitions(text: str) -> str:
    """Removes pathological repeating loops from Whisper hallucinations in O(N) time."""
    if not text:
        return text

    # 1. Collapse repeated character/syllable loops within each whitespace-separated token
    tokens = [_collapse_consecutive_substrings(tok) for tok in text.split()]

    # 2. Collapse repeating multi-word phrase loops (3+ repeats of 1..6 tokens)
    for n in range(6, 0, -1):
        i = 0
        deduped: list[str] = []
        while i < len(tokens):
            if i + 3 * n <= len(tokens):
                phrase = tokens[i : i + n]
                repeats = 1
                while (
                    i + (repeats + 1) * n <= len(tokens)
                    and tokens[i + repeats * n : i + (repeats + 1) * n] == phrase
                ):
                    repeats += 1
                if repeats >= 3:
                    deduped.extend(phrase)
                    i += repeats * n
                    continue
            deduped.append(tokens[i])
            i += 1
        tokens = deduped

    return " ".join(tokens).strip()


def normalize_acronyms(text: str, lang: str) -> str:
    """Normalizes spoken acronyms in Hindi and Kannada so downstream analysis recognizes them."""
    if not text:
        return text

    if lang == "kn":
        # Kannada acronyms
        text = re.sub(r"(?<![^\s])(ಒ\s*ಟಿ\s*ಪಿ|ಒಟಿಪಿ|ಒಟೀಪೀ|ಓಟಿಪಿ|ಓಟಿಪೀ|ಉತಿಪೀ|ಅಟಿಪೀ|ಉಟಿಪಿ)(?![^\s.,!?])", "ಒಟಿಪಿ (OTP)", text)
        text = re.sub(r"(?<![^\s])(ಎಫ್\s*ಐ\s*ಆರ್|ಎಫ್ಐಆರ್)(?![^\s.,!?])", "ಎಫ್ಐಆರ್ (FIR)", text)
        text = re.sub(r"(?<![^\s])(ಎ\s*ಟಿ\s*ಎಂ|ಎಟಿಎಂ)(?![^\s.,!?])", "ಎಟಿಎಂ (ATM)", text)
        text = re.sub(r"(?<![^\s])(ಯು\s*ಪಿ\s*ಐ|ಯುಪಿಐ)(?![^\s.,!?])", "ಯುಪಿಐ (UPI)", text)
        text = re.sub(r"(?<![^\s])(ಕೆ\s*ವೈ\s*ಸಿ|ಕೆವೈಸಿ)(?![^\s.,!?])", "ಕೆವೈಸಿ (KYC)", text)
        text = re.sub(r"(?<![^\s])(ಎಸ್\s*ಎಂ\s*ಎಸ್|ಎಸ್ಎಂಎಸ್)(?![^\s.,!?])", "ಎಸ್ಎಂಎಸ್ (SMS)", text)
        text = re.sub(r"(?<![^\s])(ಪಿ\s*ನ್|ಪಿನ್)(?![^\s.,!?])", "ಪಿನ್ (PIN)", text)
    elif lang == "hi":
        # Hindi acronyms
        text = re.sub(r"(?<![^\s])(ओ\s*टी\s*पी|ओटीपी|उटीपी|अटीपी)(?![^\s.,!?])", "ओटीपी (OTP)", text)
        text = re.sub(r"(?<![^\s])(एफ\s*आई\s*आर|एफआईआर|एफ़आईआर)(?![^\s.,!?])", "एफआईआर (FIR)", text)
        text = re.sub(r"(?<![^\s])(ए\s*टी\s*एम|एटीएम)(?![^\s.,!?])", "एटीएम (ATM)", text)
        text = re.sub(r"(?<![^\s])(यू\s*पी\s*आई|यूपीआई)(?![^\s.,!?])", "यूपीआई (UPI)", text)
        text = re.sub(r"(?<![^\s])(के\s*वा\s*ई\s*सी|केवाईसी)(?![^\s.,!?])", "केवाईसी (KYC)", text)
        text = re.sub(r"(?<![^\s])(एस\s*एम\s*एस|एसएमएस)(?![^\s.,!?])", "एसएमएस (SMS)", text)
        text = re.sub(r"(?<![^\s])(पि\s*न|पिन)(?![^\s.,!?])", "पिन (PIN)", text)

    return text



SUPPORTED_LANGUAGES = frozenset({"en", "hi", "kn"})
ARABIC_URDU_RE = re.compile(r"[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]")
KANNADA_CHAR_RE = re.compile(r"[\u0C80-\u0CFF]")
DEVANAGARI_CHAR_RE = re.compile(r"[\u0900-\u097F]")
LATIN_LETTER_RE = re.compile(r"[a-zA-Z]")
ALLOWED_KANNADA_LATIN_ACRONYMS = frozenset({"OTP", "FIR", "ATM", "UPI", "KYC", "SMS", "PIN", "RC", "DL", "PUC", "MVA"})


class ScriptValidationError(RuntimeError):
    """Raised when Whisper produces unexpected/corrupted script for the selected language."""


def validate_transcript_script(transcript: str, selected_lang: str) -> Optional[str]:
    """Validate that transcript matches the expected Unicode script for selected_lang.

    Returns None if valid, or a user-friendly error message if invalid.
    """
    if not transcript or not transcript.strip():
        return None

    # Never allow Arabic/Urdu script hallucinations in Hindi or Kannada (or English)
    if ARABIC_URDU_RE.search(transcript):
        if selected_lang == "hi":
            return (
                "Speech recognition produced unexpected Arabic/Urdu script instead of Devanagari Hindi. "
                "Please speak clearly in Hindi and try again."
            )
        return (
            f"Speech recognition produced unexpected Arabic/Urdu script for '{selected_lang}'. "
            "Please speak clearly and try again."
        )

    if selected_lang == "kn":
        kn_count = len(KANNADA_CHAR_RE.findall(transcript))
        # Strip known short uppercase acronyms (OTP, UPI, etc.) when measuring non-Kannada letters
        cleaned_for_latin = transcript
        for acr in ALLOWED_KANNADA_LATIN_ACRONYMS:
            cleaned_for_latin = re.sub(rf"\b{acr}\b", "", cleaned_for_latin)
        latin_count = len(LATIN_LETTER_RE.findall(cleaned_for_latin))
        other_non_kn = len(re.findall(r"[^\u0C80-\u0CFF0-9\s.,!?()\"'/-]", cleaned_for_latin))

        if kn_count == 0 and (latin_count > 0 or other_non_kn > 0):
            return (
                "Could not capture clear Kannada script from your recording. "
                "Please speak clearly in Kannada and try again."
            )
        total_alpha = kn_count + latin_count + other_non_kn
        if total_alpha > 0 and (kn_count / total_alpha) < 0.60:
            return (
                "Kannada transcription contained mostly non-Kannada characters. "
                "Please speak clearly in Kannada and try again."
            )

    return None


class SpeechTranscriber:
    """Wrapper around faster-whisper WhisperModel."""

    def __init__(
        self,
        model_size: str = "large-v3-turbo",
        device: str = "cpu",
        compute_type: str = "int8",
    ):
        if model_size.strip().lower().endswith(".en"):
            raise ValueError(
                f"English-only Whisper model '{model_size}' cannot process Hindi or Kannada."
            )
        self.model_size = model_size
        self.device = device
        self.compute_type = compute_type
        self._model = None
        self._transcribe_lock = threading.Lock()

    @property
    def is_loaded(self) -> bool:
        """Returns True if the Whisper model is loaded in memory."""
        return self._model is not None

    def load_model(self) -> None:
        """Loads the Whisper model into memory.

        Should be called once during application startup.
        """
        from faster_whisper import WhisperModel

        logger.info(
            "Loading faster-whisper model '%s' (device=%s, compute_type=%s)...",
            self.model_size,
            self.device,
            self.compute_type,
        )
        self._model = WhisperModel(
            self.model_size,
            device=self.device,
            compute_type=self.compute_type,
        )
        logger.info("faster-whisper model '%s' successfully loaded into memory.", self.model_size)

    def _run_whisper(
        self,
        audio_path: str,
        selected_lang: str,
        beam_size: int = 5,
        initial_prompt: Optional[str] = None,
    ) -> Tuple[str, float, float]:
        """Execute faster-whisper with strictly forced language and deterministic decoding."""
        with self._transcribe_lock:
            segments_gen, info = self._model.transcribe(
                audio_path,
                language=selected_lang,
                task="transcribe",
                beam_size=beam_size,
                temperature=0.0,
                vad_filter=True,
                vad_parameters=dict(
                    threshold=0.35,
                    min_speech_duration_ms=120,
                    min_silence_duration_ms=500,
                    speech_pad_ms=300,
                ),
                condition_on_previous_text=False,
                repetition_penalty=1.05,
                initial_prompt=initial_prompt,
            )
            segment_texts = [seg.text.strip() for seg in segments_gen if seg.text and seg.text.strip()]

        raw_transcript = " ".join(segment_texts).strip()
        language_probability = float(info.language_probability) if info.language_probability is not None else 1.0
        duration = float(info.duration) if info.duration is not None else 0.0
        return raw_transcript, language_probability, duration

    def _postprocess_transcript(self, raw_transcript: str, selected_lang: str) -> str:
        transcript = clean_repetitions(raw_transcript)
        if selected_lang == "kn":
            if DEVANAGARI_CHAR_RE.search(transcript):
                transcript = devanagari_to_kannada(transcript)
            transcript = normalize_acronyms(transcript, "kn")
        elif selected_lang == "hi":
            transcript = normalize_acronyms(transcript, "hi")
        return unicodedata.normalize("NFC", transcript).strip()

    def transcribe(
        self,
        audio_path: str,
        language: str,
    ) -> Tuple[str, str, float, float]:
        """Transcribes the given audio file using faster-whisper in the strictly forced language.

        Args:
            audio_path: Path to the audio file on disk.
            language: Required language code ('en', 'hi', or 'kn'). Never None/auto.

        Returns:
            Tuple of (transcript, language, language_probability, duration)
        """
        if not self.is_loaded or self._model is None:
            raise RuntimeError("Whisper model is not loaded in memory.")

        selected_lang = (language or "").strip().lower()
        if selected_lang not in SUPPORTED_LANGUAGES:
            raise ValueError(
                f"Invalid language '{language}'. Supported languages are strictly: en, hi, kn."
            )

        # Priming prompt keeps Indic outputs in native script without auto-translation
        initial_prompt = None
        if selected_lang == "en":
            initial_prompt = "Legal awareness complaint under Indian Motor Vehicles Act."
        elif selected_lang == "hi":
            initial_prompt = "भारतीय मोटर वाहन अधिनियम कानूनी शिकायत।"
        elif selected_lang == "kn":
            initial_prompt = "ಭಾರತೀಯ ಮೋಟಾರು ವಾಹನ ಕಾಯ್ದೆ ಕಾನೂನು ದೂರು."

        effective_path, is_temp = convert_to_wav_16k(audio_path)

        try:
            raw_transcript, language_probability, duration = self._run_whisper(
                effective_path,
                selected_lang=selected_lang,
                beam_size=5,
                initial_prompt=initial_prompt,
            )
            transcript = self._postprocess_transcript(raw_transcript, selected_lang)
            script_err = validate_transcript_script(transcript, selected_lang)

            # Retry once with higher beam search and no prompt if Whisper hallucinated wrong script
            if script_err is not None:
                logger.warning(
                    "Retrying Whisper transcription for lang=%s due to script guard: %s",
                    selected_lang,
                    script_err,
                )
                retry_raw, retry_prob, retry_dur = self._run_whisper(
                    effective_path,
                    selected_lang=selected_lang,
                    beam_size=8,
                    initial_prompt=None,
                )
                retry_transcript = self._postprocess_transcript(retry_raw, selected_lang)
                retry_err = validate_transcript_script(retry_transcript, selected_lang)
                if retry_err is not None:
                    raise ScriptValidationError(retry_err)
                transcript = retry_transcript
                language_probability = retry_prob
                duration = retry_dur
        finally:
            if is_temp and os.path.exists(effective_path):
                try:
                    os.unlink(effective_path)
                except OSError:
                    pass

        return transcript, selected_lang, language_probability, duration
