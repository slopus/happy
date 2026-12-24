"""The v8 story fixture: one fictional StoryData.swift shared by iOS and Android.

`../fixtures/StoryData.swift` holds every wire record as a JSON literal
(`static let home = #"` ... `"#`, triple-quoted) plus base64 pictures and the chart page.
The records carry absolute times from the day they were written (09:30 in
America/Los_Angeles on 2026-11-05), so a capture on a later day would group
the Feed under an old date. `shift_to` moves every time by whole days, so the
clock reads the same and today's rows stay "Today"; usage resets keep their
weekday ("resets Thu 9:00 AM").
"""
from __future__ import annotations

import base64
import json
import re
from datetime import date, datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

NATIVE = Path(__file__).resolve().parents[1]
FIXTURES = NATIVE.parent / 'fixtures'
STORY = FIXTURES / 'StoryData.swift'

# The morning the records were written for, in the iOS fixture's wall time.
WRITTEN = date(2026, 11, 5)
ZONE = ZoneInfo('America/Los_Angeles')
TIME_KEYS = {'capturedAt', 'createdAt', 'dueAt', 'endedAt', 'firstAt', 'lastAt', 'refreshedAt',
             'scannedAt', 'seenAt', 'since', 'startedAt', 'updatedAt'}
BLOCK = re.compile(r'(    static let (\w+) = #"""\n    )(.*?)(\n    """#)', re.S)


def records(source: Path = STORY) -> dict[str, object]:
    """Every JSON record in StoryData.swift by name (home, feed, video0, ...)."""
    return {name: json.loads(raw) for _, name, raw, _ in BLOCK.findall(source.read_text())}


def chart_html(source: Path = STORY) -> str:
    text = source.read_text()
    match = re.search(r'static let chartHTML = #"""\n(.*?)\n"""#', text, re.S)
    if not match:
        raise SystemExit(f'{source}: no chartHTML block')
    return match.group(1)


def days_until(target: str) -> int:
    """Whole days from the written morning to `target` (today, none or YYYY-MM-DD)."""
    if target == 'none':
        return 0
    day = datetime.now(ZONE).date() if target == 'today' else date.fromisoformat(target)
    return (day - WRITTEN).days


def _moved(ms: int | float, days: int) -> int | float:
    """The same wall-clock time `days` later in the fixture's zone (DST-safe)."""
    local = datetime.fromtimestamp(ms / 1000, ZONE)
    moved = datetime.combine(local.date() + timedelta(days=days), local.timetz().replace(tzinfo=None), ZONE)
    return type(ms)(round(moved.timestamp() * 1000)) if isinstance(ms, int) else moved.timestamp() * 1000


MORNING = datetime(2026, 11, 5, 9, 30, tzinfo=ZONE)


