import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  encodeBinaryFrame,
  decodeBinaryFrame,
  base64ToBinaryFrame,
  measurePayloadSavings,
  FORMAT_JPEG,
  FORMAT_PNG,
  HEADER_SIZE_BYTES,
} from '../src/lib/binaryFrame';

describe('Binary WebSocket Transport Protocol (Issue 7)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('correctly packs and unpacks a binary frame', () => {
    const rawBytes = new Uint8Array([
      0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46,
    ]);
    const timestamp = 1712850000123;
    const packed = encodeBinaryFrame(rawBytes, timestamp, FORMAT_JPEG);

    expect(packed.byteLength).toBe(HEADER_SIZE_BYTES + rawBytes.byteLength);

    const decoded = decodeBinaryFrame(packed);
    expect(decoded.timestampMs).toBe(timestamp);
    expect(decoded.formatFlag).toBe(FORMAT_JPEG);
    expect(Array.from(decoded.imageBytes)).toEqual(Array.from(rawBytes));
  });

  it('supports PNG format flag', () => {
    const rawBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
    const timestamp = 1712850000500;
    const packed = encodeBinaryFrame(rawBytes, timestamp, FORMAT_PNG);

    const decoded = decodeBinaryFrame(packed);
    expect(decoded.timestampMs).toBe(timestamp);
    expect(decoded.formatFlag).toBe(FORMAT_PNG);
    expect(decoded.imageBytes.byteLength).toBe(rawBytes.byteLength);
  });

  it('converts base64 JPEG to binary frame', () => {
    // 4 bytes: [1, 2, 3, 4] -> base64: AQIDBA==
    const base64 = 'AQIDBA==';
    const timestamp = 1712850000789;
    const packed = base64ToBinaryFrame(base64, timestamp, FORMAT_JPEG);

    const decoded = decodeBinaryFrame(packed);
    expect(decoded.timestampMs).toBe(timestamp);
    expect(decoded.formatFlag).toBe(FORMAT_JPEG);
    expect(Array.from(decoded.imageBytes)).toEqual([1, 2, 3, 4]);
  });

  it('rejects buffers shorter than HEADER_SIZE_BYTES', () => {
    const tooShort = new ArrayBuffer(5);
    expect(() => decodeBinaryFrame(tooShort)).toThrow(/Buffer too short/);
  });

  it('preserves image bytes in a browser without Node Buffer', () => {
    vi.stubGlobal('Buffer', undefined);
    const packed = base64ToBinaryFrame('AH+A/w==', 1712850000789);
    expect(Array.from(decodeBinaryFrame(packed).imageBytes)).toEqual([
      0, 127, 128, 255,
    ]);
  });

  it('rejects invalid base64 input', () => {
    expect(() => base64ToBinaryFrame('%not-base64%', 1712850000789)).toThrow();
  });

  it('accurately measures bandwidth and payload savings', () => {
    const savings = measurePayloadSavings(50000); // 50 KB frame
    expect(savings.binaryBytes).toBe(50009); // 50000 + 9
    // 50000 bytes base64 is ~66668 bytes + 45 JSON overhead = ~66713 bytes
    expect(savings.base64JsonBytes).toBeGreaterThan(66000);
    expect(savings.savingsBytes).toBeGreaterThan(16000);
    // Savings should be around 25% to 33%
    expect(savings.savingsPercent).toBeGreaterThanOrEqual(25);
    expect(savings.savingsPercent).toBeLessThanOrEqual(35);
  });
});
