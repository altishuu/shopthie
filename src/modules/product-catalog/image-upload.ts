import sharp from "sharp";

// Leave room for form framing within Next's default 1 MiB action-body limit.
export const maxImageBytes = 768 * 1024;
const maxInputSide = 4096;
const inputFormat = new Map([["image/jpeg", "jpeg"], ["image/png", "png"], ["image/webp", "webp"]]);

export async function normalizeProductImage(file: FormDataEntryValue | null) {
  if (!(file instanceof File) || file.size === 0 || file.size > maxImageBytes) return null;
  const format = inputFormat.get(file.type);
  if (!format) return null;
  try {
    const image = sharp(Buffer.from(await file.arrayBuffer()), {
      failOn: "warning",
      limitInputPixels: maxInputSide ** 2,
    });
    const metadata = await image.metadata();
    if (metadata.format !== format || (metadata.pages ?? 1) !== 1 ||
        metadata.width > maxInputSide || metadata.height > maxInputSide) return null;
    const { data, info } = await image.autoOrient().resize({
      width: 2048, height: 2048, fit: "inside", withoutEnlargement: true,
    }).webp().toBuffer({ resolveWithObject: true });
    return data.length <= maxImageBytes
      ? { content: data.toString("base64"), width: info.width, height: info.height }
      : null;
  } catch {
    return null;
  }
}
