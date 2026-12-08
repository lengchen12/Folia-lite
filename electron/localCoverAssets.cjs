const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const { pathToFileURL } = require('url');

// electron/localCoverAssets.cjs
// Stores content-addressed local covers and exposes them through a validated streaming protocol.

const ASSET_ID_PATTERN = /^sha256:([0-9a-f]{64})$/;
const THUMBNAIL_SIZES = new Set([256, 512, 1024]);
// The card wall asks for 256 and the library list for 512; both are worth preparing once a cover lands.
const WARM_THUMBNAIL_SIZES = [256, 512];
const ALLOWED_MIME_TYPES = new Set([
  'image/avif',
  'image/bmp',
  'image/gif',
  'image/heic',
  'image/jpeg',
  'image/png',
  'image/webp',
]);
// An ISO-BMFF `ftyp` box carries its major brand at offset 8, so 16 bytes are enough for every header.
const MIME_SNIFF_BYTES = 16;
const HEIF_BRANDS = new Set(['heic', 'heix', 'hevc', 'hevx']);

function parseAssetId(value) {
  if (typeof value !== 'string') return null;
  const match = ASSET_ID_PATTERN.exec(value);
  return match ? { assetId: value, digest: match[1] } : null;
}

function getAssetPaths(directory, assetId) {
  const parsed = parseAssetId(assetId);
  if (!parsed) return null;
  return {
    dataPath: path.join(directory, `${parsed.digest}.bin`),
    // Kept only so legacy sidecars can be cleaned up; reads no longer require this file.
    metaPath: path.join(directory, `${parsed.digest}.json`),
  };
}

function parseThumbnailSize(requestUrl) {
  const value = Number(requestUrl.searchParams.get('size'));
  return Number.isInteger(value) && THUMBNAIL_SIZES.has(value) ? value : null;
}

function normalizeMimeType(value) {
  return typeof value === 'string' && ALLOWED_MIME_TYPES.has(value.toLowerCase())
    ? value.toLowerCase()
    : null;
}

// File names no longer carry a MIME type, so every read trusts the bytes instead of a sidecar.
function sniffMimeType(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 2) return null;
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (bytes.length >= 8
    && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
    && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) {
    return 'image/png';
  }
  if (bytes.length >= 6 && bytes.toString('latin1', 0, 4) === 'GIF8') {
    return 'image/gif';
  }
  if (bytes.length >= 12
    && bytes.toString('latin1', 0, 4) === 'RIFF'
    && bytes.toString('latin1', 8, 12) === 'WEBP') {
    return 'image/webp';
  }
  if (bytes.length >= 12 && bytes.toString('latin1', 4, 8) === 'ftyp') {
    const brand = bytes.toString('latin1', 8, 12);
    if (brand === 'avif' || brand === 'avis') return 'image/avif';
    if (HEIF_BRANDS.has(brand)) return 'image/heic';
  }
  if (bytes[0] === 0x42 && bytes[1] === 0x4d) {
    return 'image/bmp';
  }
  return null;
}

function getLocalCoverAssetDirectory(userDataDirectory) {
  return path.join(userDataDirectory, 'local-cover-assets');
}

// Deletes descriptors left by the pre-sniffing layout. Safe to repeat on every startup.
async function removeLegacyCoverDescriptors(directory) {
  let entries;
  try {
    entries = await fsp.readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (error?.code === 'ENOENT') return 0;
    throw error;
  }
  let removed = 0;
  await Promise.all(entries.map(async (entry) => {
    if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.json')) return;
    try {
      await fsp.rm(path.join(directory, entry.name), { force: true });
    } catch (error) {
      // Losing a race with another cleanup is fine; surface anything that actually failed.
      if (error?.code !== 'ENOENT') throw error;
    }
    removed += 1;
  }));
  return removed;
}

