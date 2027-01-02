import pino from 'pino';
import pretty from 'pino-pretty';
import { mkdirSync } from 'fs';
import { join } from 'path';

export const isProduction = process.env.NODE_ENV === 'production';

const MODULE_WIDTH = 18;
const useJsonLogs = process.env.LOG_FORMAT === 'json';
const remoteDebugEnabled = Boolean(process.env.DANGEROUSLY_LOG_TO_SERVER_FOR_AI_AUTO_DEBUGGING);

// Single log file name created once at startup
let consolidatedLogFile: string | undefined;

if (remoteDebugEnabled) {
    const logsDir = join(process.cwd(), '.logs');
    try {
        mkdirSync(logsDir, { recursive: true });
        // Create filename once at startup
        const now = new Date();
        const month = String(now.getMonth() + 1).padStart(2, '0');
        const day = String(now.getDate()).padStart(2, '0');
        const hour = String(now.getHours()).padStart(2, '0');
        const min = String(now.getMinutes()).padStart(2, '0');
        const sec = String(now.getSeconds()).padStart(2, '0');
        consolidatedLogFile = join(logsDir, `${month}-${day}-${hour}-${min}-${sec}.log`);
        console.log(`[PINO] Remote debugging logs enabled - writing to ${consolidatedLogFile}`);
    } catch (error) {
        console.error('Failed to create logs directory:', error);
    }
}

// Format time as HH:MM:ss in local time
function formatLocalTime(timestamp?: number) {
    const date = timestamp ? new Date(timestamp) : new Date();
    const hours = String(date.getHours()).padStart(2, '0');
    const mins = String(date.getMinutes()).padStart(2, '0');
    const secs = String(date.getSeconds()).padStart(2, '0');
    return `${hours}:${mins}:${secs}`;
}

// IMPORTANT: do NOT use pino's `transport` option here.
//
// pino transports run the target (pino-pretty, pino/file) in a worker_thread,
// which resolves the module from a real path on disk. happy-server ships as a
// single-file `bun build --compile` binary (see happy-cli `happy server`); inside
// Bun's virtual $bunfs there is no node_modules/pino-pretty for the worker to
// load, so the threaded transport crashes at startup.
//
// Synchronous in-process streams (pino-pretty as a stream + pino.destination,
// composed with pino.multistream) need no worker and no on-disk resolution, so
// they work identically whether bundled or run from source.
//
// LOG_FORMAT=json skips pino-pretty and writes raw single-line JSON to stdout
// for log aggregators (Loki, Datadog, etc.).
const consoleStream = useJsonLogs ? pino.destination(1) : pretty({
    colorize: !isProduction,
    translateTime: false,
    ignore: 'pid,hostname,module,localTime,level,time',
    hideObject: true,
    messageFormat: (log, messageKey) => {
        const module = String(log.module || 'server').slice(0, MODULE_WIDTH).padEnd(MODULE_WIDTH);
        const time = String(log.localTime || formatLocalTime());
        return `${time} ${module}  ${String(log[messageKey] || '')}`;
    },
    errorLikeObjectKeys: ['err', 'error'],
});

// Production console receives only errors and fatals. Summaries use a small
// dedicated logger below so they retain info semantics without admitting all
// info logs. Explicit remote-debug files still receive every level.
const loggerStreams: pino.StreamEntry[] = [{
    level: isProduction ? 'error' : 'debug',
    stream: consoleStream
}];

if (remoteDebugEnabled && consolidatedLogFile) {
    loggerStreams.push({
        level: 'debug',
        stream: pino.destination({ dest: consolidatedLogFile, mkdir: true }),
    });
}

// Shared core options: both loggers add localTime to every entry and emit the
// same timestamp shape. Stream selection (console/file) is layered on top.
const baseOptions = {
    level: isProduction && !remoteDebugEnabled ? 'error' : 'debug',
    formatters: {
        log: (object: any) => {
            // Add localTime to every log entry
            return {
                ...object,
                localTime: formatLocalTime(typeof object.time === 'number' ? object.time : undefined),
            };
        },
    },
    timestamp: () => `,"time":${Date.now()},"localTime":"${formatLocalTime()}"`,
} satisfies pino.LoggerOptions;

// Main server logger with local time formatting
export const logger = pino(baseOptions, pino.multistream(loggerStreams));

// This logger bypasses the production error threshold only for the explicit
// 30-second aggregate emitted by productionLogSummary.
const summaryLogger = pino({ ...baseOptions, level: 'info' }, consoleStream);

// Optional file-only logger for remote logs from CLI/mobile
export const fileConsolidatedLogger = remoteDebugEnabled && consolidatedLogFile ?
    pino(baseOptions, pino.destination({ dest: consolidatedLogFile, mkdir: true })) : undefined;

export function log(src: any, ...args: any[]) {
    if (src && typeof src === 'object' && typeof src.level === 'string') {
        const { level, ...context } = src;
        switch (level) {
            case 'debug': logger.debug(context, ...args); return;
            case 'info': logger.info(context, ...args); return;
            case 'warn': logger.warn(context, ...args); return;
            case 'error': logger.error(context, ...args); return;
            case 'fatal': logger.fatal(context, ...args); return;
        }
    }
    logger.info(src, ...args);
}

export function warn(src: any, ...args: any[]) {
    logger.warn(src, ...args);
}

export function error(src: any, ...args: any[]) {
    logger.error(src, ...args);
}

export function debug(src: any, ...args: any[]) {
    logger.debug(src, ...args);
}

export function summary(src: any, ...args: any[]) {
    summaryLogger.info(src, ...args);
    fileConsolidatedLogger?.info(src, ...args);
}
