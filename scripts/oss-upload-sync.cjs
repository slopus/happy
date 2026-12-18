// Upload only objects that are absent from an immutable OSS prefix. A matching
// size alone is insufficient: a retried build can produce different bytes.
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { gzipSync } = require('node:zlib');
const { execFileSync } = require('node:child_process');

const aliyunBin = process.env.ALIYUN_BIN || 'aliyun';
const endpoint = process.env.OSS_UPLOAD_ENDPOINT || 'https://oss-cn-hangzhou.aliyuncs.com';
const addressingStyle = process.env.OSS_ADDRESSING_STYLE || 'virtual';
const multipartThreshold = 8 * 1024 * 1024;
const multipartPartSize = 1024 * 1024;

function aliyun(args, inherit = false) {
  return execFileSync(aliyunBin, args, {
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
    stdio: inherit ? 'inherit' : ['ignore', 'pipe', 'pipe'],
  });
}

function listObjects(bucket, prefix) {
  const objects = new Map();
  let continuationToken;
  do {
    const args = [
      'ossutil', 'api', 'list-objects-v2', '--bucket', bucket,
      '--prefix', prefix, '--max-keys', '1000', '--output-format', 'json',
      '--endpoint', endpoint, '--addressing-style', addressingStyle,
    ];
    if (continuationToken) args.push('--continuation-token', continuationToken);
    const page = JSON.parse(aliyun(args));
    const contents = page.Contents ? [].concat(page.Contents) : [];
    for (const object of contents) objects.set(object.Key, object);
    // ossutil renders the OSS XML boolean as a string ("false" is truthy).
    const isTruncated = page.IsTruncated === true || page.IsTruncated === 'true';
    continuationToken = isTruncated ? page.NextContinuationToken : undefined;
    if (isTruncated && !continuationToken) {
      throw new Error(`OSS listing ${prefix} is truncated without a continuation token`);
    }
  } while (continuationToken);
  return objects;
}

function localFiles(directory) {
  const files = [];
  function visit(current) {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const fullPath = path.join(current, entry.name);
      if (entry.isDirectory()) visit(fullPath);
      else if (entry.isFile()) files.push(fullPath);
      else throw new Error(`Unsupported export entry: ${fullPath}`);
    }
  }
  visit(directory);
  return files;
}

function fileChecksums(bytes) {
  const md5 = crypto.createHash('md5').update(bytes).digest('hex');
  if (bytes.length <= multipartThreshold) return { md5 };
  // OSS 的分片 ETag 是各分片大写 MD5 文本拼接后的 MD5，加上分片数量。
  const parts = [];
  for (let offset = 0; offset < bytes.length; offset += multipartPartSize) {
    parts.push(crypto.createHash('md5').update(bytes.subarray(offset, offset + multipartPartSize)).digest('hex').toUpperCase());
  }
  const multipartETag = crypto.createHash('md5').update(parts.join('')).digest('hex') + '-' + parts.length;
  return { md5, multipartETag };
}

// Keep the original key and dist intact. Compare the exact bytes OSS stores,
// including when considering a copy from a prior, uncompressed Web release.
function describeFile(source, filePath, options) {
  const relativePath = path.relative(source, filePath).split(path.sep).join('/');
  const raw = fs.readFileSync(filePath);
  const gzipType = options.gzipWebAssets && (/\.[cm]?js$/i.test(relativePath) ? 'application/javascript'
    : /\.css$/i.test(relativePath) ? 'text/css' : undefined);
  const bytes = gzipType ? gzipSync(raw) : raw;
  return {
    path: filePath, relativePath, size: bytes.length, ...fileChecksums(bytes),
    gzipType, compressed: gzipType ? bytes : undefined,
  };
}

function matches(object, file) {
  const etag = String(object?.ETag || '').replace(/^"|"$/g, '').toLowerCase();
  return object && Number(object.Size) === file.size &&
    (etag === file.md5 || etag === file.multipartETag);
}

function previousWebRelease(bucket, prefix) {
  const markerKey = 'web/current/.paws-release-revision';
  const marker = listObjects(bucket, markerKey).get(markerKey);
  if (!marker) return;
  // This is only a reuse hint, never an activation decision. Failed prior
  // releases are safe sources too: every selected object's bytes are checked.
  if (Number(marker.Size) > 128) return;
  const revision = aliyun(['ossutil', 'cat', `oss://${bucket}/${markerKey}`, '--head', '128',
    '--endpoint', endpoint, '--addressing-style', addressingStyle]).trim();
  if (!/^[a-f0-9]{40}$/.test(revision)) return;
  const candidate = `web/releases/${revision}/`;
  return candidate !== prefix ? candidate : undefined;
}

