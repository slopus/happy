export function tomorrowMorning(now: number): number {
    const date = new Date(now);
    return new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1, 9).getTime();
}

const pad = (n: number) => String(n).padStart(2, '0');

export function localDateTime(time: number): string {
    const date = new Date(time);
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function parseLocalDateTime(value: string): number | undefined {
    const time = new Date(value).getTime();
    // Reject normalization of impossible dates and local daylight-saving gaps.
    return Number.isFinite(time) && localDateTime(time) === value ? time : undefined;
}

export function wakeLabel(time: number, now = Date.now()): string {
    const date = new Date(time);
    const today = new Date(now);
    const clock = `${pad(date.getHours())}:${pad(date.getMinutes())}`;
    if (today.toDateString() === date.toDateString()) return clock;
    const year = today.getFullYear() === date.getFullYear() ? '' : `${date.getFullYear()}/`;
    return `${year}${date.getMonth() + 1}/${date.getDate()} ${clock}`;
}
