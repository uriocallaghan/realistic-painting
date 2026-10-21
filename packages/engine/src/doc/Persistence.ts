/**
 * Local persistence in IndexedDB: the document (input history + metadata) and
 * the latest snapshot of every painted tile, deflated. Enough to recover a
 * painting after the tab is killed, without replaying strokes.
 * (OPFS for tile blobs is on the roadmap; IndexedDB keeps v1 simple and works
 * everywhere WebGPU does.)
 */
import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { PaintingDocument } from '@linseed/schema';
import { migrateDocument } from '@linseed/schema';

export interface TilePlanes {
  tile: number;
  w: number;
  h: number;
  paint: ArrayBuffer;
  height: ArrayBuffer;
  phys: ArrayBuffer;
}

interface TileRow {
  key: string;
  docId: string;
  tile: number;
  rev: number;
  w: number;
  h: number;
  compressed: boolean;
  lens: [number, number, number];
  blob: ArrayBuffer;
}

interface LinseedDB extends DBSchema {
  docs: { key: string; value: PaintingDocument; indexes: { modifiedAt: number } };
  tiles: { key: string; value: TileRow; indexes: { docId: string } };
  meta: { key: string; value: { key: string; value: unknown } };
}

export interface DocumentSummary {
  id: string;
  title: string;
  modifiedAt: number;
  strokes: number;
}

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

export class Persistence {
  private constructor(private readonly db: IDBPDatabase<LinseedDB>) {}

  static isSupported(): boolean {
    return typeof indexedDB !== 'undefined';
  }

  static async open(name = 'linseed'): Promise<Persistence> {
    const db = await openDB<LinseedDB>(name, 1, {
      upgrade(db) {
        const docs = db.createObjectStore('docs', { keyPath: 'id' });
        docs.createIndex('modifiedAt', 'modifiedAt');
        const tiles = db.createObjectStore('tiles', { keyPath: 'key' });
        tiles.createIndex('docId', 'docId');
        db.createObjectStore('meta', { keyPath: 'key' });
      },
    });
    return new Persistence(db);
  }

  async saveDocument(doc: PaintingDocument): Promise<void> {
    await this.db.put('docs', doc);
  }

  async loadDocument(id: string): Promise<PaintingDocument | null> {
    const raw = await this.db.get('docs', id);
    return raw ? migrateDocument(raw) : null;
  }

  async listDocuments(): Promise<DocumentSummary[]> {
    const all = await this.db.getAllFromIndex('docs', 'modifiedAt');
    return all.reverse().map((d) => ({
      id: d.id,
      title: d.title,
      modifiedAt: d.modifiedAt,
      strokes: d.strokes.length,
    }));
  }

  async deleteDocument(id: string): Promise<void> {
    const tx = this.db.transaction(['docs', 'tiles'], 'readwrite');
    await tx.objectStore('docs').delete(id);
    const keys = await tx.objectStore('tiles').index('docId').getAllKeys(id);
    for (const k of keys) await tx.objectStore('tiles').delete(k);
    await tx.done;
  }

  async saveTiles(docId: string, rev: number, tiles: TilePlanes[]): Promise<void> {
    const rows: TileRow[] = [];
    for (const t of tiles) {
      const joined = new Uint8Array(t.paint.byteLength + t.height.byteLength + t.phys.byteLength);
      joined.set(new Uint8Array(t.paint), 0);
      joined.set(new Uint8Array(t.height), t.paint.byteLength);
      joined.set(new Uint8Array(t.phys), t.paint.byteLength + t.height.byteLength);
      const { data, compressed } = await deflate(joined.buffer);
      rows.push({
        key: `${docId}:${t.tile}`,
        docId,
        tile: t.tile,
        rev,
        w: t.w,
        h: t.h,
        compressed,
        lens: [t.paint.byteLength, t.height.byteLength, t.phys.byteLength],
        blob: data,
      });
    }
    const tx = this.db.transaction('tiles', 'readwrite');
    for (const r of rows) void tx.store.put(r);
    await tx.done;
  }

  async loadTiles(docId: string): Promise<TilePlanes[]> {
    const rows = await this.db.getAllFromIndex('tiles', 'docId', docId);
    const out: TilePlanes[] = [];
    for (const r of rows) {
      const buf = await inflate(r.blob, r.compressed);
      const [lp, lh, lq] = r.lens;
      out.push({
        tile: r.tile,
        w: r.w,
        h: r.h,
        paint: buf.slice(0, lp),
        height: buf.slice(lp, lp + lh),
        phys: buf.slice(lp + lh, lp + lh + lq),
      });
    }
    return out;
  }

  async deleteTiles(docId: string): Promise<void> {
    const tx = this.db.transaction('tiles', 'readwrite');
    const keys = await tx.store.index('docId').getAllKeys(docId);
    for (const k of keys) void tx.store.delete(k);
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
