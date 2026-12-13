// Checks a file's real type from its first bytes ("magic numbers"). The
// Content-Type sent by the client can be anything, so it isn't trusted.
export type FileKind = 'jpeg' | 'png' | 'webp' | 'pdf';

export function detectFileKind(buffer: Buffer): FileKind | null {
  const startsWith = (bytes: number[], offset = 0) =>
    bytes.every((byte, i) => buffer[offset + i] === byte);

  if (startsWith([0xff, 0xd8, 0xff])) return 'jpeg';
  if (startsWith([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    return 'png';
  // RIFF....WEBP
  if (
    startsWith([0x52, 0x49, 0x46, 0x46]) &&
    startsWith([0x57, 0x45, 0x42, 0x50], 8)
  )
    return 'webp';
  if (startsWith([0x25, 0x50, 0x44, 0x46, 0x2d])) return 'pdf'; // %PDF-
  return null;
}

export const IMAGE_KINDS: FileKind[] = ['jpeg', 'png', 'webp'];
export const DOCUMENT_KINDS: FileKind[] = ['jpeg', 'png', 'pdf'];
export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB
