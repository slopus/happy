import * as fs from 'fs';
import * as path from 'path';
import { randomUUID } from 'node:crypto';
import { Client } from 'minio';

const useLocalStorage = !process.env.S3_HOST;
const dataDir = process.env.DATA_DIR || './data';
const localFilesDir = path.join(dataDir, 'files');

// S3 config (only used when S3_HOST is set)
let s3client: any = null;
let s3bucket: string = '';
let s3host: string = '';
let s3public: string = '';

if (!useLocalStorage) {
    const s3Port = process.env.S3_PORT ? parseInt(process.env.S3_PORT, 10) : undefined;
    const s3UseSSL = process.env.S3_USE_SSL ? process.env.S3_USE_SSL === 'true' : true;
    const s3Region = process.env.S3_REGION || 'us-east-1';
    const s3PathStyle = process.env.S3_PATH_STYLE === undefined
        ? undefined
        : process.env.S3_PATH_STYLE === 'true';
    s3client = new Client({
        endPoint: process.env.S3_HOST!,
        port: s3Port,
        useSSL: s3UseSSL,
        accessKey: process.env.S3_ACCESS_KEY!,
        secretKey: process.env.S3_SECRET_KEY!,
        region: s3Region,
        pathStyle: s3PathStyle,
    });
    s3bucket = process.env.S3_BUCKET!;
    s3host = process.env.S3_HOST!;
    s3public = process.env.S3_PUBLIC_URL!;
}

export { s3client, s3bucket, s3host };

export async function loadFiles() {
    if (useLocalStorage) {
        fs.mkdirSync(localFilesDir, { recursive: true });
        return;
    }
    await s3client.bucketExists(s3bucket);
}

export function isPublicFilePath(filePath: string) {
    return filePath === 'public' || filePath.startsWith('public/');
}

export function getPublicUrl(filePath: string, serverUrl?: string) {
    if (!useLocalStorage && isPublicFilePath(filePath)) {
        const baseUrl = serverUrl || process.env.PUBLIC_URL || '';
        return `${baseUrl}/files/${filePath}`;
    }
    if (useLocalStorage) {
        const baseUrl = serverUrl || process.env.PUBLIC_URL || `http://localhost:${process.env.PORT || '3005'}`;
        return `${baseUrl}/files/${filePath}`;
    }
    return `${s3public}/${filePath}`;
}

export function isLocalStorage() {
    return useLocalStorage;
}

export function isObjectStorageConfigured(): boolean {
    return Boolean(
        process.env.S3_HOST
        && process.env.S3_ACCESS_KEY
        && process.env.S3_SECRET_KEY
        && process.env.S3_BUCKET,
    );
}

export function getLocalFilesDir() {
    return localFilesDir;
}

export async function putLocalFile(filePath: string, data: Buffer) {
    const fullPath = path.join(localFilesDir, filePath);
    fs.mkdirSync(path.dirname(fullPath), { recursive: true });
    fs.writeFileSync(fullPath, data);
}

export function readLocalFile(filePath: string): Buffer | null {
    const fullPath = path.join(localFilesDir, filePath);
    return fs.existsSync(fullPath) ? fs.readFileSync(fullPath) : null;
}

export function localFileExists(filePath: string): boolean {
    return fs.existsSync(path.join(localFilesDir, filePath));
}

export async function deleteFilePrefix(prefix: string): Promise<void> {
    if (useLocalStorage) {
        const dir = path.join(localFilesDir, prefix);
        if (fs.existsSync(dir)) {
            fs.rmSync(dir, { recursive: true, force: true });
        }
        return;
    }

    const stream = s3client.listObjects(s3bucket, `${prefix}/`, true);
    const keys: string[] = await new Promise((resolve, reject) => {
        const collected: string[] = [];
        stream.on('data', (obj: { name?: string }) => {
            if (obj.name) collected.push(obj.name);
        });
        stream.on('end', () => resolve(collected));
        stream.on('error', reject);
    });
    if (keys.length > 0) {
        await s3client.removeObjects(s3bucket, keys);
    }
}

export async function deleteFile(filePath: string): Promise<void> {
    if (useLocalStorage) {
        const fullPath = path.join(localFilesDir, filePath);
        if (fs.existsSync(fullPath)) fs.rmSync(fullPath, { force: true });
        return;
    }
    await s3client.removeObject(s3bucket, filePath);
}

export async function copyFile(sourcePath: string, destinationPath: string): Promise<void> {
    if (useLocalStorage) {
        const source = path.join(localFilesDir, sourcePath);
        const destination = path.join(localFilesDir, destinationPath);
        fs.mkdirSync(path.dirname(destination), { recursive: true });
        fs.copyFileSync(source, destination);
        return;
    }
    await s3client.copyObject(s3bucket, destinationPath, `/${s3bucket}/${sourcePath}`);
}

export async function retainedAttachmentExists(filePath: string): Promise<boolean> {
    if (fs.existsSync(path.join(localFilesDir, filePath))) return true;
    if (useLocalStorage) return false;
    try { await s3client.statObject(s3bucket, filePath); return true; }
    catch (error) {
        if (['NoSuchKey', 'NoSuchObject', 'NotFound'].includes((error as { code?: string }).code ?? '')) return false;
        throw error;
    }
}

/** Retain opaque attachment bytes without loading media into server memory.
 * Local publication is atomic and never replaces an already retained object.
 * A local attachment fallback stays local even when S3 is configured. */
export async function copyRetainedAttachment(sourcePath: string, destinationPath: string): Promise<void> {
    if (await retainedAttachmentExists(destinationPath)) return;
    const source = path.join(localFilesDir, sourcePath);
    const destination = path.join(localFilesDir, destinationPath);
    if (useLocalStorage || fs.existsSync(source)) {
        if (fs.existsSync(destination)) return;
        await fs.promises.mkdir(path.dirname(destination), { recursive: true });
        const temporary = `${destination}.${randomUUID()}.tmp`;
        try {
            await fs.promises.copyFile(source, temporary);
            try { await fs.promises.link(temporary, destination); }
            catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
        } finally { await fs.promises.rm(temporary, { force: true }); }
        return;
    }
    await copyFile(sourcePath, destinationPath);
}

/**
 * Delete all attachments for a session.
 * Local: removes the session attachments directory.
 * S3: deletes all objects with prefix "sessions/{sessionId}/attachments/".
 */
export async function deleteSessionAttachments(sessionId: string): Promise<void> {
    const prefix = `sessions/${sessionId}/attachments`;
    await deleteFilePrefix(prefix);
}

export type ImageRef = {
    width: number;
    height: number;
    thumbhash: string;
    path: string;
}
