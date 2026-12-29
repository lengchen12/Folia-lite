#!/usr/bin/env python3
"""Decode an audio file to 16 kHz mono PCM16 WAV with soundfile (libsndfile).

Usage: python decode-audio.py <input> <output.wav>

No ffmpeg needed: libsndfile handles FLAC/MP3/OGG/WAV. The channel mix is a plain
mean; resampling to 16 kHz is linear interpolation, the same resampler
electron/analysis/align.cjs applies after decode, so the audio handed to the
aligner matches the product pipeline's input rate and interpolation method.
(For high-rate sources the source-rate audio is linearly decimated directly,
whereas the product first lets WebAudio decode to the context rate; this is a
known, documented approximation for the experiment.)
"""
import json
import sys
import time
import wave

import numpy as np
import soundfile as sf

TARGET_RATE = 16000
BLOCK = 1 << 18


def decode(src: str, dst: str) -> dict:
    t0 = time.time()
    info = sf.info(src)
    sr = int(info.samplerate)
    frames = int(info.frames)
    ratio = sr / TARGET_RATE
    out_len = int(round(frames / ratio)) if frames > 0 else 0
    with sf.SoundFile(src, "r") as f, wave.open(dst, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(TARGET_RATE)
        buf = np.empty(0, dtype=np.float64)
        buf_start = 0
        next_out = 0
        while next_out < out_len:
            data = f.read(BLOCK, dtype="float64", always_2d=True)
            if data.shape[0] == 0:
                break
            mono = data.mean(axis=1)
            if buf.size:
                buf = np.concatenate([buf, mono])
            else:
                buf = mono
            limit = (buf_start + buf.size - 1) / ratio
            hi = min(out_len, int(np.ceil(limit)))
            if hi > next_out:
                idx = np.arange(next_out, hi, dtype=np.float64) * ratio
                i0 = np.floor(idx).astype(np.int64)
                frac = idx - i0
                rel = i0 - buf_start
                vals = buf[rel] * (1.0 - frac) + buf[rel + 1] * frac
                w.writeframes(
                    np.clip(np.rint(vals * 32767.0), -32768, 32767)
                    .astype("<i2")
                    .tobytes()
                )
                next_out = hi
            if next_out < out_len:
                keep_from = int(np.floor(next_out * ratio)) - buf_start
                if keep_from > 0:
                    buf = buf[keep_from:]
                    buf_start += keep_from
            else:
                break
        if next_out < out_len:
            w.writeframes(np.zeros(out_len - next_out, dtype="<i2").tobytes())
    return {
        "source": src,
        "output": dst,
        "sourceRate": sr,
        "sourceChannels": int(info.channels),
        "sourceFrames": frames,
        "sourceSubtype": str(info.subtype),
        "sourceDurationSec": frames / sr if sr else None,
        "targetRate": TARGET_RATE,
        "targetFrames": out_len,
        "targetDurationSec": out_len / TARGET_RATE,
        "decodeMs": round((time.time() - t0) * 1000),
    }


def main() -> None:
    if len(sys.argv) not in (3, 4):
        print(__doc__)
        raise SystemExit(2)
    meta = decode(sys.argv[1], sys.argv[2])
    if len(sys.argv) == 4:
        with open(sys.argv[3], "w", encoding="utf-8") as f:
            json.dump(meta, f, ensure_ascii=False, indent=2)
    print(json.dumps(meta, ensure_ascii=False))


if __name__ == "__main__":
    main()
