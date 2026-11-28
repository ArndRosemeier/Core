type EmbeddedAssetMap = Record<string, { mime: string; b64: string }>;

declare global {
  interface Window {
    __CORE_ASSETS__?: EmbeddedAssetMap;
  }
}

function normalizeKey(path: string): string {
  return path.replace(/^\.\//, '');
}

function base64ToUint8Array(b64: string): Uint8Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

export function resolveAssetUrl(relativePath: string): string {
  const key = normalizeKey(relativePath);
  const embedded = window.__CORE_ASSETS__?.[key];
  if (!embedded) return relativePath;
  return `data:${embedded.mime};base64,${embedded.b64}`;
}

export async function fetchAssetArrayBuffer(relativePath: string): Promise<ArrayBuffer | null> {
  const key = normalizeKey(relativePath);
  const embedded = window.__CORE_ASSETS__?.[key];
  if (embedded) {
    return base64ToUint8Array(embedded.b64).buffer as ArrayBuffer;
  }
  const res = await fetch(relativePath);
  if (!res.ok) return null;
  return res.arrayBuffer();
}
