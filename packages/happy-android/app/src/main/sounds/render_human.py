#!/usr/bin/env python3
"""Renders the sound of a person's message (channels and DMs) into ../res/raw/human.wav.

The recipe is fixed so every platform makes the identical file:
48 kHz, mono, 16 bit, 0.40 s. Two notes, A5 (880.00 Hz) at 0 s and D6
(1174.66 Hz) at 0.085 s, at gains 1.0 and 0.8. Each note at its own time
u >= 0 is

    env(u) * (sin(2 pi f u) + 0.25 * exp(-u / 0.012) * sin(2 pi 4 f u))

where env rises linearly from 0 to 1 over 4 ms and then is
exp(-(u - 0.004) / 0.07). The sum's peak is brought to -6 dBFS (0.5012)
and its last 10 ms fade out linearly.

Run it from anywhere: python3 render_human.py
"""
import math
import os
import struct
import wave

RATE = 48_000
SECONDS = 0.40
NOTES = ((880.00, 0.0, 1.0), (1174.66, 0.085, 0.8))
ATTACK = 0.004
DECAY = 0.07
PEAK = 0.5012
FADE = 0.010


def note(frequency: float, u: float) -> float:
    if u < 0:
        return 0.0
    envelope = u / ATTACK if u < ATTACK else math.exp(-(u - ATTACK) / DECAY)
    tone = math.sin(2 * math.pi * frequency * u)
    overtone = 0.25 * math.exp(-u / 0.012) * math.sin(2 * math.pi * 4 * frequency * u)
    return envelope * (tone + overtone)


def render() -> list:
    count = round(RATE * SECONDS)
    samples = [sum(gain * note(frequency, i / RATE - start) for frequency, start, gain in NOTES) for i in range(count)]
    peak = max(abs(value) for value in samples)
    samples = [value * PEAK / peak for value in samples]
    fade = round(RATE * FADE)
    for i in range(fade):
        samples[count - fade + i] *= (fade - i) / fade
    return samples


def main() -> None:
    target = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "res", "raw", "human.wav")
    frames = b"".join(struct.pack("<h", round(value * 32767)) for value in render())
    with wave.open(target, "wb") as out:
        out.setnchannels(1)
        out.setsampwidth(2)
        out.setframerate(RATE)
        out.writeframes(frames)
    print(os.path.normpath(target), len(frames) // 2, "samples")


if __name__ == "__main__":
    main()
