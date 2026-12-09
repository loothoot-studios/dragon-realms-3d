/**
 * Procedural low-poly geometry builders and canvas livery textures for night tuner cars.
 * Forward axis: -Z, Up: +Y, Right: +X. Units: meters (m).
 */

export const WHEEL_RADIUS = 0.34;
export const WHEEL_WIDTH = 0.24;
export const FRONT_AXLE_Z = -1.36;
export const REAR_AXLE_Z = 1.36;
export const TRACK_HALF_X = 0.83;

/**
 * Clamps v to [min, max].
 * @param {number} v
 * @param {number} min
 * @param {number} max
 * @returns {number}
 */
export function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

/**
 * Formats a 24-bit hex color integer as '#rrggbb'.
 * @param {number} hex
 * @returns {string}
 */
export function hexToCss(hex) {
  return '#' + (hex & 0xffffff).toString(16).padStart(6, '0');
}

/**
 * Extracts normalized RGB components [0..1] from a 24-bit hex integer.
 * @param {number} hex
 * @param {Float32Array} out
 */
export function hexToRgb(hex, out) {
  out[0] = ((hex >> 16) & 255) / 255;
  out[1] = ((hex >> 8) & 255) / 255;
  out[2] = (hex & 255) / 255;
}

/**
 * Creates a non-indexed triangle buffer builder with normals, vertex colors, and UVs.
 * @returns {{
 *   pushTri: Function,
 *   pushQuad: Function,
 *   pushTaperBox: Function,
 *   build: (THREE: object, includeUv?: boolean) => object
 * }}
 */
export function createTriBuilder() {
  const pos = [];
  const norm = [];
  const col = [];
  const uv = [];

  function pushTri(ax, ay, az, bx, by, bz, cx, cy, cz, r, g, b, ua, va, ub, vb, uc, vc) {
    const ux = bx - ax;
    const uy = by - ay;
    const uz = bz - az;
    const vx = cx - ax;
    const vy = cy - ay;
    const vz = cz - az;
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len;
    ny /= len;
    nz /= len;

    pos.push(ax, ay, az, bx, by, bz, cx, cy, cz);
    norm.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
    col.push(r, g, b, r, g, b, r, g, b);
    uv.push(ua, va, ub, vb, uc, vc);
  }

  function pushQuad(ax, ay, az, bx, by, bz, cx, cy, cz, dx, dy, dz, r, g, b, uvMode = 'body') {
    let ua = 0; let va = 0; let ub = 1; let vb = 0;
    let uc = 1; let vc = 1; let ud = 0; let vd = 1;
    if (uvMode === 'body') {
      ua = clamp(0.5 + ax / 2.2, 0.02, 0.98);
      va = clamp(0.28 + ((az + 2.25) / 4.5) * 0.7, 0.27, 0.99);
      ub = clamp(0.5 + bx / 2.2, 0.02, 0.98);
      vb = clamp(0.28 + ((bz + 2.25) / 4.5) * 0.7, 0.27, 0.99);
      uc = clamp(0.5 + cx / 2.2, 0.02, 0.98);
      vc = clamp(0.28 + ((cz + 2.25) / 4.5) * 0.7, 0.27, 0.99);
      ud = clamp(0.5 + dx / 2.2, 0.02, 0.98);
      vd = clamp(0.28 + ((dz + 2.25) / 4.5) * 0.7, 0.27, 0.99);
    } else if (uvMode === 'carbon') {
      ua = 0.1; va = 0.05; ub = 0.4; vb = 0.05;
      uc = 0.4; vc = 0.18; ud = 0.1; vd = 0.18;
    } else if (uvMode === 'accent') {
      ua = 0.6; va = 0.05; ub = 0.9; vb = 0.05;
      uc = 0.9; vc = 0.18; ud = 0.6; vd = 0.18;
    }
    pushTri(ax, ay, az, bx, by, bz, cx, cy, cz, r, g, b, ua, va, ub, vb, uc, vc);
    pushTri(ax, ay, az, cx, cy, cz, dx, dy, dz, r, g, b, ua, va, uc, vc, ud, vd);
  }

  function pushTaperBox(x0, x1, y0, y1, z0, z1, topScaleX, topInsetZ0, topInsetZ1, r, g, b, uvMode = 'body') {
    const tx0 = x0 * topScaleX;
    const tx1 = x1 * topScaleX;
    const tz0 = z0 + topInsetZ0;
    const tz1 = z1 - topInsetZ1;
    pushQuad(tx0, y1, tz1, tx1, y1, tz1, tx1, y1, tz0, tx0, y1, tz0, r, g, b, uvMode);
    pushQuad(x0, y0, z0, x1, y0, z0, x1, y0, z1, x0, y0, z1, r, g, b, uvMode);
    pushQuad(x0, y0, z0, tx0, y1, tz0, tx1, y1, tz0, x1, y0, z0, r, g, b, uvMode);
    pushQuad(x1, y0, z1, tx1, y1, tz1, tx0, y1, tz1, x0, y0, z1, r, g, b, uvMode);
    pushQuad(x0, y0, z1, tx0, y1, tz1, tx0, y1, tz0, x0, y0, z0, r, g, b, uvMode);
    pushQuad(x1, y0, z0, tx1, y1, tz0, tx1, y1, tz1, x1, y0, z1, r, g, b, uvMode);
  }

  function build(THREE, includeUv = true) {
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geom.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
    geom.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    if (includeUv) {
      geom.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    }
    return geom;
  }

  return { pushTri, pushQuad, pushTaperBox, build };
}

