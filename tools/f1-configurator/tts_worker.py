#!/usr/bin/env python3
"""
Warm persistent Kokoro v1.0 ONNX Neural TTS worker for the SARN+ F1 Studio.
Protocol: newline-delimited JSON on stdin -> newline-delimited JSON on stdout.
  Request : {"id": "1", "text": "...", "voice": "bm_george", "speed": 1.02}
  Response: {"id": "1", "ok": true, "b64": "<base64 wav>", "sr": 24000, "dur_s": 3.4}
"""
import base64
import io
import json
import os
import sys
import soundfile as sf
from kokoro_onnx import Kokoro

MODEL_PATH = os.environ.get("KOKORO_MODEL", "/home/themachinist/.local/share/kokoro/kokoro-v1.0.onnx")
VOICES_PATH = os.environ.get("KOKORO_VOICES", "/home/themachinist/.local/share/kokoro/voices-v1.0.bin")

def lang_for_voice(voice: str) -> str:
    if voice.startswith(("bf_", "bm_")):
        return "en-gb"
    return "en-us"

def main():
    kokoro = Kokoro(MODEL_PATH, VOICES_PATH)
    valid_voices = set(kokoro.get_voices())
    sys.stdout.write(json.dumps({"ready": True, "voices_count": len(valid_voices)}) + "\n")
    sys.stdout.flush()

    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        req_id = None
        try:
            req = json.loads(line)
            req_id = req.get("id")
            text = str(req.get("text") or "").strip()
            voice = str(req.get("voice") or "bm_george")
            if voice not in valid_voices:
                voice = "bm_george" if "bm_george" in valid_voices else next(iter(valid_voices))
            speed = float(req.get("speed") or 1.02)
            speed = max(0.7, min(1.35, speed))
            if not text:
                raise ValueError("Empty text")

            samples, sr = kokoro.create(text, voice=voice, speed=speed, lang=lang_for_voice(voice))
            buf = io.BytesIO()
            sf.write(buf, samples, sr, format="WAV", subtype="PCM_16")
            b64 = base64.b64encode(buf.getvalue()).decode("ascii")
            resp = {
                "id": req_id,
                "ok": True,
                "b64": b64,
                "sr": sr,
                "dur_s": round(len(samples) / float(sr), 2),
                "voice": voice,
            }
        except Exception as exc:
            resp = {"id": req_id, "ok": False, "error": str(exc)}

        sys.stdout.write(json.dumps(resp) + "\n")
        sys.stdout.flush()

if __name__ == "__main__":
    main()
