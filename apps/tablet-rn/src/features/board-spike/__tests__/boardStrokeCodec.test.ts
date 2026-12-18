import type { BoardStrokeDocument } from '../../../../modules/localdm-pencil-kit/src';
import {
  createEmptyStrokeDocument,
  createSampleStrokeDocument,
  EMPTY_STROKE_DOCUMENT_JSON,
  formatByteSize,
  measureStrokeDocumentStats,
  parseBoardStrokeDocument,
  serializeBoardStrokeDocument,
  utf8ByteLength,
} from '../boardStrokeCodec';

describe('boardStrokeCodec (Boundary 10 point-array roundtrip)', () => {
  test('roundtrips full PKStrokePoint fields, inkType, RGBA color, transform, and creationTime without loss', () => {
    const doc: BoardStrokeDocument = {
      version: 1,
      strokes: [
        {
          inkType: 'fountainPen',
          color: { r: 0.92, g: 0.81, b: 0.6, a: 0.88 },
          transform: [1.05, 0.02, -0.02, 1.05, 42.5, -18.25],
          creationTime: 1734500123.5,
          points: [
            {
              x: 100.25,
              y: 205.5,
              timeOffset: 0,
              width: 4.5,
              height: 3.2,
              opacity: 0.9,
              force: 0.65,
              azimuth: 0.78,
              altitude: 1.12,
            },
            {
              x: 145.75,
              y: 220.125,
              timeOffset: 0.032,
              width: 6.1,
              height: 4.8,
              opacity: 0.95,
              force: 0.84,
              azimuth: 0.81,
              altitude: 1.04,
            },
          ],
        },
        {
          inkType: 'crayon',
          color: { r: 1, g: 1, b: 1, a: 0.7 },
          transform: [1, 0, 0, 1, 0, 0],
          creationTime: 1734500129.0,
          points: [
            {
              x: 300,
              y: 400,
              timeOffset: 0,
              width: 12,
              height: 12,
              opacity: 0.7,
              force: 0.5,
              azimuth: 0,
              altitude: 1.5,
            },
          ],
        },
      ],
    };

    const json = serializeBoardStrokeDocument(doc);
    const parsed = parseBoardStrokeDocument(json);
    expect(parsed).toEqual(doc);
    expect(serializeBoardStrokeDocument(parsed)).toBe(json);
  });

  test('clamps out-of-range color/opacity/size/force values and drops invalid strokes', () => {
    const dirtyJson = JSON.stringify({
      version: 99,
      strokes: [
        {
          inkType: 'unknownInk',
          color: { r: 2.5, g: -0.4, b: 0.5, a: 1.8 },
          transform: [1, 2], // invalid length -> identity
          creationTime: 123,
          points: [
            {
              x: 10,
              y: 20,
              timeOffset: -5,
              width: 0,
              height: -2,
              opacity: 3,
              force: -1,
              azimuth: 0.5,
              altitude: 1.0,
            },
            {
              x: 'bad',
              y: 30,
            },
          ],
        },
        {
          inkType: 'pen',
          color: { r: 1, g: 1, b: 1, a: 1 },
          transform: [1, 0, 0, 1, 0, 0],
          creationTime: 0,
          points: [], // empty -> dropped
        },
      ],
    });

    const parsed = parseBoardStrokeDocument(dirtyJson);
    expect(parsed.version).toBe(1);
    expect(parsed.strokes).toHaveLength(1);
    const stroke = parsed.strokes[0]!;
    expect(stroke.inkType).toBe('pen');
    expect(stroke.color).toEqual({ r: 1, g: 0, b: 0.5, a: 1 });
    expect(stroke.transform).toEqual([1, 0, 0, 1, 0, 0]);
    expect(stroke.points).toHaveLength(1);
    expect(stroke.points[0]).toEqual({
      x: 10,
      y: 20,
      timeOffset: 0,
      width: 0.1,
      height: 0.1,
      opacity: 1,
      force: 0,
      azimuth: 0.5,
      altitude: 1.0,
    });
  });

  test('handles empty and malformed JSON safely', () => {
    expect(parseBoardStrokeDocument('')).toEqual(createEmptyStrokeDocument());
    expect(parseBoardStrokeDocument('{not-json')).toEqual(createEmptyStrokeDocument());
    expect(parseBoardStrokeDocument('null')).toEqual(createEmptyStrokeDocument());
    expect(serializeBoardStrokeDocument(createEmptyStrokeDocument())).toBe(EMPTY_STROKE_DOCUMENT_JSON);
  });

  test('measures stroke/point counts and UTF-8 byte sizes accurately', () => {
    const sample = createSampleStrokeDocument();
    const json = serializeBoardStrokeDocument(sample);
    const stats = measureStrokeDocumentStats(json);
    expect(stats.strokeCount).toBe(2);
    expect(stats.pointCount).toBe(6);
    expect(stats.byteLength).toBe(utf8ByteLength(json));
    expect(stats.byteLength).toBeGreaterThan(200);

    expect(utf8ByteLength('黑板')).toBe(6);
    expect(formatByteSize(0)).toBe('0 B');
    expect(formatByteSize(512)).toBe('512 B');
    expect(formatByteSize(2048)).toBe('2.0 KB');
    expect(formatByteSize(1.5 * 1024 * 1024)).toBe('1.50 MB');
  });

  test('roundtrips randomSeed, mask bezier elements, and iOS 17+ secondaryScale while staying backward-compatible', () => {
    const doc: BoardStrokeDocument = {
      version: 1,
      strokes: [
        {
          inkType: 'pencil',
          color: { r: 0.9, g: 0.9, b: 0.85, a: 1 },
          transform: [1, 0, 0, 1, 0, 0],
          creationTime: 1734500200,
          randomSeed: 305419896,
          mask: [
            { op: 'M', points: [10, 20] },
            { op: 'L', points: [90, 20] },
            { op: 'Q', points: [100, 50, 90, 80] },
            { op: 'C', points: [60, 90, 40, 90, 10, 80] },
            { op: 'Z', points: [] },
          ],
          points: [
            {
              x: 15,
              y: 25,
              timeOffset: 0,
              width: 3,
              height: 3,
              opacity: 0.8,
              force: 0.5,
              azimuth: 0.3,
              altitude: 1.1,
              secondaryScale: 1.25,
            },
          ],
        },
      ],
    };

    const json = serializeBoardStrokeDocument(doc);
    const parsed = parseBoardStrokeDocument(json);
    expect(parsed).toEqual(doc);

    // Legacy JSON without randomSeed/mask/secondaryScale still parses cleanly without injecting extra keys
    const legacyJson = JSON.stringify({
      version: 1,
      strokes: [
        {
          inkType: 'pen',
          color: { r: 1, g: 1, b: 1, a: 1 },
          transform: [1, 0, 0, 1, 0, 0],
          creationTime: 100,
          points: [
            { x: 1, y: 2, timeOffset: 0, width: 2, height: 2, opacity: 1, force: 0.5, azimuth: 0, altitude: 1 },
          ],
        },
      ],
    });
    const legacyParsed = parseBoardStrokeDocument(legacyJson);
    expect(legacyParsed.strokes[0]?.randomSeed).toBeUndefined();
    expect(legacyParsed.strokes[0]?.mask).toBeUndefined();
    expect(legacyParsed.strokes[0]?.points[0]?.secondaryScale).toBeUndefined();
  });
});
