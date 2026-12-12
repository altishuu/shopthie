import assert from "node:assert/strict";
import { test } from "node:test";
import sharp from "sharp";
import { normalizeProductImage, maxImageBytes } from "../../src/modules/product-catalog/image-upload.ts";

const raster = (width = 32, height = 24) =>
  sharp({ create: { width, height, channels: 3, background: "#3470dc" } }).png().toBuffer();

test("a PNG is fully decoded and written as a metadata-free WebP", async () => {
  const source = await raster();
  const image = await normalizeProductImage(new File([Uint8Array.from(source)], "fixture.png", { type: "image/png" }));
  assert.ok(image);
  const metadata = await sharp(Buffer.from(image.content, "base64")).metadata();
  assert.equal(metadata.format, "webp");
  assert.equal(metadata.exif, undefined);
  assert.equal(metadata.icc, undefined);
  assert.deepEqual([image.width, image.height], [32, 24]);
});

test("upload rejects a MIME lie, malformed pixels, oversized bytes and excessive dimensions", async () => {
  const source = await raster();
  for (const file of [
    new File([Uint8Array.from(source)], "fixture.jpg", { type: "image/jpeg" }),
    new File([Uint8Array.from(source.subarray(0, 42))], "truncated.png", { type: "image/png" }),
    new File([new Uint8Array(maxImageBytes + 1)], "large.png", { type: "image/png" }),
    new File([Uint8Array.from(await raster(4097, 1))], "wide.png", { type: "image/png" }),
    new File(["<svg/>"] , "image.svg", { type: "image/svg+xml" }),
  ]) assert.equal(await normalizeProductImage(file), null, file.name);
});
