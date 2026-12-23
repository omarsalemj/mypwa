import type { Lang } from "@/lib/i18n";

// Swap these paths to change the hero artwork without touching components
export const heroMedia = {
  rtl: "/images/banner.webp",
  ltr: null as string | null,
};

export function heroImage(lang: Lang) {
  return lang === "en" && heroMedia.ltr ? heroMedia.ltr : heroMedia.rtl;
}

export function heroIsMirrored(lang: Lang) {
  return lang === "en" && !heroMedia.ltr;
}

// Formats accepted for customer uploads (receipts, feedback screenshots)
export const UPLOAD_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export const RECEIPT_IMAGE_TYPES = ["image/jpeg", "image/png", "image/heic", "image/heif"] as const;
export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

export type ImageFileCheck = { ok: true } | { ok: false; reason: "type" | "size" };

// Validates an untrusted file before creating an object URL
export function validateImageFile(
  file: Pick<File, "type" | "size">,
  types: readonly string[] = UPLOAD_IMAGE_TYPES,
  maxBytes: number = MAX_UPLOAD_BYTES,
): ImageFileCheck {
  if (!types.includes(file.type)) return { ok: false, reason: "type" };
  if (file.size > maxBytes) return { ok: false, reason: "size" };
  return { ok: true };
}

// Menu images arrive from the API as an object key, not a URL
const PUBLIC_STORAGE_PREFIX = "/storage/v1/object/public/";

let tenantMediaBase: string | null = null;

export function mediaBaseFromUrl(url?: string | null): string | null {
  if (!url) return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:") return null;
  const index = parsed.pathname.indexOf(PUBLIC_STORAGE_PREFIX);
  if (index < 0) return null;
  const bucket = parsed.pathname.slice(index + PUBLIC_STORAGE_PREFIX.length).split("/")[0];
  if (!bucket) return null;
  return `${parsed.origin}${PUBLIC_STORAGE_PREFIX}${bucket}`;
}

// Set once from the tenant's branding; menu reads then resolve keys under it
export function setTenantMediaBase(brandingUrl?: string | null): void {
  tenantMediaBase = mediaBaseFromUrl(brandingUrl);
}

export function getTenantMediaBase(): string | null {
  return tenantMediaBase;
}

// A receipt the tenant will accept: longest edge capped, re-encoded to WebP,
// and under the server's size limit
export const RECEIPT_MAX_EDGE = 1440;
export const RECEIPT_MAX_BYTES = 5 * 1024 * 1024;

export type CompressedReceipt = { blob: Blob; name: string; width: number; height: number };

function receiptName(name: string): string {
  const base = (name || "receipt").replace(/\.[^.]+$/, "").slice(0, 60) || "receipt";
  return `${base}.webp`;
}

/**
 * Re-encodes a picked receipt for upload. Throws "receipt:undecodable" when the
 * browser cannot read the file (HEIC outside Safari is the usual case), which
 * the screen turns into "save it as JPG and try again".
 */
export async function compressReceiptImage(
  file: File,
  options: { maxEdge?: number; maxBytes?: number } = {},
): Promise<CompressedReceipt> {
  const maxEdge = options.maxEdge ?? RECEIPT_MAX_EDGE;
  const maxBytes = options.maxBytes ?? RECEIPT_MAX_BYTES;
  // No canvas means no re-encode: send the file as it is rather than refuse it
  if (typeof document === "undefined" || !document.createElement("canvas").getContext("2d")) {
    return { blob: file, name: file.name, width: 0, height: 0 };
  }
  let source: ImageBitmap | HTMLImageElement;
  let width = 0;
  let height = 0;
  try {
    if (typeof createImageBitmap === "function") {
      source = await createImageBitmap(file);
      width = source.width;
      height = source.height;
    } else {
      const url = URL.createObjectURL(file);
      const image = await new Promise<HTMLImageElement>((resolve, reject) => {
        const element = new Image();
        element.onload = () => resolve(element);
        element.onerror = () => reject(new Error("receipt:undecodable"));
        element.src = url;
      });
      URL.revokeObjectURL(url);
      source = image;
      width = image.naturalWidth;
      height = image.naturalHeight;
    }
  } catch {
    throw new Error("receipt:undecodable");
  }
  if (!width || !height) throw new Error("receipt:undecodable");

  const scale = Math.min(1, maxEdge / Math.max(width, height));
  const targetWidth = Math.max(1, Math.round(width * scale));
  const targetHeight = Math.max(1, Math.round(height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = targetWidth;
  canvas.height = targetHeight;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("receipt:undecodable");
  context.drawImage(source as CanvasImageSource, 0, 0, targetWidth, targetHeight);
  if ("close" in source && typeof source.close === "function") source.close();

  const encode = (quality: number) =>
    new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/webp", quality));

  // Start sharp, then trade quality for size until it fits the server's limit
  let quality = 0.9;
  let blob = await encode(quality);
  while (blob && blob.size > maxBytes && quality > 0.4) {
    quality = Math.round((quality - 0.1) * 10) / 10;
    blob = await encode(quality);
  }
  if (!blob) throw new Error("receipt:undecodable");
  return { blob, name: receiptName(file.name), width: targetWidth, height: targetHeight };
}
