import { ChunkData } from './ChunkData.js';

/**
 * Moving chunk data between threads. A ChunkData is flat typed arrays plus a few numbers and
 * one small object (the portal); packing lists every buffer so postMessage can hand them over
 * without copying (the sender's arrays are left detached, so pack a chunk you're done with).
 */

/**
 * @param {ChunkData} d
 * @returns {{ data: Record<string, any>, transfer: ArrayBuffer[] }}
 */
export function packChunk(d) {
  /** @type {Record<string, any>} */
  const data = {};
  /** @type {Set<ArrayBuffer>} */
  const transfer = new Set();
  for (const k of Object.keys(d)) {
    data[k] = /** @type {any} */ (d)[k];
    collect(data[k], transfer);
  }
  return { data, transfer: [...transfer] };
}

/** Every transferable buffer under v (typed arrays, nested plain objects). */
function collect(v, out) {
  if (ArrayBuffer.isView(v)) {
    const b = v.buffer;
    if (typeof SharedArrayBuffer !== 'undefined' && b instanceof SharedArrayBuffer) return;
    out.add(/** @type {ArrayBuffer} */ (b));
  } else if (v && typeof v === 'object') {
    for (const x of Object.values(v)) collect(x, out);
  }
}

/**
 * Take over packed chunk data (its arrays are adopted, not copied). A pooled ChunkData can be
 * reused: its generation stamp still goes up, so caches keyed on it see the change.
 * @param {Record<string, any>} data from packChunk (after crossing a thread)
 * @param {ChunkData} [into]
 * @returns {ChunkData}
 */
export function unpackChunk(data, into = new ChunkData()) {
  const stamp = into.stamp + 1;
  for (const k of Object.keys(data)) /** @type {any} */ (into)[k] = data[k];
  into.stamp = stamp;
  return into;
}

/**
 * The first field that differs between two chunks (byte for byte), or null if they're the same.
 * The generation stamp is bookkeeping, not content, and is ignored.
 * @param {Record<string, any>} a @param {Record<string, any>} b
 * @returns {string | null}
 */
export function chunkDiff(a, b) {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  keys.delete('stamp');
  for (const k of keys) {
    if (!same(a[k], b[k])) return k;
  }
  return null;
}

function same(x, y) {
  if (ArrayBuffer.isView(x) || ArrayBuffer.isView(y)) {
    if (!ArrayBuffer.isView(x) || !ArrayBuffer.isView(y) || x.constructor !== y.constructor || x.byteLength !== y.byteLength) return false;
    const u = new Uint8Array(x.buffer, x.byteOffset, x.byteLength);
    const v = new Uint8Array(y.buffer, y.byteOffset, y.byteLength);
    for (let i = 0; i < u.length; i++) if (u[i] !== v[i]) return false;
    return true;
  }
  if (x && y && typeof x === 'object' && typeof y === 'object') {
    const keys = new Set([...Object.keys(x), ...Object.keys(y)]);
    for (const k of keys) if (!same(x[k], y[k])) return false;
    return true;
  }
  return Object.is(x, y);
}
