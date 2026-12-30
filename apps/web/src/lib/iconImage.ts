import type { LocalImageIcon } from "~/state/localIcons";

/** Sidebar icons draw at 16px, so 64px stays sharp on dense screens and small in storage. */
const ICON_SIZE = 64;
const MAX_FILE_BYTES = 5_000_000;

/**
 * Draws an image into a small square PNG, centered and uncropped. Re-encoding means the stored
 * icon is a plain bitmap whatever came in, SVG included.
 */
export async function rasterizeIcon(src: string): Promise<LocalImageIcon | null> {
  const image = new Image();
  image.decoding = "async";
  image.src = src;
  try {
    await image.decode();
  } catch {
    return null;
  }
  const width = image.naturalWidth || ICON_SIZE;
  const height = image.naturalHeight || ICON_SIZE;
  const scale = Math.min(ICON_SIZE / width, ICON_SIZE / height);
  const canvas = document.createElement("canvas");
  canvas.width = ICON_SIZE;
  canvas.height = ICON_SIZE;
  const context = canvas.getContext("2d");
  if (!context) return null;
  context.imageSmoothingQuality = "high";
  const drawnWidth = width * scale;
  const drawnHeight = height * scale;
  context.drawImage(
    image,
    (ICON_SIZE - drawnWidth) / 2,
    (ICON_SIZE - drawnHeight) / 2,
    drawnWidth,
    drawnHeight,
  );
  return { kind: "image", src: canvas.toDataURL("image/png") };
}

export async function iconFromFile(file: File): Promise<LocalImageIcon | null> {
  if (file.size > MAX_FILE_BYTES) return null;
  const url = URL.createObjectURL(file);
  try {
    return await rasterizeIcon(url);
  } finally {
    URL.revokeObjectURL(url);
  }
}
