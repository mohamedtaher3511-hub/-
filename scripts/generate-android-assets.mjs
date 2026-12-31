import { createCanvas, loadImage } from "@napi-rs/canvas";
import fs from "node:fs";
import path from "node:path";

const RES_DIR = path.resolve("android/app/src/main/res");
const PUBLIC_DIR = path.resolve("public");

// User-provided icon assets (first image = default app icon)
const ICON_PRESETS = [
  {
    id: "default",
    src: path.resolve("public/assets/aistudio/file_0000000009349210a4e214fb3bd984dc_6f24820a.png"),
    bg: "#02A141",
    resBase: "ic_launcher",
  },
  {
    id: "happy_laugh",
    src: path.resolve("public/assets/aistudio/file_0000000057189210b07c39debbaea826_b9d10b5b.png"),
    bg: "#FEF104",
    resBase: "ic_launcher_preset_laugh",
  },
  {
    id: "happy_smile",
    src: path.resolve("public/assets/aistudio/file_000000001fb49210a0b26250088a10d8_b1984152.png"),
    bg: "#FEF303",
    resBase: "ic_launcher_preset_smile",
  },
  {
    id: "happy_open",
    src: path.resolve("public/assets/aistudio/file_0000000051f49210a60a8289d18640b2_dee43ab1.png"),
    bg: "#FEF004",
    resBase: "ic_launcher_preset_open",
  },
];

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

/**
 * Draws the source circular icon cleanly clipped inside a circle so outer
 * near-white corner pixels disappear against transparent or solid backgrounds.
 */
function drawCircularArt(ctx, img, x, y, size, bleed = 0.008) {
  const cx = x + size / 2;
  const cy = y + size / 2;
  const radius = size / 2;
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.closePath();
  ctx.clip();
  const pad = size * bleed;
  ctx.drawImage(img, x - pad, y - pad, size + pad * 2, size + pad * 2);
  ctx.restore();
}

async function generateWebPwaIcons() {
  const defaultPreset = ICON_PRESETS[0];
  const img = await loadImage(defaultPreset.src);

  // Transparent circular PNG icons (192x192 and 512x512)
  for (const size of [192, 512]) {
    const canvas = createCanvas(size, size);
    const ctx = canvas.getContext("2d");
    drawCircularArt(ctx, img, 0, 0, size, 0.01);
    fs.writeFileSync(path.join(PUBLIC_DIR, `pwa-${size}x${size}.png`), canvas.toBuffer("image/png"));
  }

  // Maskable 512x512 & apple-touch-icon 180x180 with full-bleed matching green background
  for (const [name, size, artRatio] of [
    ["pwa-maskable-512x512.png", 512, 0.82],
    ["apple-touch-icon.png", 180, 0.86],
  ]) {
    const canvas = createCanvas(size, size);
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = defaultPreset.bg;
    ctx.fillRect(0, 0, size, size);
    const artSize = Math.round(size * artRatio);
    const offset = Math.round((size - artSize) / 2);
    drawCircularArt(ctx, img, offset, offset, artSize, 0.01);
    fs.writeFileSync(path.join(PUBLIC_DIR, name), canvas.toBuffer("image/png"));
  }
}

