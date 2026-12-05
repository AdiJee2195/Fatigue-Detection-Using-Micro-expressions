/**
 * Binary WebSocket Video Transport (Issue 7).
 *
 * Protocol specification:
 * - Bytes 0-7: 64-bit big-endian integer (epoch timestamp in milliseconds).
 * - Byte 8: 1-byte format flag (0x01 for JPEG, 0x02 for PNG).
 * - Bytes 9+: Raw image bytes.
 *
 * Saves ~33% bandwidth and CPU overhead over Base64 JSON strings.
 */

export const FORMAT_JPEG = 0x01;
export const FORMAT_PNG = 0x02;
export const HEADER_SIZE_BYTES = 9;

/**
 * Packs raw image bytes into the binary frame protocol format.
 */
export function encodeBinaryFrame(
  imageBytes: Uint8Array | ArrayBuffer,
  timestampMs: number,
  formatFlag: number = FORMAT_JPEG
): ArrayBuffer {
  const bytes = imageBytes instanceof Uint8Array ? imageBytes : new Uint8Array(imageBytes);
  const totalLength = HEADER_SIZE_BYTES + bytes.byteLength;
  const buffer = new ArrayBuffer(totalLength);
  const view = new DataView(buffer);

  // 1. Timestamp (8 bytes, Big-Endian)
  view.setBigInt64(0, BigInt(Math.round(timestampMs)), false);

  // 2. Format flag (1 byte)
  view.setUint8(8, formatFlag);

  // 3. Raw image bytes (Bytes 9+)
  const payload = new Uint8Array(buffer, HEADER_SIZE_BYTES);
  payload.set(bytes);

  return buffer;
}

/**
 * Decodes a binary frame into timestamp, format flag, and raw image bytes.
 */
export function decodeBinaryFrame(buffer: ArrayBuffer): {
  timestampMs: number;
  formatFlag: number;
  imageBytes: Uint8Array;
} {
  if (buffer.byteLength < HEADER_SIZE_BYTES) {
    throw new Error(`Buffer too short: expected at least ${HEADER_SIZE_BYTES} bytes, got ${buffer.byteLength}`);
  }

  const view = new DataView(buffer);
  const timestampMs = Number(view.getBigInt64(0, false));
  const formatFlag = view.getUint8(8);
  const imageBytes = new Uint8Array(buffer, HEADER_SIZE_BYTES);

  return { timestampMs, formatFlag, imageBytes };
}

/**
 * Encodes a base64 JPEG string (without header) to binary frame format.
 */
export function base64ToBinaryFrame(
  base64Str: string,
  timestampMs: number,
  formatFlag: number = FORMAT_JPEG
): ArrayBuffer {
  // Decode base64 to binary
  const binaryString = typeof atob === 'function' ? atob(base64Str) : Buffer.from(base64Str, 'base64').toString('binary');
  const len = binaryString.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  return encodeBinaryFrame(bytes, timestampMs, formatFlag);
}

/**
 * Measures the exact bandwidth savings of binary transport compared to Base64 JSON.
 */
export function measurePayloadSavings(rawByteLength: number): {
  binaryBytes: number;
  base64JsonBytes: number;
  savingsBytes: number;
  savingsPercent: number;
} {
  const binaryBytes = rawByteLength + HEADER_SIZE_BYTES;
  // Base64 encoding expands 3 bytes to 4 bytes: ceil(raw / 3) * 4
  const base64Bytes = Math.ceil(rawByteLength / 3) * 4;
  // JSON overhead: `{"frame":"...","timestamp":1700000000000}` (~45 bytes)
  const base64JsonBytes = base64Bytes + 45;
  const savingsBytes = Math.max(0, base64JsonBytes - binaryBytes);
  const savingsPercent = Math.round((savingsBytes / base64JsonBytes) * 100);

  return { binaryBytes, base64JsonBytes, savingsBytes, savingsPercent };
}