function copySelectedObjects(bucket, sourcePrefix, destinationPrefix, files) {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'paws-oss-reuse-'));
  try {
    if (files.some(file => /[\r\n]/.test(file.relativePath))) {
      throw new Error('OSS copy list cannot represent newline-containing paths');
    }
    const selection = path.join(temporary, 'files.txt');
    fs.writeFileSync(selection, files.map(file => file.relativePath).join('\n') + '\n');
    aliyun(['ossutil', 'cp', '-r', `oss://${bucket}/${sourcePrefix}`, `oss://${bucket}/${destinationPrefix}`,
      '--files-from-raw', selection, '--copy-props', 'metadata', '--job', '4',
      '--force', '--bigfile-threshold', '8Mi', '--part-size', '1Mi', '--parallel', '4',
      '--endpoint', endpoint, '--addressing-style', addressingStyle], true);
  } finally {
    fs.rmSync(temporary, { recursive: true, force: true });
  }
}

function syncDirectory(sourceDirectory, bucket, prefix, options = {}) {
  if (!prefix.endsWith('/')) throw new Error(`OSS prefix must end with /: ${prefix}`);
  const source = path.resolve(sourceDirectory);
  const files = localFiles(source).map((filePath) => {
    const file = describeFile(source, filePath, options);
    return { ...file, key: prefix + file.relativePath };
  });
  const existing = listObjects(bucket, prefix);
  let missing = [];
  let copied = [];
  let reusedBytes = 0;
  for (const file of files) {
    const remote = existing.get(file.key);
    if (matches(remote, file)) {
      reusedBytes += file.size;
    } else if (remote) {
      throw new Error(`Immutable OSS object differs from local content: ${file.key}`);
    } else {
      missing.push(file);
    }
  }

  if (missing.length && options.reusePreviousWebRelease) {
    if (!/^web\/releases\/[a-f0-9]{40}\/$/.test(prefix)) {
      throw new Error('Previous-release reuse requires an immutable Web release prefix');
    }
    const sourcePrefix = previousWebRelease(bucket, prefix);
    if (sourcePrefix) {
      const candidates = listObjects(bucket, sourcePrefix);
      copied = missing.filter(file => matches(candidates.get(sourcePrefix + file.relativePath), file));
      if (copied.length) {
        copySelectedObjects(bucket, sourcePrefix, prefix, copied);
        const copiedPaths = new Set(copied.map(file => file.relativePath));
        missing = missing.filter(file => !copiedPaths.has(file.relativePath));
      }
    }
  }

  // ossutil applies the same HTTP properties to every object in a batch.
  const batches = new Map();
  for (const file of missing) {
    if (!batches.has(file.gzipType)) batches.set(file.gzipType, []);
    batches.get(file.gzipType).push(file);
  }
  for (const [gzipType, batch] of batches) {
    const staging = fs.mkdtempSync(path.join(os.tmpdir(), 'paws-oss-upload-'));
    try {
      for (const file of batch) {
        const stagedPath = path.join(staging, file.relativePath);
        fs.mkdirSync(path.dirname(stagedPath), { recursive: true });
        if (file.compressed) fs.writeFileSync(stagedPath, file.compressed);
        else fs.copyFileSync(file.path, stagedPath);
      }
      const args = [
        'ossutil', 'cp', '-r', `${staging}/`, `oss://${bucket}/${prefix}`,
        '--force', '--bigfile-threshold', '8Mi', '--part-size', '1Mi', '--parallel', '4',
        '--endpoint', endpoint, '--addressing-style', addressingStyle,
      ];
      if (options.cacheControl) args.push('--cache-control', options.cacheControl);
      if (gzipType) args.push('--content-type', gzipType, '--content-encoding', 'gzip');
      else if (options.contentType) args.push('--content-type', options.contentType);
      aliyun(args, true);
    } finally {
      fs.rmSync(staging, { recursive: true, force: true });
    }
  }

  const uploaded = listObjects(bucket, prefix);
  const verifiedObjects = {};
  for (const file of files) {
    const remote = uploaded.get(file.key);
    if (!matches(remote, file)) {
      throw new Error(`OSS object failed checksum verification: ${file.key}`);
    }
    verifiedObjects[file.key] = {
      size: Number(remote.Size),
      etag: String(remote.ETag || '').replace(/^"|"$/g, '').toLowerCase(),
    };
  }
  const uploadedBytes = missing.reduce((sum, file) => sum + file.size, 0);
  const copiedBytes = copied.reduce((sum, file) => sum + file.size, 0);
  const reusedFiles = files.length - missing.length - copied.length;
  console.log(`OSS sync ${prefix}: ${missing.length} uploaded (${uploadedBytes} B), ${copied.length} copied inside OSS (${copiedBytes} B), ${reusedFiles} reused (${reusedBytes} B)`);
  return { uploadedFiles: missing.length, uploadedBytes, copiedFiles: copied.length, copiedBytes, reusedFiles, reusedBytes, verifiedObjects };
}

