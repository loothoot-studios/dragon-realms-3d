import { createRng } from '../core/rng.js';

let lastCreatedBundle = null;

function createCanvas2D(width, height) {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') return null;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  return ctx ? { canvas, ctx } : null;
}

function createFallbackTexture(THREE, r, g, b, repeatS, repeatT) {
  if (!THREE || typeof THREE.DataTexture !== 'function') {
    return { isTexture: true, dispose() {} };
  }
  const tex = new THREE.DataTexture(new Uint8Array([r, g, b, 255]), 1, 1);
  tex.wrapS = repeatS ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.wrapT = repeatT ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  if (THREE.SRGBColorSpace) tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function finalizeCanvasTexture(THREE, canvas, repeatS, repeatT) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = repeatS ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.wrapT = repeatT ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  if (THREE.SRGBColorSpace) tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

function buildAsphaltTexture(THREE, rng) {
  const surface = createCanvas2D(512, 512);
  if (!surface) return createFallbackTexture(THREE, 18, 22, 32, false, true);
  const { canvas, ctx } = surface;

  ctx.fillStyle = '#111520';
  ctx.fillRect(0, 0, 512, 512);

  // Wet puddle reflections
  for (let i = 0; i < 42; i++) {
    ctx.fillStyle = rng.bool(0.55) ? 'rgba(42, 58, 86, 0.20)' : 'rgba(6, 8, 14, 0.28)';
    ctx.beginPath();
    ctx.ellipse(rng.range(0, 512), rng.range(0, 512), rng.range(16, 48), rng.range(24, 72), 0, 0, Math.PI * 2);
    ctx.fill();
  }

  for (let i = 0; i < 1600; i++) {
    const tone = rng.int(14, 42);
    ctx.fillStyle = `rgb(${tone}, ${tone + 4}, ${tone + 12})`;
    ctx.fillRect(rng.int(0, 511), rng.int(0, 511), 2, 2);
  }

  // Wet tire tracks + solid white edge lines + dashed amber double centerline (u in 0..0.5)
  ctx.fillStyle = 'rgba(38, 60, 88, 0.16)';
  ctx.fillRect(48, 0, 18, 512);
  ctx.fillRect(88, 0, 18, 512);
  ctx.fillRect(150, 0, 18, 512);
  ctx.fillRect(190, 0, 18, 512);

  ctx.fillStyle = '#c8daf0';
  ctx.fillRect(12, 0, 5, 512);
  ctx.fillRect(239, 0, 5, 512);

  ctx.fillStyle = '#f2b830';
  for (let y = 16; y < 512; y += 128) {
    ctx.fillRect(122, y, 4, 72);
    ctx.fillRect(130, y, 4, 72);
  }

  // Intersection manhole (u in 0.5..0.75) and zebra crosswalk (u in 0.75..1.0)
  ctx.fillStyle = 'rgba(28, 36, 54, 0.65)';
  ctx.beginPath();
  ctx.arc(320, 256, 12, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(68, 92, 130, 0.45)';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.fillStyle = '#dce6f5';
  for (let i = 0; i < 6; i++) ctx.fillRect(394 + i * 20, 72, 11, 368);

  return finalizeCanvasTexture(THREE, canvas, false, true);
}

function buildSidewalkTexture(THREE, rng) {
  const surface = createCanvas2D(256, 256);
  if (!surface) return createFallbackTexture(THREE, 28, 34, 48, true, true);
  const { canvas, ctx } = surface;

  ctx.fillStyle = '#1d2332';
  ctx.fillRect(0, 0, 256, 256);

  const step = 64;
  for (let ty = 0; ty < 4; ty++) {
    for (let tx = 0; tx < 4; tx++) {
      const shade = rng.int(26, 36);
      ctx.fillStyle = `rgb(${shade}, ${shade + 5}, ${shade + 16})`;
      ctx.fillRect(tx * step + 2, ty * step + 2, step - 4, step - 4);
    }
  }

  ctx.fillStyle = '#111520';
  for (let i = 0; i <= 256; i += step) {
    ctx.fillRect(i, 0, 3, 256);
    ctx.fillRect(0, i, 256, 3);
  }

  for (let i = 0; i < 400; i++) {
    ctx.fillStyle = rng.bool(0.5) ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.08)';
    ctx.fillRect(rng.int(0, 255), rng.int(0, 255), 2, 2);
  }

  return finalizeCanvasTexture(THREE, canvas, true, true);
}

function buildBuildingTextures(THREE, rng) {
  const diffSurface = createCanvas2D(512, 512);
  const emisSurface = createCanvas2D(512, 512);
  if (!diffSurface || !emisSurface) {
    return {
      diffuse: createFallbackTexture(THREE, 28, 34, 50, false, true),
      emissive: createFallbackTexture(THREE, 20, 40, 60, false, true),
    };
  }

  const dCtx = diffSurface.ctx;
  const eCtx = emisSurface.ctx;
  dCtx.fillStyle = '#181e2c';
  dCtx.fillRect(0, 0, 512, 512);
  eCtx.fillStyle = '#000000';
  eCtx.fillRect(0, 0, 512, 512);

  const palettes = [
    ['#6ce8ff', '#a8f0ff', '#dff6ff', '#45b8e6'],
    ['#ffd479', '#64ecff', '#ff64b4', '#e8f0ff'],
    ['#54e2ff', '#7cf5ff', '#ffe29a', '#a8c8ff'],
    ['#ffcf75', '#ffe9b0', '#70d8ff', '#ffa66b'],
  ];
  const tones = ['#1b2436', '#171c29', '#1e2538', '#1b1f2c'];

  for (let strip = 0; strip < 4; strip++) {
    const sx = strip * 128;
    dCtx.fillStyle = tones[strip];
    dCtx.fillRect(sx, 0, 128, 512);
    dCtx.fillStyle = '#111622';
    for (let y = 0; y < 512; y += 32) dCtx.fillRect(sx, y, 128, 5);

    const pal = palettes[strip];
    if (strip === 2) {
      for (let r = 0; r < 16; r++) {
        const y = r * 32 + 8;
        const floorLit = rng.bool(0.58);
        const col = rng.pick(pal);
        for (let c = 0; c < 4; c++) {
          const wx = sx + 10 + c * 28;
          dCtx.fillStyle = '#0d1424';
          dCtx.fillRect(wx, y, 24, 18);
          if (floorLit && rng.bool(0.75)) {
            dCtx.fillStyle = col;
            dCtx.fillRect(wx + 1, y + 1, 22, 16);
            eCtx.fillStyle = col;
            eCtx.fillRect(wx + 1, y + 1, 22, 16);
          }
        }
      }
    } else {
      const cols = strip === 3 ? 5 : 4;
      const cellW = Math.floor(108 / cols);
      const winW = cellW - 5;
      const winH = strip === 0 ? 22 : 18;
      const litProb = strip === 0 ? 0.52 : strip === 1 ? 0.44 : 0.40;
      for (let r = 0; r < 16; r++) {
        const y = r * 32 + 7;
        for (let c = 0; c < cols; c++) {
          const wx = sx + 10 + c * cellW;
          dCtx.fillStyle = '#0c1220';
          dCtx.fillRect(wx, y, winW, winH);
          if (rng.bool(litProb)) {
            const col = rng.pick(pal);
            dCtx.fillStyle = col;
            dCtx.fillRect(wx + 1, y + 1, winW - 2, winH - 2);
            eCtx.fillStyle = col;
            eCtx.fillRect(wx + 1, y + 1, winW - 2, winH - 2);
          }
        }
      }
    }
  }

  // Unlit dark roof strip along far-left edge (u in 0..0.015)
  dCtx.fillStyle = '#171c29';
  dCtx.fillRect(0, 0, 8, 512);
  eCtx.fillStyle = '#000000';
  eCtx.fillRect(0, 0, 8, 512);

  return {
    diffuse: finalizeCanvasTexture(THREE, diffSurface.canvas, false, true),
    emissive: finalizeCanvasTexture(THREE, emisSurface.canvas, false, true),
  };
}

function buildNeonTexture(THREE) {
  const surface = createCanvas2D(512, 256);
  if (!surface) return createFallbackTexture(THREE, 0, 240, 255, false, false);
  const { canvas, ctx } = surface;

  ctx.fillStyle = '#060812';
  ctx.fillRect(0, 0, 512, 256);

  const topSigns = [
    { label: 'APEX', color: '#00f0ff', sub: 'MIDNIGHT' },
    { label: 'DRIFT', color: '#ff007f', sub: 'UNDERGROUND' },
    { label: 'TURBO', color: '#ffaa00', sub: 'NIGHT RUN' },
    { label: 'BOOST', color: '#66ff33', sub: 'OVERDRIVE' },
  ];

  for (let i = 0; i < 4; i++) {
    const x = i * 128;
    const s = topSigns[i];
    ctx.fillStyle = '#080b18';
    ctx.fillRect(x + 4, 4, 120, 120);
    ctx.strokeStyle = s.color;
    ctx.lineWidth = 4;
    ctx.strokeRect(x + 8, 8, 112, 112);
    ctx.fillStyle = s.color;
    ctx.font = 'bold 28px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(s.label, x + 64, 52);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 11px system-ui, sans-serif';
    ctx.fillText(s.sub, x + 64, 86);
    ctx.fillStyle = s.color;
    ctx.fillRect(x + 20, 100, 88, 5);
  }

  // Storefront banner (col 0)
  ctx.fillStyle = '#070a16';
  ctx.fillRect(4, 132, 120, 120);
  ctx.fillStyle = '#00f0ff';
  ctx.fillRect(10, 144, 108, 14);
  ctx.fillRect(10, 212, 108, 14);
  ctx.fillStyle = '#ff007f';
  ctx.fillRect(10, 174, 108, 22);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 16px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('NEON CORE', 64, 186);

  // Cyber bars (col 1)
  ctx.fillStyle = '#070a16';
  ctx.fillRect(132, 132, 120, 120);
  const bars = ['#00f0ff', '#ff007f', '#ffaa00', '#66ff33', '#00f0ff', '#ff007f'];
  for (let i = 0; i < 6; i++) {
    ctx.fillStyle = bars[i];
    const h = 36 + ((i * 29) % 64);
    ctx.fillRect(142 + i * 18, 240 - h, 12, h);
  }

  // Hazard roadblock chevrons (col 2)
  ctx.fillStyle = '#120814';
  ctx.fillRect(260, 132, 120, 120);
  ctx.strokeStyle = '#ff007f';
  ctx.lineWidth = 4;
  ctx.strokeRect(264, 136, 112, 112);
  ctx.fillStyle = '#ffaa00';
  for (let i = 0; i < 4; i++) ctx.fillRect(272 + i * 26, 150, 14, 84);
  ctx.fillStyle = '#ff007f';
  ctx.fillRect(268, 184, 104, 18);

  // 4 solid neon swatches (col 3)
  const swatches = ['#00f0ff', '#ff007f', '#ffaa00', '#66ff33'];
  for (let i = 0; i < 4; i++) {
    ctx.fillStyle = swatches[i];
    ctx.fillRect(384 + i * 32, 128, 32, 128);
  }

  return finalizeCanvasTexture(THREE, canvas, false, false);
}

/**
 * Generates shared procedural night textures for all world chunks (<= 512 px, power of 2).
 * Safe when document is unavailable (falls back to 1x1 DataTextures).
 * @param {typeof import('three')} THREE - Three.js namespace.
 * @returns {{
 *   asphalt: object,
 *   sidewalk: object,
 *   buildingDiffuse: object,
 *   buildingEmissive: object,
 *   neon: object,
 *   dispose: () => void
 * }} Shared texture bundle.
 */
export function createWorldTextures(THREE) {
  const rng = createRng(0x4d49444e);
  const asphalt = buildAsphaltTexture(THREE, rng);
  const sidewalk = buildSidewalkTexture(THREE, rng);
  const buildings = buildBuildingTextures(THREE, rng);
  const neon = buildNeonTexture(THREE);

  const bundle = {
    asphalt,
    sidewalk,
    buildingDiffuse: buildings.diffuse,
    buildingEmissive: buildings.emissive,
    neon,
    dispose() {
      dispose(bundle);
    },
  };
  lastCreatedBundle = bundle;
  return bundle;
}

/**
 * Disposes a texture bundle created by createWorldTextures().
 * @param {object} [bundle] - Texture bundle to dispose (defaults to last created bundle).
 */
export function dispose(bundle = lastCreatedBundle) {
  if (!bundle) return;
  const list = [
    bundle.asphalt,
    bundle.sidewalk,
    bundle.buildingDiffuse,
    bundle.buildingEmissive,
    bundle.neon,
  ];
  for (let i = 0; i < list.length; i++) {
    if (list[i] && typeof list[i].dispose === 'function') list[i].dispose();
  }
  if (bundle === lastCreatedBundle) lastCreatedBundle = null;
}