/**
 * Paints the 256x256 procedural livery texture (upper: body+vinyl, lower: carbon+accent).
 * @param {CanvasRenderingContext2D} ctx2d
 * @param {object} visual
 */
export function paintBodyTexture(ctx2d, visual) {
  const w = 256;
  const bodyCss = hexToCss(visual.bodyColor);
  const accentCss = hexToCss(visual.accentColor);

  ctx2d.fillStyle = bodyCss;
  ctx2d.fillRect(0, 0, w, 192);

  const grad = ctx2d.createLinearGradient(0, 0, w, 0);
  grad.addColorStop(0, 'rgba(0,0,0,0.22)');
  grad.addColorStop(0.2, 'rgba(255,255,255,0.06)');
  grad.addColorStop(0.5, 'rgba(255,255,255,0.12)');
  grad.addColorStop(0.8, 'rgba(255,255,255,0.06)');
  grad.addColorStop(1, 'rgba(0,0,0,0.22)');
  ctx2d.fillStyle = grad;
  ctx2d.fillRect(0, 0, w, 192);

  ctx2d.fillStyle = accentCss;
  if (visual.vinylId === 'neon_stripe') {
    ctx2d.fillRect(114, 0, 28, 192);
    ctx2d.fillRect(18, 20, 10, 152);
    ctx2d.fillRect(228, 20, 10, 152);
  } else if (visual.vinylId === 'twin_stripe') {
    ctx2d.fillRect(102, 0, 16, 192);
    ctx2d.fillRect(138, 0, 16, 192);
  } else if (visual.vinylId === 'side_slash') {
    ctx2d.beginPath();
    ctx2d.moveTo(0, 150);
    ctx2d.lineTo(64, 50);
    ctx2d.lineTo(84, 50);
    ctx2d.lineTo(20, 150);
    ctx2d.closePath();
    ctx2d.fill();
    ctx2d.beginPath();
    ctx2d.moveTo(256, 150);
    ctx2d.lineTo(192, 50);
    ctx2d.lineTo(172, 50);
    ctx2d.lineTo(236, 150);
    ctx2d.closePath();
    ctx2d.fill();
  }

  ctx2d.fillStyle = '#151923';
  ctx2d.fillRect(0, 192, 128, 64);
  ctx2d.fillStyle = accentCss;
  ctx2d.fillRect(128, 192, 128, 64);
}

/**
 * Builds one low-poly wheel geometry (tire + alloy spoke rim) centered at origin.
 * @param {object} THREE
 * @param {string} rimStyle
 * @param {number} accentColor
 * @returns {object} BufferGeometry
 */
export function buildWheelGeometry(THREE, rimStyle, accentColor) {
  const b = createTriBuilder();
  const segs = 14;
  const hw = WHEEL_WIDTH * 0.5;
  const rOut = WHEEL_RADIUS;
  const rRim = WHEEL_RADIUS * 0.64;

  for (let i = 0; i < segs; i++) {
    const a0 = (i / segs) * Math.PI * 2;
    const a1 = ((i + 1) / segs) * Math.PI * 2;
    const c0 = Math.cos(a0);
    const s0 = Math.sin(a0);
    const c1 = Math.cos(a1);
    const s1 = Math.sin(a1);

    b.pushQuad(-hw, c0 * rOut, s0 * rOut, hw, c0 * rOut, s0 * rOut, hw, c1 * rOut, s1 * rOut, -hw, c1 * rOut, s1 * rOut, 0.08, 0.085, 0.1, 'none');
    b.pushQuad(hw, c0 * rRim, s0 * rRim, hw, c0 * rOut, s0 * rOut, hw, c1 * rOut, s1 * rOut, hw, c1 * rRim, s1 * rRim, 0.1, 0.11, 0.13, 'none');
    b.pushQuad(-hw, c0 * rOut, s0 * rOut, -hw, c0 * rRim, s0 * rRim, -hw, c1 * rRim, s1 * rRim, -hw, c1 * rOut, s1 * rOut, 0.07, 0.075, 0.09, 'none');
  }

  const spokes = rimStyle === 'mesh_7' ? 7 : 5;
  const rgb = new Float32Array(3);
  hexToRgb(rimStyle === 'neon_lip' ? accentColor : 0xcbd5e1, rgb);
  for (let i = 0; i < spokes; i++) {
    const a = (i / spokes) * Math.PI * 2;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const pa = -sa * 0.036;
    const pb = ca * 0.036;
    const yEnd = ca * (rRim * 0.94);
    const zEnd = sa * (rRim * 0.94);
    b.pushQuad(hw * 0.92, pa, pb, hw * 0.92, -pa, -pb, hw * 0.85, yEnd - pa * 0.6, zEnd - pb * 0.6, hw * 0.85, yEnd + pa * 0.6, zEnd + pb * 0.6, rgb[0], rgb[1], rgb[2], 'none');
    b.pushQuad(-hw * 0.92, -pa, -pb, -hw * 0.92, pa, pb, -hw * 0.85, yEnd + pa * 0.6, zEnd + pb * 0.6, -hw * 0.85, yEnd - pa * 0.6, zEnd - pb * 0.6, rgb[0] * 0.8, rgb[1] * 0.8, rgb[2] * 0.8, 'none');
  }
  return b.build(THREE, false);
}
