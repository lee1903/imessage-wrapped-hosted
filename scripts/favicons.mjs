// Draws the speech bubble emoji (💬) as image files, so the icon looks the same everywhere, including
// search results: an SVG with emoji text needs an emoji font wherever it's drawn. Run on a Mac.
//
//   npm run favicons        -> web/favicon.ico, web/favicon-192.png, web/apple-touch-icon.png
import { writeFileSync } from "node:fs";
import { chromium } from "@playwright/test";

const browser = await chromium.launch();
const page = await browser.newPage();
// Draws the emoji large, finds its edges, then centers it in a size x size image with `pad` (a fraction) around it.
const draw = async (size, pad = 0, background = null) => Buffer.from(await page.evaluate(([size, pad, background]) => {
  const big = new OffscreenCanvas(640, 640), b = big.getContext("2d", { willReadFrequently: true });
  b.font = "400px 'Apple Color Emoji', 'Noto Color Emoji', sans-serif";
  b.textAlign = "center";
  b.textBaseline = "middle";
  b.fillText("💬", 320, 320);
  const { data } = b.getImageData(0, 0, 640, 640);
  let x0 = 640, y0 = 640, x1 = -1, y1 = -1;
  for (let y = 0; y < 640; y++) for (let x = 0; x < 640; x++) if (data[(y * 640 + x) * 4 + 3] > 8) {
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
  }
  if (x1 < 0) throw new Error("the emoji didn't draw: is an emoji font installed?");
  const w = x1 - x0 + 1, h = y1 - y0 + 1, k = size * (1 - 2 * pad) / Math.max(w, h);
  const out = document.createElement("canvas");
  out.width = out.height = size;
  const c = out.getContext("2d");
  if (background) { c.fillStyle = background; c.fillRect(0, 0, size, size); }
  c.imageSmoothingQuality = "high";
  c.drawImage(big, x0, y0, w, h, (size - w * k) / 2, (size - h * k) / 2, w * k, h * k);
  return out.toDataURL("image/png").split(",")[1];
}, [size, pad, background]), "base64");

// An .ico file is a small directory followed by the images, which can be PNGs.
function ico(images) {
  const head = Buffer.alloc(6 + 16 * images.length);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(images.length, 4);
  let offset = head.length;
  images.forEach(({ size, png }, i) => {
    const at = 6 + 16 * i;
    head.writeUInt8(size, at);
    head.writeUInt8(size, at + 1);
    head.writeUInt16LE(1, at + 4);
    head.writeUInt16LE(32, at + 6);
    head.writeUInt32LE(png.length, at + 8);
    head.writeUInt32LE(offset, at + 12);
    offset += png.length;
  });
  return Buffer.concat([head, ...images.map((i) => i.png)]);
}

const sizes = [];
for (const size of [16, 32, 48]) sizes.push({ size, png: await draw(size) });
writeFileSync("web/favicon.ico", ico(sizes));
writeFileSync("web/favicon-192.png", await draw(192)); // Google asks for a square of at least 48px
writeFileSync("web/apple-touch-icon.png", await draw(180, 0.14, "#000")); // iOS fills transparency itself, so give it a background
await browser.close();
