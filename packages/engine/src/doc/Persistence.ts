/**
 * Local persistence in IndexedDB.
 *
 *   docs    — document metadata (strokes stripped), keyed by id
 *   strokes — one row per stroke, keyed `${docId}:${index}`, so saving a
 *             painting with thousands of strokes costs one small write
 *   tiles   — the latest snapshot of every painted 64×64 tile of every
 *             paint layer, deflated
 *   meta    — small key/values (last opened document)
 *
 * This is enough to recover a painting after the tab is killed without
 * replaying strokes. OPFS for tile blobs is on the roadmap.
 */
import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { PaintingDocument, Stroke } from '@linseed/schema';
import { BASE_LAYER_ID, migrateDocument } from '@linseed/schema';

export interface TilePlanes {
  tile: number;
  /** Paint layer id (BASE_LAYER_ID when absent). */
  layer?: string;
  w: number;
  h: number;
  paint: ArrayBuffer;
  height: ArrayBuffer;
  phys: ArrayBuffer;
}

interface TileRow {
  key: string;
  docId: string;
  /** absent on rows written before layers existed: the base layer */
  layer?: string;
  tile: number;
  rev: number;
  w: number;
  h: number;
  compressed: boolean;
  lens: [number, number, number];
  blob: ArrayBuffer;
  /**
   * What phys.y holds: absent on rows written when it was the film's viscosity (a function of its wetness),
   * 'binder' since it records what binds the film (stroke/media.ts).
   */
  physY?: 'binder';
}

/** Rows written before the binder: their phys.y was viscosity. Every such film was oil paint (binder 0). */
function migratePhysY(phys: ArrayBuffer): ArrayBuffer {
  const half = new Uint16Array(phys);
  for (let i = 1; i < half.length; i += 4) half[i] = 0;
  return phys;
}

interface StrokeRow {
  key: string;
  docId: string;
  index: number;
  stroke: Stroke;
}

type DocRow = PaintingDocument & { strokeCount: number };

interface LinseedDB extends DBSchema {
  docs: { key: string; value: DocRow; indexes: { modifiedAt: number } };
  strokes: { key: string; value: StrokeRow; indexes: { docId: string } };
  tiles: { key: string; value: TileRow; indexes: { docId: string } };
  meta: { key: string; value: { key: string; value: unknown } };
}

export interface DocumentSummary {
  id: string;
  title: string;
  modifiedAt: number;
  strokes: number;
}

export class StorageFullError extends Error {
  constructor(cause: unknown) {
    super('Local storage is full');
    this.name = 'StorageFullError';
    this.cause = cause;
  }
}

const isQuotaError = (err: unknown) =>
  err instanceof DOMException && (err.name === 'QuotaExceededError' || err.code === 22);

async function deflate(buf: ArrayBuffer): Promise<{ data: ArrayBuffer; compressed: boolean }> {
  if (typeof CompressionStream === 'undefined') return { data: buf, compressed: false };
  const stream = new Blob([buf]).stream().pipeThrough(new CompressionStream('deflate'));
  return { data: await new Response(stream).arrayBuffer(), compressed: true };
}

