import * as React from 'react';
import { HTML_RENDER_MAX_PAGE_BYTES } from '@slopus/happy-wire';
import { sync } from '@/sync/sync';
import { downloadEncryptedAttachment } from '@/sync/apiAttachments';
import { decryptBlob } from '@/encryption/blob';
import {
  attachmentCacheGeneration,
  captureAttachmentContext,
  subscribeAttachmentCache,
  type AttachmentContext,
} from '@/sync/attachmentCacheContext';

const MAX_CACHE_ENTRIES = 30;
// Bounded ciphertext overhead for NaCl secretbox (nonce + MAC + framing).
const ENCRYPTION_OVERHEAD_BYTES = 4096;
const htmlCache = new Map<string, string>();
const inFlight = new Map<string, { controller: AbortController; promise: Promise<string | null> }>();

subscribeAttachmentCache(() => {
  htmlCache.clear();
  for (const entry of inFlight.values()) {
    entry.controller.abort();
  }
  inFlight.clear();
});

function rememberHtml(cacheKey: string, html: string) {
  if (htmlCache.has(cacheKey)) htmlCache.delete(cacheKey);
  htmlCache.set(cacheKey, html);
  while (htmlCache.size > MAX_CACHE_ENTRIES) {
    const oldest = htmlCache.keys().next().value;
    if (oldest === undefined) break;
    htmlCache.delete(oldest);
  }
}

/** Pre-populate the decrypted HTML cache (used by dev demo routes and tests). */
export function primeHtmlRenderDocumentCache(sessionId: string, ref: string, html: string): void {
  const generation = attachmentCacheGeneration();
  rememberHtml(`${generation}:${sessionId}:${ref}`, html);
}

async function fetchAndDecryptHtml(
  sessionId: string,
  ref: string,
  encrypted: boolean,
  expectedSize: number | undefined,
  context: AttachmentContext,
  signal: AbortSignal,
): Promise<string | null> {
  const credentials = sync.getCredentials();
  if (!credentials || credentials.token !== context.token || !context.isCurrent()) {
    return null;
  }

  const maxPlainBytes =
    expectedSize !== undefined && Number.isFinite(expectedSize) && expectedSize >= 0
      ? Math.min(HTML_RENDER_MAX_PAGE_BYTES, expectedSize)
      : HTML_RENDER_MAX_PAGE_BYTES;
  const maxDownloadBytes = maxPlainBytes + (encrypted ? ENCRYPTION_OVERHEAD_BYTES : 0);

  let raw: Uint8Array;
  try {
    raw = await downloadEncryptedAttachment(credentials, sessionId, ref, {
      maxBytes: maxDownloadBytes,
      timeoutMs: 30_000,
      signal,
    });
  } catch {
    return null;
  }

  if (signal.aborted) return null;

  let plainBytes = raw;
  if (encrypted) {
    const blobKey = sync.encryption.getSessionBlobKey(sessionId);
    if (!blobKey || blobKey.length !== 32) {
      return null;
    }
    const decrypted = decryptBlob(raw, blobKey);
    if (!decrypted) {
      return null;
    }
    plainBytes = decrypted;
  }

  if (plainBytes.byteLength > HTML_RENDER_MAX_PAGE_BYTES) {
    return null;
  }
  if (expectedSize !== undefined && plainBytes.byteLength !== expectedSize) {
    return null;
  }

  await context.assertCurrent();
  if (signal.aborted || sync.getCredentials()?.token !== context.token) return null;
  return new TextDecoder('utf-8').decode(plainBytes);
}

export type HtmlRenderDocumentState =
  | { status: 'loading' }
  | { status: 'ready'; html: string }
  | { status: 'error' };

export function useHtmlRenderDocument(
  sessionId: string | undefined,
  ref: string | undefined,
  encrypted: boolean = true,
  retryNonce: number = 0,
  expectedSize?: number,
): HtmlRenderDocumentState {
  const generation = React.useSyncExternalStore(
    subscribeAttachmentCache,
    attachmentCacheGeneration,
    attachmentCacheGeneration,
  );
  const cacheKey = sessionId && ref ? `${generation}:${sessionId}:${ref}` : null;
  const cached = cacheKey ? htmlCache.get(cacheKey) : undefined;

  const [state, setState] = React.useState<{ key: string | null; value: HtmlRenderDocumentState }>(() => ({
    key: cacheKey,
    value: cached !== undefined ? { status: 'ready', html: cached } : { status: 'loading' },
  }));

  React.useEffect(() => {
    if (!sessionId || !ref || !cacheKey) {
      setState({ key: cacheKey, value: { status: 'error' } });
      return;
    }

    const hit = htmlCache.get(cacheKey);
    if (hit !== undefined && retryNonce === 0) {
      setState({ key: cacheKey, value: { status: 'ready', html: hit } });
      return;
    }

    if (retryNonce > 0) {
      htmlCache.delete(cacheKey);
      const stale = inFlight.get(cacheKey);
      if (stale) {
        stale.controller.abort();
        inFlight.delete(cacheKey);
      }
    }

    const credentials = sync.getCredentials();
    if (!credentials) {
      setState({ key: cacheKey, value: { status: 'error' } });
      return;
    }

    let cancelled = false;
    setState({ key: cacheKey, value: { status: 'loading' } });

    const context = captureAttachmentContext(credentials, sessionId);
    let entry = inFlight.get(cacheKey);
    if (!entry) {
      const controller = new AbortController();
      const promise = fetchAndDecryptHtml(sessionId, ref, encrypted, expectedSize, context, controller.signal).finally(() => {
        if (inFlight.get(cacheKey)?.promise === promise) {
          inFlight.delete(cacheKey);
        }
      });
      entry = { controller, promise };
      inFlight.set(cacheKey, entry);
    }

    void entry.promise.then((html) => {
      if (cancelled) return;
      if (html !== null) {
        rememberHtml(cacheKey, html);
        setState({ key: cacheKey, value: { status: 'ready', html } });
      } else {
        setState({ key: cacheKey, value: { status: 'error' } });
      }
    });

    return () => {
      cancelled = true;
    };
  }, [sessionId, ref, encrypted, expectedSize, cacheKey, retryNonce]);

  if (cached !== undefined && state.key === cacheKey && state.value.status !== 'ready') {
    return { status: 'ready', html: cached };
  }
  return state.key === cacheKey ? state.value : cached !== undefined ? { status: 'ready', html: cached } : { status: 'loading' };
}
