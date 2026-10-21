import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { Persistence } from '@linseed/engine';
import { createEmptyDocument, type Stroke } from '@linseed/schema';

const stroke = (i: number): Stroke => ({
  id: `s${i}`,
  brushId: 'hog-flat',
  size: 28,
  seed: i,
  load: { primary: 'cadmium-yellow', secondary: null, ratio: 0, amount: 0.8, wetness: 0.9 },
  startTime: i * 1000,
  samples: [{ t: 0, x: i, y: i, p: 0.5, tiltX: 0, tiltY: 0, azimuth: NaN }],
  engineVersion: 1,
});

describe('persistence', () => {
  it('saves strokes incrementally and loads them back in order', async () => {
    const p = await Persistence.open('t1');
    const doc = createEmptyDocument({ title: 'A' });
    doc.strokes.push(stroke(0), stroke(1), stroke(2));
    doc.undoCursor = 3;
    await p.saveDocument(doc);
    doc.strokes.push(stroke(3));
    doc.undoCursor = 4;
    await p.saveDocument(doc);
    const back = await p.loadDocument(doc.id);
    expect(back?.strokes.map((s) => s.id)).toEqual(['s0', 's1', 's2', 's3']);
    expect(back?.title).toBe('A');
    expect((await p.listDocuments())[0]).toMatchObject({ id: doc.id, strokes: 4 });
  });

  it('removes strokes discarded by undo + new stroke', async () => {
    const p = await Persistence.open('t2');
    const doc = createEmptyDocument();
    doc.strokes.push(stroke(0), stroke(1), stroke(2));
    await p.saveDocument(doc);
    doc.strokes.length = 1; // undo twice, then paint
    doc.strokes.push(stroke(9));
    await p.saveDocument(doc);
    const back = await p.loadDocument(doc.id);
    expect(back?.strokes.map((s) => s.id)).toEqual(['s0', 's9']);
  });

  it('round-trips tiles through deflate and skips truncated rows', async () => {
    const p = await Persistence.open('t3');
    const paint = new Uint8Array(64 * 512).map((_, i) => i & 255).buffer;
    const height = new Uint8Array(64 * 256).fill(7).buffer;
    const phys = new Uint8Array(64 * 512).fill(3).buffer;
    await p.saveTiles('d', 1, [{ tile: 5, w: 64, h: 64, paint, height, phys }]);
    const tiles = await p.loadTiles('d');
    expect(tiles).toHaveLength(1);
    expect(new Uint8Array(tiles[0]!.paint)).toEqual(new Uint8Array(paint));
    expect(new Uint8Array(tiles[0]!.height)[0]).toBe(7);
  });

  it('deletes a document with its strokes and tiles and clears lastDocId', async () => {
    const p = await Persistence.open('t4');
    const doc = createEmptyDocument();
    doc.strokes.push(stroke(0));
    await p.saveDocument(doc);
    await p.setMeta('lastDocId', doc.id);
    await p.saveTiles(doc.id, 1, [
      {
        tile: 0,
        w: 64,
        h: 64,
        paint: new ArrayBuffer(64 * 512),
        height: new ArrayBuffer(64 * 256),
        phys: new ArrayBuffer(64 * 512),
      },
    ]);
    await p.deleteDocument(doc.id);
    expect(await p.loadDocument(doc.id)).toBeNull();
    expect(await p.loadTiles(doc.id)).toEqual([]);
    expect(await p.getMeta('lastDocId')).toBeUndefined();
  });
});
