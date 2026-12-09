/**
 * Indexed BufferGeometry accumulator and shared instanced prop geometries
 * for procedural night city chunks.
 */

/**
 * Creates a reusable indexed BufferGeometry accumulator avoiding intermediate Mesh allocations.
 * @param {typeof import('three')} THREE - Three.js namespace.
 * @param {number} maxVerts - Maximum vertex capacity.
 * @param {number} maxIndices - Maximum index capacity.
 * @param {boolean} withColors - Whether to allocate a vertex color attribute.
 * @returns {{
 *   pushQuad: Function,
 *   addBox: Function,
 *   toGeometry: () => THREE.BufferGeometry | null,
 *   reset: () => void,
 *   getTriCount: () => number
 * }} Geometry builder API.
 */
export function createGeomBuilder(THREE, maxVerts, maxIndices, withColors) {
  const pos = new Float32Array(maxVerts * 3);
  const norm = new Float32Array(maxVerts * 3);
  const uv = new Float32Array(maxVerts * 2);
  const col = withColors ? new Float32Array(maxVerts * 3) : null;
  const idx = new Uint16Array(maxIndices);
  let vCount = 0;
  let iCount = 0;

  function pushVert(x, y, z, nx, ny, nz, u, v, r, g, b) {
    if (vCount >= maxVerts) return vCount - 1;
    const p3 = vCount * 3;
    const p2 = vCount * 2;
    pos[p3] = x;
    pos[p3 + 1] = y;
    pos[p3 + 2] = z;
    norm[p3] = nx;
    norm[p3 + 1] = ny;
    norm[p3 + 2] = nz;
    uv[p2] = u;
    uv[p2 + 1] = v;
    if (col) {
      col[p3] = r;
      col[p3 + 1] = g;
      col[p3 + 2] = b;
    }
    return vCount++;
  }

  function pushQuad(
    x0, y0, z0, u0, v0,
    x1, y1, z1, u1, v1,
    x2, y2, z2, u2, v2,
    x3, y3, z3, u3, v3,
    nx, ny, nz, r = 1, g = 1, b = 1
  ) {
    if (vCount + 4 > maxVerts || iCount + 6 > maxIndices) return;
    const base = vCount;
    pushVert(x0, y0, z0, nx, ny, nz, u0, v0, r, g, b);
    pushVert(x1, y1, z1, nx, ny, nz, u1, v1, r, g, b);
    pushVert(x2, y2, z2, nx, ny, nz, u2, v2, r, g, b);
    pushVert(x3, y3, z3, nx, ny, nz, u3, v3, r, g, b);
    idx[iCount++] = base;
    idx[iCount++] = base + 1;
    idx[iCount++] = base + 2;
    idx[iCount++] = base;
    idx[iCount++] = base + 2;
    idx[iCount++] = base + 3;
  }

  function addBox(
    minX, minY, minZ, maxX, maxY, maxZ,
    u0, u1, vTileY, vTileX,
    roofU0, roofU1,
    r, g, b, skipBottom = true
  ) {
    // Top (+Y)
    pushQuad(
      minX, maxY, minZ, roofU0, 0.05,
      minX, maxY, maxZ, roofU0, 0.45,
      maxX, maxY, maxZ, roofU1, 0.45,
      maxX, maxY, minZ, roofU1, 0.05,
      0, 1, 0, r, g, b
    );
    // Front (+Z)
    pushQuad(
      minX, minY, maxZ, u0, 0,
      maxX, minY, maxZ, u1, 0,
      maxX, maxY, maxZ, u1, vTileY,
      minX, maxY, maxZ, u0, vTileY,
      0, 0, 1, r, g, b
    );
    // Back (-Z)
    pushQuad(
      maxX, minY, minZ, u0, 0,
      minX, minY, minZ, u1, 0,
      minX, maxY, minZ, u1, vTileY,
      maxX, maxY, minZ, u0, vTileY,
      0, 0, -1, r, g, b
    );
    // Right (+X)
    pushQuad(
      maxX, minY, maxZ, u0, 0,
      maxX, minY, minZ, u1, 0,
      maxX, maxY, minZ, u1, vTileY,
      maxX, maxY, maxZ, u0, vTileY,
      1, 0, 0, r, g, b
    );
    // Left (-X)
    pushQuad(
      minX, minY, minZ, u0, 0,
      minX, minY, maxZ, u1, 0,
      minX, maxY, maxZ, u1, vTileY,
      minX, maxY, minZ, u0, vTileY,
      -1, 0, 0, r, g, b
    );
    if (!skipBottom) {
      pushQuad(
        minX, minY, maxZ, roofU0, 0.05,
        minX, minY, minZ, roofU0, 0.45,
        maxX, minY, minZ, roofU1, 0.45,
        maxX, minY, maxZ, roofU1, 0.05,
        0, -1, 0, r, g, b
      );
    }
    void vTileX;
  }

  function toGeometry() {
    if (vCount === 0 || iCount === 0) return null;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos.slice(0, vCount * 3), 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(norm.slice(0, vCount * 3), 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv.slice(0, vCount * 2), 2));
    if (col) {
      geo.setAttribute('color', new THREE.BufferAttribute(col.slice(0, vCount * 3), 3));
    }
    geo.setIndex(new THREE.BufferAttribute(idx.slice(0, iCount), 1));
    geo.computeBoundingSphere();
    return geo;
  }

  function reset() {
    vCount = 0;
    iCount = 0;
  }

  return { pushQuad, addBox, toGeometry, reset, getTriCount: () => (iCount / 3) | 0 };
}

/**
 * Builds shared base geometries for instanced streetlights and bollards (dimensions in meters).
 * @param {typeof import('three')} THREE - Three.js namespace.
 * @returns {{ lampPoleGeo: THREE.BufferGeometry, lampGlowGeo: THREE.BufferGeometry, bollardGeo: THREE.BufferGeometry }}
 */
export function createPropGeometries(THREE) {
  const poleBuilder = createGeomBuilder(THREE, 96, 144, false);
  poleBuilder.addBox(-0.14, 0, -0.14, 0.14, 6.2, 0.14, 0.02, 0.08, 1, 1, 0.02, 0.08, 1, 1, 1, true);
  poleBuilder.addBox(-0.1, 5.9, -0.1, 2.2, 6.14, 0.1, 0.02, 0.08, 1, 1, 0.02, 0.08, 1, 1, 1, false);
  const lampPoleGeo = poleBuilder.toGeometry();

  const glowBuilder = createGeomBuilder(THREE, 48, 72, false);
  glowBuilder.addBox(1.2, 5.78, -0.18, 2.15, 5.9, 0.18, 0.76, 0.80, 0.45, 0.45, 0.76, 0.80, 1, 1, 1, false);
  const lampGlowGeo = glowBuilder.toGeometry();

  const bollardBuilder = createGeomBuilder(THREE, 48, 72, false);
  bollardBuilder.addBox(-0.14, 0.16, -0.14, 0.14, 1.05, 0.14, 0.82, 0.86, 0.45, 0.45, 0.82, 0.86, 1, 1, 1, true);
  const bollardGeo = bollardBuilder.toGeometry();

  return { lampPoleGeo, lampGlowGeo, bollardGeo };
}
