import { createCanvas, loadImage } from "@napi-rs/canvas";
import fs from "node:fs";
import path from "node:path";

const RES_DIR = path.resolve("android/app/src/main/res");
const SRC_ICON = path.resolve("public/pwa-512x512.png");
const SRC_MASKABLE = path.resolve("public/pwa-maskable-512x512.png");

const BG_EMERALD = "#2B7A56";

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function drawRoundedRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

async function generateLauncherIcons() {
  const baseImg = await loadImage(SRC_ICON);
  const maskableImg = await loadImage(SRC_MASKABLE);

  const mipmapSizes = [
    { dir: "mipmap-mdpi", legacy: 48, fg: 108 },
    { dir: "mipmap-hdpi", legacy: 72, fg: 162 },
    { dir: "mipmap-xhdpi", legacy: 96, fg: 216 },
    { dir: "mipmap-xxhdpi", legacy: 144, fg: 324 },
    { dir: "mipmap-xxxhdpi", legacy: 192, fg: 432 },
  ];

  for (const spec of mipmapSizes) {
    const outDir = path.join(RES_DIR, spec.dir);
    ensureDir(outDir);

    // Square legacy launcher icon
    {
      const canvas = createCanvas(spec.legacy, spec.legacy);
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = BG_EMERALD;
      drawRoundedRect(ctx, 0, 0, spec.legacy, spec.legacy, Math.round(spec.legacy * 0.2));
      ctx.clip();
      ctx.drawImage(baseImg, 0, 0, spec.legacy, spec.legacy);
      fs.writeFileSync(path.join(outDir, "ic_launcher.png"), canvas.toBuffer("image/png"));
    }

    // Round legacy launcher icon
    {
      const canvas = createCanvas(spec.legacy, spec.legacy);
      const ctx = canvas.getContext("2d");
      ctx.beginPath();
      ctx.arc(spec.legacy / 2, spec.legacy / 2, spec.legacy / 2, 0, Math.PI * 2);
      ctx.closePath();
      ctx.clip();
      ctx.fillStyle = BG_EMERALD;
      ctx.fillRect(0, 0, spec.legacy, spec.legacy);
      ctx.drawImage(maskableImg, 0, 0, spec.legacy, spec.legacy);
      fs.writeFileSync(path.join(outDir, "ic_launcher_round.png"), canvas.toBuffer("image/png"));
    }

    // Adaptive icon foreground (centered safe-zone artwork on transparent background)
    {
      const canvas = createCanvas(spec.fg, spec.fg);
      const ctx = canvas.getContext("2d");
      const artSize = Math.round(spec.fg * 0.66);
      const offset = Math.round((spec.fg - artSize) / 2);
      ctx.drawImage(baseImg, offset, offset, artSize, artSize);
      fs.writeFileSync(path.join(outDir, "ic_launcher_foreground.png"), canvas.toBuffer("image/png"));
    }
  }
}

async function generateSplashScreens() {
  const iconImg = await loadImage(SRC_ICON);

  const splashes = [
    { dir: "drawable", w: 480, h: 320 },
    { dir: "drawable-port-mdpi", w: 320, h: 480 },
    { dir: "drawable-port-hdpi", w: 480, h: 800 },
    { dir: "drawable-port-xhdpi", w: 720, h: 1280 },
    { dir: "drawable-port-xxhdpi", w: 960, h: 1600 },
    { dir: "drawable-port-xxxhdpi", w: 1280, h: 1920 },
    { dir: "drawable-land-mdpi", w: 480, h: 320 },
    { dir: "drawable-land-hdpi", w: 800, h: 480 },
    { dir: "drawable-land-xhdpi", w: 1280, h: 720 },
    { dir: "drawable-land-xxhdpi", w: 1600, h: 960 },
    { dir: "drawable-land-xxxhdpi", w: 1920, h: 1280 },
  ];

  for (const spec of splashes) {
    const outDir = path.join(RES_DIR, spec.dir);
    ensureDir(outDir);
    const canvas = createCanvas(spec.w, spec.h);
    const ctx = canvas.getContext("2d");

    ctx.fillStyle = BG_EMERALD;
    ctx.fillRect(0, 0, spec.w, spec.h);

    const minDim = Math.min(spec.w, spec.h);
    const logoSize = Math.round(minDim * 0.28);
    const x = Math.round((spec.w - logoSize) / 2);
    const y = Math.round((spec.h - logoSize) / 2);

    ctx.drawImage(iconImg, x, y, logoSize, logoSize);
    fs.writeFileSync(path.join(outDir, "splash.png"), canvas.toBuffer("image/png"));
  }
}

await generateLauncherIcons();
await generateSplashScreens();
console.log("Generated Android launcher icons and splash screens successfully.");