if (require.main === module) {
  const [source, bucket, prefix, cacheControl, reuse] = process.argv.slice(2);
  if (!source || !bucket || !prefix) {
    console.error('Usage: node scripts/oss-upload-sync.cjs <source-directory> <bucket> <prefix> [cache-control] [--reuse-previous-web-release]');
    process.exit(2);
  }
  try {
    if (reuse && reuse !== '--reuse-previous-web-release') throw new Error(`Unknown option: ${reuse}`);
    syncDirectory(source, bucket, prefix, { cacheControl, reusePreviousWebRelease: !!reuse });
  } catch (error) {
    console.error(error.stderr ? error.stderr.toString() : error.message);
    process.exit(1);
  }
}

/** Compare one paginated listing locally instead of asking recursive cp to
 * check every remote object. The release source was verified by syncDirectory.
 * Existing public aliases may change, but no old asset is removed.
 */
function syncPublicDirectory(sourceDirectory, bucket, sourcePrefix, destinationPrefix, options = {}) {
  const startedAt = Date.now();
  if (![sourcePrefix, destinationPrefix].every(prefix => prefix.endsWith('/'))) {
    throw new Error('OSS prefixes must end with /');
  }
  const source = path.resolve(sourceDirectory);
  const files = localFiles(source).map(filePath => describeFile(source, filePath, options));
  const existing = listObjects(bucket, destinationPrefix);
  const changed = files.filter(file => !matches(existing.get(destinationPrefix + file.relativePath), file));
  if (changed.length) {
    const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'paws-oss-copy-'));
    try {
      if (changed.some(file => /[\r\n]/.test(file.relativePath))) {
        throw new Error('OSS copy list cannot represent newline-containing paths');
      }
      const selection = path.join(temporary, 'files.txt');
      fs.writeFileSync(selection, changed.map(file => file.relativePath).join('\n') + '\n');
      aliyun(['ossutil', 'cp', '-r', `oss://${bucket}/${sourcePrefix}`, `oss://${bucket}/${destinationPrefix}`,
        '--files-from-raw', selection, '--copy-props', 'metadata', '--job', '4',
        '--force', '--endpoint', endpoint, '--addressing-style', addressingStyle], true);
      // OSS-to-OSS cp can omit explicitly supplied properties. Set them after
      // copying only changed objects; unchanged assets retain their properties.
      if (options.contentType) {
        for (const file of changed) {
          aliyun(['ossutil', 'set-props', `oss://${bucket}/${destinationPrefix}${file.relativePath}`,
            '--content-type', options.contentType, '--cache-control', options.cacheControl,
            '--metadata-directive', 'update', '--force', '--endpoint', endpoint,
            '--addressing-style', addressingStyle], true);
        }
      }
    } finally {
      fs.rmSync(temporary, { recursive: true, force: true });
    }
  }
  // No writes means the first listing already proves the expected checksums.
  const verified = changed.length ? listObjects(bucket, destinationPrefix) : existing;
  for (const file of files) {
    if (!matches(verified.get(destinationPrefix + file.relativePath), file)) {
      throw new Error(`OSS public object failed checksum verification: ${destinationPrefix}${file.relativePath}`);
    }
  }
  console.log(`OSS public sync ${destinationPrefix}: ${changed.length} copied, ${files.length - changed.length} reused (${Date.now() - startedAt} ms)`);
  return { copiedFiles: changed.length, reusedFiles: files.length - changed.length };
}

module.exports = { syncDirectory, syncPublicDirectory, listObjects, fileChecksums, matches };
