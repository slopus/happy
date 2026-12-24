#!/usr/bin/env python3
"""Renders human.caf, the sound of another person's message in a channel or
DM: two sine notes rising a fourth, A5 then D6 85 ms later, each with a
quick bright overtone, 0.40 s in all at -6 dBFS. Messaging pushes name it
(`"sound": "human.caf"`) and the app plays it in the foreground.

    python3 App/Sounds/render_human.py   # from packages/happy-ios, on a Mac

Writes a 48 kHz mono 16-bit WAV beside this script, converts it with
`afconvert -f caff -d LEI16` to human.caf, and removes the WAV.
"""
import math
import os
import struct
import subprocess
import wave

RATE = 48_000
SECONDS = 0.40
NOTES = [(880.00, 0.0, 1.0), (1174.66, 0.085, 0.8)]  # frequency, start, gain
ATTACK = 0.004
DECAY = 0.07
OVERTONE = 0.25
OVERTONE_DECAY = 0.012
PEAK = 0.5012  # -6 dBFS
FADE = 0.010


def envelope(u):
    if u < ATTACK:
        return u / ATTACK
    return math.exp(-(u - ATTACK) / DECAY)


def note(f, u):
    return envelope(u) * (math.sin(2 * math.pi * f * u) + OVERTONE * math.exp(-u / OVERTONE_DECAY) * math.sin(2 * math.pi * 4 * f * u))


def samples():
    count = round(RATE * SECONDS)
    values = []
    for i in range(count):
        t = i / RATE
        values.append(sum(gain * note(f, t - start) for f, start, gain in NOTES if t >= start))
    scale = PEAK / max(abs(v) for v in values)
    fade = round(RATE * FADE)
    out = []
    for i, v in enumerate(values):
        left = count - 1 - i
        ramp = min(1.0, left / fade) if left < fade else 1.0
        out.append(v * scale * ramp)
    return out


def main():
    here = os.path.dirname(os.path.abspath(__file__))
    wav = os.path.join(here, "human.wav")
    caf = os.path.join(here, "human.caf")
    with wave.open(wav, "wb") as f:
        f.setnchannels(1)
        f.setsampwidth(2)
        f.setframerate(RATE)
        f.writeframes(b"".join(struct.pack("<h", round(s * 32767)) for s in samples()))
    subprocess.run(["afconvert", "-f", "caff", "-d", "LEI16", wav, caf], check=True)
    os.remove(wav)


if __name__ == "__main__":
    main()