async function generateAndroidLauncherIcons() {
  const mipmapSizes = [
    { dir: "mipmap-mdpi", legacy: 48, fg: 108 },
    { dir: "mipmap-hdpi", legacy: 72, fg: 162 },
    { dir: "mipmap-xhdpi", legacy: 96, fg: 216 },
    { dir: "mipmap-xxhdpi", legacy: 144, fg: 324 },
    { dir: "mipmap-xxxhdpi", legacy: 192, fg: 432 },
  ];

  // Ensure background color definitions for all 4 presets
  const bgXml = `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="ic_launcher_background">${ICON_PRESETS[0].bg}</color>
    <color name="ic_launcher_preset_laugh_bg">${ICON_PRESETS[1].bg}</color>
    <color name="ic_launcher_preset_smile_bg">${ICON_PRESETS[2].bg}</color>
    <color name="ic_launcher_preset_open_bg">${ICON_PRESETS[3].bg}</color>
</resources>
`;
  ensureDir(path.join(RES_DIR, "values"));
  fs.writeFileSync(path.join(RES_DIR, "values/ic_launcher_background.xml"), bgXml);

  const anydpiDir = path.join(RES_DIR, "mipmap-anydpi-v26");
  ensureDir(anydpiDir);

  for (const preset of ICON_PRESETS) {
    const img = await loadImage(preset.src);
    const bgRef = preset.id === "default" ? "ic_launcher_background" : `${preset.resBase}_bg`;

    // Adaptive icon XMLs
    const adaptiveXml = `<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@color/${bgRef}" />
    <foreground android:drawable="@mipmap/${preset.resBase}_foreground" />
</adaptive-icon>
`;
    fs.writeFileSync(path.join(anydpiDir, `${preset.resBase}.xml`), adaptiveXml);
    fs.writeFileSync(path.join(anydpiDir, `${preset.resBase}_round.xml`), adaptiveXml);

    for (const spec of mipmapSizes) {
      const outDir = path.join(RES_DIR, spec.dir);
      ensureDir(outDir);

      // Legacy rounded-square launcher icon
      {
        const canvas = createCanvas(spec.legacy, spec.legacy);
        const ctx = canvas.getContext("2d");
        drawRoundedRect(ctx, 0, 0, spec.legacy, spec.legacy, Math.round(spec.legacy * 0.22));
        ctx.clip();
        ctx.fillStyle = preset.bg;
        ctx.fillRect(0, 0, spec.legacy, spec.legacy);
        const artSize = Math.round(spec.legacy * 0.92);
        const off = Math.round((spec.legacy - artSize) / 2);
        drawCircularArt(ctx, img, off, off, artSize, 0.01);
        fs.writeFileSync(path.join(outDir, `${preset.resBase}.png`), canvas.toBuffer("image/png"));
      }

      // Legacy round launcher icon
      {
        const canvas = createCanvas(spec.legacy, spec.legacy);
        const ctx = canvas.getContext("2d");
        ctx.beginPath();
        ctx.arc(spec.legacy / 2, spec.legacy / 2, spec.legacy / 2, 0, Math.PI * 2);
        ctx.closePath();
        ctx.clip();
        ctx.fillStyle = preset.bg;
        ctx.fillRect(0, 0, spec.legacy, spec.legacy);
        drawCircularArt(ctx, img, 0, 0, spec.legacy, 0.012);
        fs.writeFileSync(path.join(outDir, `${preset.resBase}_round.png`), canvas.toBuffer("image/png"));
      }

      // Adaptive icon foreground (safe zone artwork on transparent canvas)
      {
        const canvas = createCanvas(spec.fg, spec.fg);
        const ctx = canvas.getContext("2d");
        const artSize = Math.round(spec.fg * 0.68);
        const off = Math.round((spec.fg - artSize) / 2);
        drawCircularArt(ctx, img, off, off, artSize, 0.01);
        fs.writeFileSync(
          path.join(outDir, `${preset.resBase}_foreground.png`),
          canvas.toBuffer("image/png")
        );
      }
    }
  }
}

async function generateSplashScreens() {
  const defaultPreset = ICON_PRESETS[0];
  const iconImg = await loadImage(defaultPreset.src);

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

    ctx.fillStyle = defaultPreset.bg;
    ctx.fillRect(0, 0, spec.w, spec.h);

    const minDim = Math.min(spec.w, spec.h);
    const logoSize = Math.round(minDim * 0.34);
    const x = Math.round((spec.w - logoSize) / 2);
    const y = Math.round((spec.h - logoSize) / 2);

    drawCircularArt(ctx, iconImg, x, y, logoSize, 0.01);
    fs.writeFileSync(path.join(outDir, "splash.png"), canvas.toBuffer("image/png"));
  }
}

await generateWebPwaIcons();
await generateAndroidLauncherIcons();
await generateSplashScreens();
console.log("Generated web PWA icons, all 4 Android launcher icon presets, and splash screens.");