async function inflate(buf: ArrayBuffer, compressed: boolean): Promise<ArrayBuffer> {
  if (!compressed) return buf;
  const stream = new Blob([buf]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Response(stream).arrayBuffer();
}

/** The base layer keeps the pre-layer key so older paintings load unchanged. */
const tileKey = (docId: string, layer: string, tile: number) =>
  layer === BASE_LAYER_ID ? `${docId}:${tile}` : `${docId}:${layer}:${tile}`;

const strokeKey = (docId: string, index: number) => `${docId}:${String(index).padStart(7, '0')}`;

export class Persistence {
  /** Stroke ids per document, in index order, known to match what is stored. */
  private readonly synced = new Map<string, string[]>();

  private constructor(private readonly db: IDBPDatabase<LinseedDB>) {}

  static isSupported(): boolean {
    return typeof indexedDB !== 'undefined';
  }

  static async open(name = 'linseed'): Promise<Persistence> {
    const db = await openDB<LinseedDB>(name, 2, {
      upgrade(db, oldVersion) {
        if (oldVersion < 1) {
          const docs = db.createObjectStore('docs', { keyPath: 'id' });
          docs.createIndex('modifiedAt', 'modifiedAt');
          const tiles = db.createObjectStore('tiles', { keyPath: 'key' });
          tiles.createIndex('docId', 'docId');
          db.createObjectStore('meta', { keyPath: 'key' });
        }
        if (oldVersion < 2) {
          const strokes = db.createObjectStore('strokes', { keyPath: 'key' });
          strokes.createIndex('docId', 'docId');
        }
      },
    });
    // Ask the browser not to evict our data under storage pressure (best effort).
    if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
      navigator.storage.persist().catch(() => undefined);
    }
    return new Persistence(db);
  }

  /** Save metadata and only the strokes that changed since the last save. */
  async saveDocument(doc: PaintingDocument): Promise<void> {
    try {
      const row: DocRow = { ...doc, strokes: [], strokeCount: doc.strokes.length };
      await this.db.put('docs', row);
      const have = this.synced.get(doc.id) ?? (await this.storedStrokeIds(doc.id));
      // Rewrite from the first index whose stroke differs (undo + new stroke
      // truncates the history and appends), delete whatever is left beyond.
      let from = 0;
      while (
        from < have.length &&
        from < doc.strokes.length &&
        have[from] === doc.strokes[from]!.id
      )
        from++;
      const tx = this.db.transaction('strokes', 'readwrite');
      for (let i = doc.strokes.length; i < have.length; i++)
        void tx.store.delete(strokeKey(doc.id, i));
      for (let i = from; i < doc.strokes.length; i++) {
        void tx.store.put({
          key: strokeKey(doc.id, i),
          docId: doc.id,
          index: i,
          stroke: doc.strokes[i]!,
        });
      }
      await tx.done;
      this.synced.set(
        doc.id,
        doc.strokes.map((s) => s.id),
      );
    } catch (err) {
      if (isQuotaError(err)) throw new StorageFullError(err);
      throw err;
    }
  }

  private async storedStrokeIds(docId: string): Promise<string[]> {
    const rows = await this.db.getAllFromIndex('strokes', 'docId', docId);
    rows.sort((a, b) => a.index - b.index);
    return rows.map((r) => r.stroke.id);
  }

  async loadDocument(id: string): Promise<PaintingDocument | null> {
    const raw = await this.db.get('docs', id);
    if (!raw) return null;
    const rows = await this.db.getAllFromIndex('strokes', 'docId', id);
    rows.sort((a, b) => a.index - b.index);
    const { strokeCount: _count, ...rest } = raw;
    const doc = migrateDocument({ ...rest, strokes: rows.map((r) => r.stroke) });
    this.synced.set(
      id,
      doc.strokes.map((s) => s.id),
    );
    return doc;
  }

  async listDocuments(): Promise<DocumentSummary[]> {
    const all = await this.db.getAllFromIndex('docs', 'modifiedAt');
    return all.reverse().map((d) => ({
      id: d.id,
      title: d.title,
      modifiedAt: d.modifiedAt,
      strokes: d.strokeCount ?? d.strokes.length,
    }));
  }

  async deleteDocument(id: string): Promise<void> {
    const tx = this.db.transaction(['docs', 'tiles', 'strokes'], 'readwrite');
    void tx.objectStore('docs').delete(id);
    for (const k of await tx.objectStore('tiles').index('docId').getAllKeys(id))
      void tx.objectStore('tiles').delete(k);
    for (const k of await tx.objectStore('strokes').index('docId').getAllKeys(id))
      void tx.objectStore('strokes').delete(k);
    await tx.done;
    this.synced.delete(id);
    if ((await this.getMeta<string>('lastDocId')) === id) await this.db.delete('meta', 'lastDocId');
  }

  async saveTiles(
    docId: string,
    rev: number,
    tiles: TilePlanes[],
    layer = BASE_LAYER_ID,
  ): Promise<void> {
    const rows: TileRow[] = [];
    for (const t of tiles) {
      const joined = new Uint8Array(t.paint.byteLength + t.height.byteLength + t.phys.byteLength);
      joined.set(new Uint8Array(t.paint), 0);
      joined.set(new Uint8Array(t.height), t.paint.byteLength);
      joined.set(new Uint8Array(t.phys), t.paint.byteLength + t.height.byteLength);
      const { data, compressed } = await deflate(joined.buffer);
      rows.push({
        key: tileKey(docId, layer, t.tile),
        docId,
        layer,
        tile: t.tile,
        rev,
        w: t.w,
        h: t.h,
        compressed,
        lens: [t.paint.byteLength, t.height.byteLength, t.phys.byteLength],
        blob: data,
        physY: 'binder',
      });
    }
    try {
      const tx = this.db.transaction('tiles', 'readwrite');
      for (const r of rows) void tx.store.put(r);
      await tx.done;
    } catch (err) {
      if (isQuotaError(err)) throw new StorageFullError(err);
      throw err;
    }
  }

  async loadTiles(docId: string): Promise<TilePlanes[]> {
    const rows = await this.db.getAllFromIndex('tiles', 'docId', docId);
    const out: TilePlanes[] = [];
    for (const r of rows) {
      try {
        const buf = await inflate(r.blob, r.compressed);
        const [lp, lh, lq] = r.lens;
        if (buf.byteLength < lp + lh + lq) continue; // truncated row: skip rather than corrupt the canvas
        out.push({
          tile: r.tile,
          layer: r.layer ?? BASE_LAYER_ID,
          w: r.w,
          h: r.h,
          paint: buf.slice(0, lp),
          height: buf.slice(lp, lp + lh),
          phys:
            r.physY === 'binder'
              ? buf.slice(lp + lh, lp + lh + lq)
              : migratePhysY(buf.slice(lp + lh, lp + lh + lq)),
        });
      } catch (err) {
        console.warn('[linseed] skipping unreadable tile', r.key, err);
      }
    }
    return out;
  }

  /** Remove every tile of one paint layer (the layer was deleted or merged away). */
  async deleteLayerTiles(docId: string, layer: string): Promise<void> {
    const tx = this.db.transaction('tiles', 'readwrite');
    for (const row of await tx.store.index('docId').getAll(docId))
      if ((row.layer ?? BASE_LAYER_ID) === layer) void tx.store.delete(row.key);
    await tx.done;
  }

  async deleteTiles(docId: string): Promise<void> {
    const tx = this.db.transaction('tiles', 'readwrite');
    for (const k of await tx.store.index('docId').getAllKeys(docId)) void tx.store.delete(k);
    await tx.done;
  }

  async getMeta<T>(key: string): Promise<T | undefined> {
    const row = await this.db.get('meta', key);
    return row?.value as T | undefined;
  }

  async setMeta(key: string, value: unknown): Promise<void> {
    await this.db.put('meta', { key, value });
  }

  /** Rough storage usage, when the browser reports it. */
  async estimate(): Promise<{ usage: number; quota: number } | null> {
    if (typeof navigator === 'undefined' || !navigator.storage?.estimate) return null;
    const e = await navigator.storage.estimate();
    return { usage: e.usage ?? 0, quota: e.quota ?? 0 };
  }
}
