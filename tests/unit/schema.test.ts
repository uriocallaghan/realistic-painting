import { describe, expect, it } from 'vitest';
import {
  createEmptyDocument,
  migrateDocument,
  validateDocument,
  SCHEMA_VERSION,
} from '@linseed/schema';

describe('document schema', () => {
  it('creates a valid empty document', () => {
    const doc = createEmptyDocument({ title: 'Test' });
    expect(doc.schemaVersion).toBe(SCHEMA_VERSION);
    expect(validateDocument(doc)).toEqual(doc);
    expect(doc.canvas.width).toBe(2048);
    expect(doc.strokes).toHaveLength(0);
  });

  it('migrates a v0 document', () => {
    const doc = createEmptyDocument();
    const legacy = {
      ...doc,
      schemaVersion: undefined,
      title: undefined,
      documentTime: undefined,
    } as unknown as Record<string, unknown>;
    delete legacy.schemaVersion;
    delete legacy.title;
    delete legacy.documentTime;
    const migrated = migrateDocument(legacy);
    expect(migrated.schemaVersion).toBe(1);
    expect(migrated.title).toBe('Untitled Painting');
    expect(migrated.documentTime).toBe(0);
  });

  it('accepts strokes whose azimuth is unknown (NaN) — mouse and finger input', () => {
    const doc = createEmptyDocument();
    doc.strokes.push({
      id: 's',
      brushId: 'hog-flat',
      size: 20,
      seed: 1,
      load: { primary: 'ivory-black', secondary: null, ratio: 0, amount: 1, wetness: 1 },
      startTime: 0,
      samples: [{ t: 0, x: 1, y: 1, p: 0.5, tiltX: 0, tiltY: 0, azimuth: NaN }],
      engineVersion: 1,
    });
    doc.undoCursor = 1;
    expect(Number.isNaN(validateDocument(doc).strokes[0]!.samples[0]!.azimuth)).toBe(true);
  });

  it('rejects garbage', () => {
    expect(() => validateDocument({ schemaVersion: 1 })).toThrow();
    expect(() => migrateDocument('nope')).toThrow();
  });
});
