"""Measure a light-theme Paws drawer transition offline (API 36, 1080x2400).

Usage: python3 measure-android-drawer.py run1.mp4 [run2.mp4 ...]
Record with Android screenrecord --size 720x1600. Beside each original MP4
put a .events JSON file with menu0 and pick0 (ACTION_DOWN, uptimeMillis).
Keep recording for at least 550 ms after the final page settles. Group only
like-for-like runs and verify the target session and errors separately.
"""

import argparse
import json
import struct
import subprocess
from pathlib import Path


def timestamps(video, pick):
    # Encoded video PTS alone has no common origin with MotionEvent timestamps.
    raw = video.read_bytes()
    marker = b"#VV1NSC0PET1ME2#"
    if raw.count(marker) != 1:
        raise ValueError("Expected one original screenrecord Winscope time track")
    offset = raw.index(marker) + 28
    count, = struct.unpack_from("<I", raw, offset)
    if count > (len(raw) - offset - 4) // 8:
        raise ValueError("Truncated frame timestamps")
    times = struct.unpack_from(f"<{count}Q", raw, offset + 4)
    if not times or any(b <= a for a, b in zip(times, times[1:])):
        raise ValueError("Missing or non-monotonic frame times")
    return [round(ns / 1_000_000 - pick) for ns in times]


def frames(video, width, height, times):
    data = subprocess.check_output([
        "ffmpeg", "-v", "error", "-threads", "2", "-i", str(video.resolve()),
        "-vf", f"scale={width}:{height},format=gray", "-fps_mode", "passthrough",
        # Preserve short frame intervals. Wall time still comes from Winscope.
        "-enc_time_base", "1:1000000", "-f", "rawvideo", "-",
    ])
    size = width * height
    if len(data) != len(times) * size:
        raise ValueError("Decoded frame count differs from screenrecord timestamps")
    buf = memoryview(data)
    return [buf[i:i + size] for i in range(0, len(data), size)]


def mask(frame, x, y, width, height, threshold):
    return {i for row in range(y, y + height)
            for i in range(216 * row + x, 216 * row + x + width) if frame[i] < threshold}


def dice(a, b):
    return 2 * len(a & b) / max(1, len(a) + len(b))


def measure(video):
    events = json.loads(video.with_suffix(".events").read_text())
    if events.get("result", "ok") != "ok":
        raise ValueError("Target not confirmed by the input driver")
    pick = int(events["pick0"])
    choose = pick - int(events["menu0"])
    ts = timestamps(video, pick)
    if choose <= 0 or not ts[0] <= -choose < 0 < ts[-1]:
        raise ValueError("Touch events outside recording or from another clock")

    # Keep the existing composer/edge detector separate from text stability.
    edge = ready = None
    blank = 0
    for t, frame in zip(ts, frames(video, 108, 240, ts)):
        if ready is not None and t > ready + 500:
            break
        if t < 0 or sum(frame[50 * 108 + 106:205 * 108:108]) < 155 * 206:
            continue
        if edge is None:
            edge = t
        ink = sum(c < 158 for y in range(32, 169) for c in frame[108 * y + 5:108 * y + 103])
        line = sum(c < 166 for y in range(208, 229) for c in frame[108 * y + 5:108 * y + 90])
        if ink < 60:
            blank += 1
        if ready is None and ink >= 60 and line >= 9 and 236 <= frame[210 * 108 + 53] <= 248:
            ready = t
    if ready is None:
        raise ValueError("No conversation and composer detected")

    images = frames(video, 216, 480, ts)
    # Top navigation labels are outside the tapped row and its pressed state.
    def labels(i):
        return mask(images[i], 42, 78, 148, 100, 148)

    at = max(i for i, t in enumerate(ts) if t <= 0)
    before = labels(at)
    if len(before) <= 180:
        raise ValueError("No reference drawer labels")
    onset = None
    for i in range(at + 1, len(ts)):
        if ts[i] > edge + 120:
            break
        if round(dice(before, labels(i)), 3) >= .70:
            onset = None
        elif onset is None:
            onset = ts[i]
    if onset is None:
        raise ValueError("No persistent drawer movement detected")

    def body(i):
        return mask(images[i], 10, 64, 196, 274, 158)

    end = body(-1)
    if len(end) < 240:
        raise ValueError("Insufficient text in final frame")
    scores = [(t, round(dice(body(i), end), 3)) for i, t in enumerate(ts) if t >= ready]
    stable = next((t for (t, a), (_, b) in zip(scores, scores[1:]) if min(a, b) >= .85), None)
    if stable is None or ts[-1] < stable + 550:
        raise ValueError("No confirmed stable text or recording ended too early")
    return dict(menuToPick=choose, pickToMotion=onset, menuToMotion=choose + onset,
                pickToReady=ready, pickToStable=stable, motionToStable=stable - onset,
                menuToStable=choose + stable, bodyBlankFrames=blank,
                laterDisplacementFrames=sum(s < .70 for t, s in scores if stable <= t <= stable + 550))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("videos", nargs="+", type=Path)
    for video in parser.parse_args().videos:
        print(json.dumps({"run": video.stem, **measure(video)}))