function createLocalCoverAssetStore({ getDirectory, createThumbnail, resolveArtistPhoto }) {
  const thumbnailJobs = new Map();
  const thumbnailQueue = [];
  let activeThumbnailJobs = 0;
  // Generating a variant costs 15-40 ms of native decode; two at a time left a wall of sixty cards
  // waiting twenty seconds behind the queue. Six keeps the CPU polite and the wall populated.
  const MAX_CONCURRENT_THUMBNAIL_JOBS = 6;
  // Warm work is fire-and-forget for the caller, so it gets its own serial worker and asset-level dedupe.
  const warmJobs = new Map();
  const warmQueue = [];
  let warmWorkerRunning = false;
  // A failed warm must not be retried on every rescan; one attempt per asset and size per process is enough.
  const warmFailures = new Set();

  // Bounds expensive native image decodes while pending protocol requests remain asynchronous.
  const scheduleThumbnailJob = (task) => new Promise((resolve, reject) => {
    const run = async () => {
      activeThumbnailJobs += 1;
      try {
        resolve(await task());
      } catch (error) {
        reject(error);
      } finally {
        activeThumbnailJobs -= 1;
        thumbnailQueue.shift()?.();
      }
    };
    if (activeThumbnailJobs < MAX_CONCURRENT_THUMBNAIL_JOBS) void run();
    else thumbnailQueue.push(() => void run());
  });

  // A leftover sidecar belongs to the previous layout: ignore its contents and drop it while here.
  const discardLegacyDescriptor = async (metaPath) => {
    await fsp.rm(metaPath, { force: true }).catch(() => undefined);
  };

  const readMimeType = async (dataPath) => {
    const handle = await fsp.open(dataPath, 'r');
    try {
      const bytes = Buffer.alloc(MIME_SNIFF_BYTES);
      const { bytesRead } = await handle.read(bytes, 0, MIME_SNIFF_BYTES, 0);
      return sniffMimeType(bytes.subarray(0, bytesRead));
    } finally {
      await handle.close();
    }
  };

  const readDescriptor = async (assetId) => {
    const directory = getDirectory();
    const paths = getAssetPaths(directory, assetId);
    if (!paths) return null;
    try {
      const stat = await fsp.stat(paths.dataPath);
      if (!stat.isFile() || stat.size <= 0) return null;
      const mimeType = await readMimeType(paths.dataPath);
      if (!mimeType) return null;
      await discardLegacyDescriptor(paths.metaPath);
      return { id: assetId, mimeType, size: stat.size, dataPath: paths.dataPath };
    } catch {
      return null;
    }
  };

  const has = async (assetId) => Boolean(await readDescriptor(assetId));

  // Lazily creates a bounded derivative while coalescing duplicate protocol requests.
  const getOrCreateThumbnail = async (descriptor, requestedSize) => {
    if (typeof createThumbnail !== 'function') return null;
    const thumbnailPath = `${descriptor.dataPath}.${requestedSize}.jpg`;
    try {
      const stat = await fsp.stat(thumbnailPath);
      if (stat.isFile() && stat.size > 0) {
        return { dataPath: thumbnailPath, mimeType: 'image/jpeg', size: stat.size };
      }
    } catch {
      // Continue with lazy generation.
    }

    const jobKey = `${descriptor.id}:${requestedSize}`;
    const existingJob = thumbnailJobs.get(jobKey);
    if (existingJob) return await existingJob;
    const job = scheduleThumbnailJob(async () => {
      const source = await fsp.readFile(descriptor.dataPath);
      const thumbnail = await createThumbnail(source, requestedSize);
      if (!thumbnail?.data || thumbnail.data.byteLength === 0) return null;
      const temporaryPath = `${thumbnailPath}.${process.pid}-${Date.now()}.tmp`;
      try {
        await fsp.writeFile(temporaryPath, thumbnail.data);
        await fsp.rename(temporaryPath, thumbnailPath).catch(async error => {
          await fsp.rm(thumbnailPath, { force: true });
          await fsp.rename(temporaryPath, thumbnailPath).catch(() => { throw error; });
        });
      } finally {
        await fsp.rm(temporaryPath, { force: true }).catch(() => undefined);
      }
      const stat = await fsp.stat(thumbnailPath);
      return { dataPath: thumbnailPath, mimeType: thumbnail.mimeType || 'image/jpeg', size: stat.size };
    }).finally(() => thumbnailJobs.delete(jobKey));
    thumbnailJobs.set(jobKey, job);
    return await job;
  };

  const hasThumbnail = async (dataPath, size) => {
    try {
      const stat = await fsp.stat(`${dataPath}.${size}.jpg`);
      return stat.isFile() && stat.size > 0;
    } catch {
      return false;
    }
  };

  // Generates only the missing requested sizes; one unreadable cover must not break the rest of the pass.
  const warmStoredThumbnails = async (assetId, sizes) => {
    const descriptor = await readDescriptor(assetId);
    if (!descriptor) return 0;
    let created = 0;
    for (const size of sizes) {
      const failureKey = `${assetId}:${size}`;
      if (warmFailures.has(failureKey)) continue;
      try {
        if (await hasThumbnail(descriptor.dataPath, size)) continue;
        const thumbnail = await getOrCreateThumbnail(descriptor, size);
        if (thumbnail) {
          created += 1;
        } else {
          // A source smaller than the target is served at full size; remember it instead of decoding again.
          warmFailures.add(failureKey);
        }
      } catch (error) {
        warmFailures.add(failureKey);
        console.warn(`[LocalCover] Failed to warm ${size}px thumbnail for ${assetId}`, error);
      }
    }
    return created;
  };

  // One worker keeps warm decodes serial, leaving the second shared slot available for on-demand requests.
  // A wall that is waiting for a cover outranks anything warming the store in the background: the
  // warm loop only starts a job once the on-demand queue is empty and no decode is running. Without
  // this, a sweep across the library took both slots for minutes and the wall spent that time blank.
  const waitUntilNothingIsWaiting = async () => {
    while (thumbnailQueue.length > 0 || activeThumbnailJobs > 0) {
      await new Promise(resolve => setTimeout(resolve, 120));
    }
  };

  const drainWarmQueue = async () => {
    if (warmWorkerRunning) return;
    warmWorkerRunning = true;
    try {
      while (warmQueue.length > 0) {
        await waitUntilNothingIsWaiting();
        const job = warmQueue.shift();
        let created = 0;
        try {
          created = await warmStoredThumbnails(job.assetId, job.sizes);
        } catch (error) {
          console.warn(`[LocalCover] Failed to warm thumbnails for ${job.assetId}`, error);
        } finally {
          job.resolve(created);
          warmJobs.delete(job.assetId);
        }
      }
    } finally {
      warmWorkerRunning = false;
    }
  };

  // Idempotent background warm-up: later calls for the same asset join the queued job instead of queueing again.
  const warmThumbnails = async (assetId, { sizes = WARM_THUMBNAIL_SIZES } = {}) => {
    const parsed = parseAssetId(assetId);
    if (!parsed) return 0;
    const queuedOrRunning = warmJobs.get(parsed.assetId);
    if (queuedOrRunning) return await queuedOrRunning;
    const requestedSizes = Array.isArray(sizes)
      ? Array.from(new Set(sizes.filter(size => THUMBNAIL_SIZES.has(size))))
      : [];
    if (requestedSizes.length === 0) return 0;
    const job = { assetId: parsed.assetId, sizes: requestedSizes, resolve: null };
    const completion = new Promise(resolve => {
      job.resolve = resolve;
    });
    warmJobs.set(parsed.assetId, completion);
    warmQueue.push(job);
    void drainWarmQueue();
    return await completion;
  };

  const write = async (assetId, data, mimeType) => {
    const parsed = parseAssetId(assetId);
    const normalizedMimeType = normalizeMimeType(mimeType);
    if (!parsed || !normalizedMimeType) throw new Error('Invalid local cover asset metadata');
    const bytes = Buffer.isBuffer(data)
      ? data
      : data instanceof ArrayBuffer
        ? Buffer.from(data)
        : ArrayBuffer.isView(data)
          ? Buffer.from(data.buffer, data.byteOffset, data.byteLength)
          : Buffer.from(data);
    if (bytes.byteLength === 0) throw new Error('Cannot persist an empty local cover asset');
    // Reject bytes whose type cannot be recovered on read; otherwise the asset would be unusable.
    const sniffedMimeType = sniffMimeType(bytes.subarray(0, MIME_SNIFF_BYTES));
    if (!sniffedMimeType) throw new Error('Unsupported local cover image format');

    const directory = getDirectory();
    const paths = getAssetPaths(directory, assetId);
    // Content-addressed: the same id with the same byte count is already the answer. Rewriting it
    // changes no pixel, but every rewrite invalidates the file's mtime for anything watching the
    // folder (a startup migration used to rewrite all 795 covers on every launch this way).
    const alreadyStored = await fsp.stat(paths.dataPath).catch(() => null);
    if (alreadyStored?.isFile() && alreadyStored.size === bytes.byteLength) {
      await discardLegacyDescriptor(paths.metaPath);
      return { mimeType: sniffedMimeType, size: alreadyStored.size };
    }
    const nonce = `${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    const temporaryDataPath = `${paths.dataPath}.${nonce}.tmp`;
    await fsp.mkdir(directory, { recursive: true });
    try {
      await fsp.writeFile(temporaryDataPath, bytes);
      await fsp.rm(paths.dataPath, { force: true });
      await fsp.rename(temporaryDataPath, paths.dataPath);
    } finally {
      await fsp.rm(temporaryDataPath, { force: true }).catch(() => undefined);
    }
    await discardLegacyDescriptor(paths.metaPath);
    return { mimeType: sniffedMimeType, size: bytes.byteLength };
  };

  const remove = async (assetId) => {
    const paths = getAssetPaths(getDirectory(), assetId);
    if (!paths) return false;
    await Promise.allSettled([
      fsp.rm(paths.dataPath, { force: true }),
      fsp.rm(paths.metaPath, { force: true }),
      ...Array.from(THUMBNAIL_SIZES, size => fsp.rm(`${paths.dataPath}.${size}.jpg`, { force: true })),
    ]);
    for (const size of THUMBNAIL_SIZES) warmFailures.delete(`${assetId}:${size}`);
    return true;
  };

  const clear = async () => {
    await fsp.rm(getDirectory(), { recursive: true, force: true });
    // Freshly re-imported covers may legitimately need another warm attempt after a manual cache clear.
    warmFailures.clear();
    return true;
  };

  // Only the derived JPEGs. The `.bin` originals are the single copy of a cover - they are extracted
  // from the audio file once, at import - so deleting them is data loss dressed up as a cache clear:
  // every tile fell straight through to the blurred fallback pool and stayed there until the library
  // was rescanned. A cache clear may throw away work, never the only source.
  const clearThumbnails = async () => {
    const directory = getDirectory();
    let entries;
    try {
      entries = await fsp.readdir(directory);
    } catch {
      return { removed: 0, bytes: 0 };
    }
    let removed = 0;
    let bytes = 0;
    for (const name of entries) {
      if (!/\.\d+\.jpg$/.test(name)) continue;
      const file = path.join(directory, name);
      try {
        const stats = await fsp.stat(file);
        await fsp.rm(file, { force: true });
        removed += 1;
        bytes += stats.size;
      } catch {
        // A file that vanished between readdir and rm is already cleared.
      }
    }
    // Sizes are regenerated on demand now, so a previous in-process failure must not stick.
    warmFailures.clear();
    return { removed, bytes };
  };

  const registerProtocolHandler = (protocol, net) => {
    protocol.handle('folia-cover', async (request) => {
      let assetId;
      let requestedSize;
      let url;
      try {
        url = new URL(request.url);
        if (url.hostname === 'artist') {
          // 歌手照片走同一个 scheme，但 URL 自带路径（`artist/<entityId>/<file>`），
          // 所以主进程不需要知道渲染层的歌手表里有什么。
          const photo = await resolveArtistPhoto?.(url);
          if (!photo) return new Response('Not found', { status: 404 });
          const photoResponse = await net.fetch(pathToFileURL(photo.dataPath).toString());
          if (!photoResponse.ok || !photoResponse.body) return new Response('Not found', { status: 404 });
          return new Response(photoResponse.body, {
            status: 200,
            headers: {
              'Cache-Control': 'public, max-age=31536000, immutable',
              'Content-Length': String(photo.size),
              'Content-Type': photo.mimeType,
              'X-Content-Type-Options': 'nosniff',
            },
          });
        }
        if (url.hostname !== 'asset') throw new Error('Invalid local cover host');
        assetId = decodeURIComponent(url.pathname.replace(/^\//, ''));
        requestedSize = parseThumbnailSize(url);
      } catch {
        return new Response('Bad request', { status: 400 });
      }

      const descriptor = await readDescriptor(assetId);
      if (!descriptor) return new Response('Not found', { status: 404 });
      // The response for a given size URL is cached as immutable, so it may only ever carry that
      // size: answering a 1024 request with the 256 file would pin every later open to the soft copy.
      const thumbnail = requestedSize
        ? await getOrCreateThumbnail(descriptor, requestedSize).catch(() => null)
        : null;
      const responseDescriptor = thumbnail || descriptor;
      const fileResponse = await net.fetch(pathToFileURL(responseDescriptor.dataPath).toString());
      if (!fileResponse.ok || !fileResponse.body) return new Response('Not found', { status: 404 });
      return new Response(fileResponse.body, {
        status: 200,
        headers: {
          'Cache-Control': 'public, max-age=31536000, immutable',
          'Content-Length': String(responseDescriptor.size),
          'Content-Type': responseDescriptor.mimeType,
          'X-Content-Type-Options': 'nosniff',
        },
      });
    });
  };

  // 启动时补课：早于 warm 逻辑入库的封面只有 256 一档，512/1024 要等某张卡真的画到才现生成。
  // 串行遍历整个目录，缺哪档补哪档；已经有的只 stat 一次，不占 CPU。
  const warmDirectory = async ({ sizes = WARM_THUMBNAIL_SIZES } = {}) => {
    let entries;
    try {
      entries = await fsp.readdir(getDirectory());
    } catch {
      return 0;
    }
    let warmed = 0;
    for (const name of entries) {
      if (!name.endsWith('.bin')) continue;
      const assetId = `sha256:${name.slice(0, -'.bin'.length)}`;
      if (!parseAssetId(assetId)) continue;
      warmed += await warmThumbnails(assetId, { sizes });
    }
    return warmed;
  };

  return { has, read: readDescriptor, write, remove, clear, clearThumbnails, warmThumbnails, warmDirectory, registerProtocolHandler };
}

module.exports = {
  ALLOWED_MIME_TYPES,
  ASSET_ID_PATTERN,
  createLocalCoverAssetStore,
  getLocalCoverAssetDirectory,
  parseThumbnailSize,
  parseAssetId,
  removeLegacyCoverDescriptors,
  sniffMimeType,
};
