// Uses the non-SIMD encoder from @jsquash/webp 1.5.0.
import createEncoder from "./webp_enc.js";
import { defaultOptions } from "./meta.js";

let encoder;
export async function encodeWebP(image, quality) {
  encoder ??= createEncoder().catch(error => {
    encoder = undefined;
    throw error;
  });
  const module = await encoder;
  const result = module.encode(image.data, image.width, image.height, { ...defaultOptions, quality });
  if (!result?.byteLength) throw new Error("WebP encoding failed.");
  return new Blob([result], { type: "image/webp" });
}