def shift(value, days: int, key: str | None = None):
    """The record with every time moved by `days`; a reset becomes the first one, on its
    written weekday and hour, after the moved morning."""
    if isinstance(value, dict):
        return {k: shift(v, days, k) for k, v in value.items()}
    if isinstance(value, list):
        return [shift(v, days, key) for v in value]
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not days:
        return value
    if key in TIME_KEYS:
        return _moved(value, days)
    if key == 'resetsAt':
        morning = _moved(MORNING.timestamp() * 1000, days)
        weeks = (days // 7) - 1
        while _moved(value, weeks * 7) <= morning:
            weeks += 1
        return _moved(value, weeks * 7)
    return value


# The records whose wall times Android shows, and the keys that hold them (as captured for v8).
ANDROID_WALL_TIMES = {'page': {'startedAt', 'endedAt', 'createdAt'}, 'voicepage': {'startedAt', 'endedAt', 'createdAt'},
                      'feed': {'firstAt', 'lastAt', 'seenAt'}, 'usage': {'resetsAt'}}


def wall_in_utc(value, keys: set[str], key: str | None = None):
    """The record with each Los Angeles wall time under `keys` re-expressed as the same wall
    time in UTC. Android's fixture process runs in UTC, so "9:30 AM" must be 09:30Z there."""
    if isinstance(value, dict):
        return {k: wall_in_utc(v, keys, k) for k, v in value.items()}
    if isinstance(value, list):
        return [wall_in_utc(v, keys, key) for v in value]
    if isinstance(value, bool) or not isinstance(value, (int, float)) or key not in keys:
        return value
    local = datetime.fromtimestamp(value / 1000, ZONE).replace(tzinfo=ZoneInfo('UTC'))
    return type(value)(round(local.timestamp() * 1000))


# Wide chat columns (the iPhone Duo's inner screen) keep the chart phone-sized, so the
# answer, chart, legend and caption share one screen. Phones (< 560 pt) are unchanged.
CHART_RULE = 'svg { display: block; width: 100%; height: auto; overflow: visible; }\n'
WIDE_CHART = (CHART_RULE + "/* Wide chat columns (iPad, the Duo's inner screen): keep the chart phone-sized so the\n"
              "   question, reply, chart and legend share one screen. Phones (< 560 pt) are unchanged. */\n"
              "@media (min-width: 560px) { svg { max-width: 300px; } }\n")


def with_wide_chart(text: str) -> str:
    if WIDE_CHART in text:
        return text
    if text.count(CHART_RULE) != 1:
        raise SystemExit('StoryData chartHTML changed; update WIDE_CHART in story_fixture.py')
    return text.replace(CHART_RULE, WIDE_CHART)


# `--neutral-services`: the same story without anyone's brand, for store pictures that show
# the model picker or the composer. Each service becomes a plan by its kind, sent as the
# server's `group` (the pickers' headings), its models are named for what they are good at,
# and the person's photo becomes an abstract placeholder.
NEUTRAL_SERVICES = {
    'claude': ('coding', 'Coding Plan'),
    'codex': ('team', 'Team Plan'),
    'grok': ('research', 'Research Plan'),
    'antigravity': ('studio', 'Studio Plan'),
}
NEUTRAL_MODELS = {
    'Opus 5.5 1M': 'Deep Work 1M', 'Sonnet 5.5': 'Everyday', 'Haiku 5': 'Quick',
    'GPT-6.1 Terra': 'Builder', 'GPT-6 Astra': 'Reviewer',
    'Grok 4.7': 'Long Read', 'Grok Build': 'Summary',
    'Gemini 3.8 Pro': 'Design', 'Gemini 3.8 Flash': 'Sketch',
}
NEUTRAL_PHOTO = FIXTURES / 'photos/neutral.jpg'
SERVICE_ID = re.compile(r'^(' + '|'.join(NEUTRAL_SERVICES) + r')(?=$|[-/])')


def _neutral(value):
    if isinstance(value, dict):
        out = {_neutral(k): _neutral(v) for k, v in value.items()}
        if value.get('type') in NEUTRAL_SERVICES and 'models' in value:
            ident, name = NEUTRAL_SERVICES[value['type']]
            out['group'] = {'id': ident, 'name': name, 'kind': 'subscription'}
        return out
    if isinstance(value, list):
        return [_neutral(v) for v in value]
    if isinstance(value, str):
        return NEUTRAL_MODELS.get(value) or SERVICE_ID.sub(lambda m: NEUTRAL_SERVICES[m[1]][0], value)
    return value


def with_neutral_services(text: str) -> str:
    """StoryData.swift with the services, models and the photo replaced; everything else as it was."""
    def renamed(match: re.Match) -> str:
        value = _neutral(json.loads(match.group(3)))
        return match.group(1) + json.dumps(value, separators=(',', ':'), ensure_ascii=False) + match.group(4)
    text = BLOCK.sub(renamed, text)
    photo = base64.b64encode(NEUTRAL_PHOTO.read_bytes()).decode()
    text, count = re.subn(r'(static let kirillPhoto = ")[^"]+(")', lambda m: m[1] + photo + m[2], text)
    if count != 1:
        raise SystemExit('StoryData kirillPhoto changed; update with_neutral_services in story_fixture.py')
    return text


def write_story(destination: Path, days: int, wide_chart: bool = False, neutral: bool = False,
                source: Path = STORY) -> None:
    """StoryData.swift moved by `days`; byte-identical to the source when days is 0 and
    wide_chart and neutral are off."""
    text = source.read_text()
    if wide_chart:
        text = with_wide_chart(text)
    if neutral:
        text = with_neutral_services(text)
    if days:
        def moved(match: re.Match) -> str:
            value = shift(json.loads(match.group(3)), days)
            return match.group(1) + json.dumps(value, separators=(',', ':'), ensure_ascii=False) + match.group(4)
        text = BLOCK.sub(moved, text)
    destination.write_text(text)


def check_roundtrip(source: Path = STORY) -> None:
    """Every record must re-encode to its exact bytes, or a shift would change more than times."""
    for _, name, raw, _ in BLOCK.findall(source.read_text()):
        if json.dumps(json.loads(raw), separators=(',', ':'), ensure_ascii=False) != raw:
            raise SystemExit(f'{source}: record {name} does not round-trip through JSON')
