/**
 * Dedicated 2D canvas Minimap / GPS radar system ('minimap').
 * Renders rotating local road network, free-roam race beacons, active race GPS line,
 * checkpoints, and AI rivals at <= 15 Hz with zero per-frame allocations.
 * Units: meters (m), seconds (s), radians (rad).
 */

import { CONFIG } from '../core/config.js';
import { EVENTS } from '../core/events.js';
import { GAME_STATES } from '../core/gameState.js';

const DEFAULT_CSS_SIZE = 152;
const VIEW_RANGE_METERS = 240;
const TWO_PI = Math.PI * 2;

/**
 * Clamps a numeric value to [min, max].
 * @param {number} v
 * @param {number} min
 * @param {number} max
 * @returns {number}
 */
function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

/**
 * Creates the Minimap / GPS GameSystem mounted inside #hud-minimap-slot (or #hud-top-left).
 * @returns {{
 *   init: (ctx: object) => void,
 *   update: (dt: number) => void,
 *   render: (alpha: number) => void,
 *   dispose: () => void
 * }} Minimap GameSystem instance.
 */
export function createMinimap() {
  /** @type {object | null} */
  let ctx = null;
  /** @type {HTMLDivElement | null} */
  let wrapEl = null;
  /** @type {HTMLCanvasElement | null} */
  let canvas = null;
  /** @type {CanvasRenderingContext2D | null} */
  let g = null;

  /** @type {Array<() => void>} */
  const unsubs = [];

  // Flat cached road segments: [x1, z1, x2, z2, width] * segCount
  let roadSegs = new Float32Array(512 * 5);
  let roadSegCount = 0;
  /** @type {object | null} */
  let cachedGraphRef = null;
  let cachedNodeCount = -1;
  let cachedEdgeCount = -1;

  /** @type {Array<{ x: number, z: number, heading?: number, radius?: number, isFinish?: boolean }> | null} */
  let activeRaceCheckpoints = null;
  let activeRaceType = 'circuit';

  let minUpdateDt = CONFIG.HUD.MIN_UPDATE_DT;
  let accum = 0;
  let visible = true;
  let pulsePhase = 0;

  let cssSize = DEFAULT_CSS_SIZE;
  let dpr = 1;

  /**
   * Ensures the minimap wrapper is mounted in the HUD slot regardless of system init order.
   */
  function ensureMounted() {
    if (!wrapEl || typeof document === 'undefined') return;
    if (wrapEl.parentNode && wrapEl.isConnected) return;

    const slot =
      document.getElementById('hud-minimap-slot') ||
      document.querySelector('.hud-minimap-slot') ||
      document.getElementById('hud-top-left') ||
      document.getElementById('hud-root');

    if (slot) {
      if (slot.id === 'hud-top-left' && slot.firstChild) {
        slot.insertBefore(wrapEl, slot.firstChild);
      } else {
        slot.appendChild(wrapEl);
      }
      sizeCanvas();
    }
  }

  /**
   * Resizes the backing store of the 2D canvas using capped DPR (<= 2).
   */
  function sizeCanvas() {
    if (!canvas || typeof window === 'undefined') return;
    const nextDpr = Math.min(window.devicePixelRatio || 1, 2);
    const rectSize = (wrapEl && wrapEl.clientWidth) || canvas.clientWidth || DEFAULT_CSS_SIZE;
    const logical = rectSize > 32 ? rectSize : DEFAULT_CSS_SIZE;
    const targetPx = Math.round(logical * nextDpr);

    if (canvas.width !== targetPx || canvas.height !== targetPx || dpr !== nextDpr) {
      canvas.width = targetPx;
      canvas.height = targetPx;
      cssSize = logical;
      dpr = nextDpr;
    }
  }

  /**
   * Rebuilds flat road segment buffer only when the world road graph changes.
   * @param {object} graph - Road graph `{ nodes, edges }`.
   */
  function rebuildRoadCache(graph) {
    if (!graph || !Array.isArray(graph.nodes) || !Array.isArray(graph.edges)) {
      roadSegCount = 0;
      return;
    }
    const nodes = graph.nodes;
    const edges = graph.edges;
    if (
      graph === cachedGraphRef &&
      nodes.length === cachedNodeCount &&
      edges.length === cachedEdgeCount
    ) {
      return;
    }

    cachedGraphRef = graph;
    cachedNodeCount = nodes.length;
    cachedEdgeCount = edges.length;

    /** @type {Record<string, { x: number, z: number }>} */
    const nodeLookup = Object.create(null);
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      if (n && n.id !== undefined) {
        nodeLookup[n.id] = n;
      }
    }

    const needed = edges.length * 5;
    if (roadSegs.length < needed) {
      roadSegs = new Float32Array(Math.max(needed, roadSegs.length * 2));
    }

    let count = 0;
    for (let i = 0; i < edges.length; i++) {
      const e = edges[i];
      if (!e) continue;
      const a = nodeLookup[e.from];
      const b = nodeLookup[e.to];
      if (!a || !b) continue;
      const base = count * 5;
      roadSegs[base] = a.x;
      roadSegs[base + 1] = a.z;
      roadSegs[base + 2] = b.x;
      roadSegs[base + 3] = b.z;
      roadSegs[base + 4] = e.width || CONFIG.WORLD.ROAD_WIDTH;
      count++;
    }
    roadSegCount = count;
  }

  /**
   * Updates visibility for GAME_STATES (hidden in MENU, GARAGE, MAP).
   * @param {string} stateName
   */
  function applyStateVisibility(stateName) {
    const shouldShow =
      stateName === GAME_STATES.FREE_ROAM || stateName === GAME_STATES.RACE;
    if (shouldShow === visible && wrapEl) return;
    visible = shouldShow;
    if (!wrapEl) return;
    if (visible) {
      wrapEl.classList.remove('is-hidden');
    } else {
      wrapEl.classList.add('is-hidden');
    }
  }

  /**
   * Renders the radar frame onto the 2D canvas with zero object/array allocations.
   * Player sits at center pointing UP; map rotates by player heading.
   */
  function drawRadar() {
    if (!g || !canvas || !ctx) return;

    const size = cssSize;
    const cx = size * 0.5;
    const cy = size * 0.5;
    const outerR = Math.max(24, size * 0.5 - 3);
    const edgeMarkerR = outerR - 6;
    const scale = outerR / VIEW_RANGE_METERS;

    const carSys = typeof ctx.getSystem === 'function' ? ctx.getSystem('playerCar') : null;
    const carState = carSys && typeof carSys.getState === 'function' ? carSys.getState() : null;
    const px = carState && carState.position ? carState.position.x : 0;
    const pz = carState && carState.position ? carState.position.z : 0;
    const heading = carState ? carState.heading || 0 : 0;

    const cosH = Math.cos(heading);
    const sinH = Math.sin(heading);

    const worldSys = typeof ctx.getSystem === 'function' ? ctx.getSystem('world') : null;
    if (worldSys && worldSys.roads && typeof worldSys.roads.getGraph === 'function') {
      rebuildRoadCache(worldSys.roads.getGraph());
    }

    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, size, size);

    // Circular radar background + clip
    g.save();
    g.beginPath();
    g.arc(cx, cy, outerR, 0, TWO_PI);
    g.fillStyle = 'rgba(5, 8, 18, 0.92)';
    g.fill();
    g.clip();

    // Subtle concentric range rings
    g.lineWidth = 1;
    g.strokeStyle = 'rgba(0, 229, 255, 0.12)';
    g.beginPath();
    g.arc(cx, cy, outerR * 0.5, 0, TWO_PI);
    g.stroke();

    // 1. Nearby road segments (world -> player-aligned radar coords)
    // Heading convention: forward = (-sinH, -cosH), right = (cosH, -sinH).
    // Screen coords: sx = cx + (dx*cosH - dz*sinH)*scale, sy = cy + (dx*sinH + dz*cosH)*scale.
    const cullRange = VIEW_RANGE_METERS + 220;
    if (roadSegCount > 0) {
      // Road casing
      g.lineCap = 'round';
      g.strokeStyle = 'rgba(26, 38, 68, 0.95)';
      g.lineWidth = Math.max(3.5, CONFIG.WORLD.ROAD_WIDTH * scale + 1.6);
      g.beginPath();
      for (let i = 0; i < roadSegCount; i++) {
        const base = i * 5;
        const x1 = roadSegs[base] - px;
        const z1 = roadSegs[base + 1] - pz;
        const x2 = roadSegs[base + 2] - px;
        const z2 = roadSegs[base + 3] - pz;
        if (
          (x1 < -cullRange && x2 < -cullRange) ||
          (x1 > cullRange && x2 > cullRange) ||
          (z1 < -cullRange && z2 < -cullRange) ||
          (z1 > cullRange && z2 > cullRange)
        ) {
          continue;
        }
        const sx1 = cx + (x1 * cosH - z1 * sinH) * scale;
        const sy1 = cy + (x1 * sinH + z1 * cosH) * scale;
        const sx2 = cx + (x2 * cosH - z2 * sinH) * scale;
        const sy2 = cy + (x2 * sinH + z2 * cosH) * scale;
        g.moveTo(sx1, sy1);
        g.lineTo(sx2, sy2);
      }
      g.stroke();

      // Road asphalt center fill
      g.strokeStyle = 'rgba(92, 118, 168, 0.78)';
      g.lineWidth = Math.max(2, CONFIG.WORLD.ROAD_WIDTH * scale);
      g.beginPath();
      for (let i = 0; i < roadSegCount; i++) {
        const base = i * 5;
        const x1 = roadSegs[base] - px;
        const z1 = roadSegs[base + 1] - pz;
        const x2 = roadSegs[base + 2] - px;
        const z2 = roadSegs[base + 3] - pz;
        if (
          (x1 < -cullRange && x2 < -cullRange) ||
          (x1 > cullRange && x2 > cullRange) ||
          (z1 < -cullRange && z2 < -cullRange) ||
          (z1 > cullRange && z2 > cullRange)
        ) {
          continue;
        }
        const sx1 = cx + (x1 * cosH - z1 * sinH) * scale;
        const sy1 = cy + (x1 * sinH + z1 * cosH) * scale;
        const sx2 = cx + (x2 * cosH - z2 * sinH) * scale;
        const sy2 = cy + (x2 * sinH + z2 * cosH) * scale;
        g.moveTo(sx1, sy1);
        g.lineTo(sx2, sy2);
      }
      g.stroke();
    }

    const currentState =
      ctx.state && typeof ctx.state.getState === 'function'
        ? ctx.state.getState()
        : GAME_STATES.FREE_ROAM;
    const cfg = ctx.config || CONFIG;
    const raceTypes = cfg.RACE.TYPES;

    // 2. FREE_ROAM: draw race beacons with discipline color & border clamping
    if (currentState === GAME_STATES.FREE_ROAM) {
      const beaconsSys = typeof ctx.getSystem === 'function' ? ctx.getSystem('beacons') : null;
      const beacons =
        beaconsSys && typeof beaconsSys.getBeacons === 'function'
          ? beaconsSys.getBeacons()
          : null;

      if (beacons && beacons.length > 0) {
        const pulse = 0.5 + 0.5 * Math.sin(pulsePhase);
        for (let i = 0; i < beacons.length; i++) {
          const b = beacons[i];
          if (!b) continue;
          const typeMeta = raceTypes[b.type] || raceTypes.circuit;
          const color = typeMeta ? typeMeta.colorHex : '#00f0ff';

          const dx = b.x - px;
          const dz = b.z - pz;
          let rx = (dx * cosH - dz * sinH) * scale;
          let ry = (dx * sinH + dz * cosH) * scale;
          const distPx = Math.hypot(rx, ry);
          const clamped = distPx > edgeMarkerR;

          if (clamped && distPx > 0.001) {
            const inv = edgeMarkerR / distPx;
            rx *= inv;
            ry *= inv;
          }

          const bx = cx + rx;
          const by = cy + ry;

          g.globalAlpha = b.locked ? 0.42 : 1.0;
          if (!clamped) {
            g.lineWidth = 1.5;
            g.strokeStyle = color;
            g.beginPath();
            g.arc(bx, by, 5.2 + pulse * 1.8, 0, TWO_PI);
            g.stroke();
          }

          g.fillStyle = color;
          g.beginPath();
          g.arc(bx, by, clamped ? 3.2 : 3.8, 0, TWO_PI);
          g.fill();
        }
        g.globalAlpha = 1.0;
      }
    }

    // 3. RACE: GPS line, active + next checkpoints, and rival triangles
    if (currentState === GAME_STATES.RACE) {
      const raceSys = typeof ctx.getSystem === 'function' ? ctx.getSystem('raceManager') : null;
      const rState =
        raceSys && typeof raceSys.getActiveRaceState === 'function'
          ? raceSys.getActiveRaceState()
          : null;

      if (rState && rState.type) {
        activeRaceType = rState.type;
      }
      const typeMeta = raceTypes[activeRaceType] || raceTypes.circuit;
      const accentHex = typeMeta ? typeMeta.colorHex : '#00f0ff';

      const cps = activeRaceCheckpoints;
      if (cps && cps.length > 0 && rState && rState.active) {
        const cpIdx = clamp(rState.checkpointIndex | 0, 0, cps.length - 1);
        const activeCp = cps[cpIdx];

        let nextIdx = -1;
        if (cpIdx + 1 < cps.length) {
          nextIdx = cpIdx + 1;
        } else if (rState.totalLaps > 1 && rState.lap < rState.totalLaps) {
          nextIdx = 0;
        }

        if (activeCp) {
          const adx = activeCp.x - px;
          const adz = activeCp.z - pz;
          const rawAx = (adx * cosH - adz * sinH) * scale;
          const rawAy = (adx * sinH + adz * cosH) * scale;

          // Preview segment from active checkpoint to next checkpoint
          if (nextIdx >= 0 && cps[nextIdx]) {
            const nextCp = cps[nextIdx];
            const ndx = nextCp.x - px;
            const ndz = nextCp.z - pz;
            const rawNx = (ndx * cosH - ndz * sinH) * scale;
            const rawNy = (ndx * sinH + ndz * cosH) * scale;

            g.strokeStyle = 'rgba(0, 229, 255, 0.35)';
            g.lineWidth = 1.6;
            g.beginPath();
            g.moveTo(cx + rawAx, cy + rawAy);
            g.lineTo(cx + rawNx, cy + rawNy);
            g.stroke();

            g.fillStyle = 'rgba(241, 245, 255, 0.65)';
            g.beginPath();
            g.arc(cx + rawNx, cy + rawNy, 3.2, 0, TWO_PI);
            g.fill();
          }

          // Neon GPS line from player center to active checkpoint
          g.strokeStyle = accentHex;
          g.lineWidth = 2.4;
          g.beginPath();
          g.moveTo(cx, cy);
          g.lineTo(cx + rawAx, cy + rawAy);
          g.stroke();

          // Active checkpoint ring (clamped onto edge if out of radar bounds)
          let dispX = rawAx;
          let dispY = rawAy;
          const distA = Math.hypot(dispX, dispY);
          if (distA > edgeMarkerR && distA > 0.001) {
            const inv = edgeMarkerR / distA;
            dispX *= inv;
            dispY *= inv;
          }

          const cpColor = activeCp.isFinish ? '#ffb300' : accentHex;
          const pulse = 0.5 + 0.5 * Math.sin(pulsePhase * 1.4);

          g.strokeStyle = cpColor;
          g.lineWidth = 2;
          g.beginPath();
          g.arc(cx + dispX, cy + dispY, 5.5 + pulse * 2.0, 0, TWO_PI);
          g.stroke();

          g.fillStyle = '#f1f5ff';
          g.beginPath();
          g.arc(cx + dispX, cy + dispY, 2.8, 0, TWO_PI);
          g.fill();
        }
      }

      // Rival vehicles
      const rivals =
        raceSys && typeof raceSys.getRivals === 'function' ? raceSys.getRivals() : null;
      if (rivals && rivals.length > 0) {
        for (let i = 0; i < rivals.length; i++) {
          const rv = rivals[i];
          if (!rv) continue;
          const rdx = rv.x - px;
          const rdz = rv.z - pz;
          let rx = (rdx * cosH - rdz * sinH) * scale;
          let ry = (rdx * sinH + rdz * cosH) * scale;
          const distR = Math.hypot(rx, ry);
          if (distR > edgeMarkerR && distR > 0.001) {
            const inv = edgeMarkerR / distR;
            rx *= inv;
            ry *= inv;
          }

          const sx = cx + rx;
          const sy = cy + ry;
          // Rival relative heading on player-up radar: relAngle = heading - rv.heading
          const relAngle = heading - (rv.heading || 0);
          const cosR = Math.cos(relAngle);
          const sinR = Math.sin(relAngle);

          // Oriented triangle pointing along rival's forward direction
          const tipX = sx + sinR * 5.2;
          const tipY = sy - cosR * 5.2;
          const leftX = sx - sinR * 3.5 - cosR * 3.2;
          const leftY = sy + cosR * 3.5 - sinR * 3.2;
          const rightX = sx - sinR * 3.5 + cosR * 3.2;
          const rightY = sy + cosR * 3.5 + sinR * 3.2;

          g.fillStyle = rv.colorHex || '#ff2a85';
          g.strokeStyle = '#050712';
          g.lineWidth = 1;
          g.beginPath();
          g.moveTo(tipX, tipY);
          g.lineTo(leftX, leftY);
          g.lineTo(rightX, rightY);
          g.closePath();
          g.fill();
          g.stroke();
        }
      }
    }

    // 4. Player center arrow (always pointing UP)
    g.fillStyle = '#00e5ff';
    g.strokeStyle = '#050712';
    g.lineWidth = 1.4;
    g.beginPath();
    g.moveTo(cx, cy - 6.5);
    g.lineTo(cx - 4.8, cy + 5.2);
    g.lineTo(cx, cy + 2.6);
    g.lineTo(cx + 4.8, cy + 5.2);
    g.closePath();
    g.fill();
    g.stroke();

    // 5. North ('N') compass indicator along bezel
    // World North is (dx = 0, dz = -1) -> rx = +sinH, ry = -cosH
    const northR = outerR - 8.5;
    const nx = cx + sinH * northR;
    const ny = cy - cosH * northR;
    g.fillStyle = '#ff2a85';
    g.font = '800 9px system-ui, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('N', nx, ny);

    g.restore();
  }

  function onWindowResize() {
    sizeCanvas();
  }

  /**
   * Initializes minimap canvas and EventBus listeners.
   * @param {object} context - Shared GameContext.
   */
  function init(context) {
    ctx = context;
    const cfg = (ctx && ctx.config) || CONFIG;
    minUpdateDt = cfg.HUD.MIN_UPDATE_DT;

    if (typeof document !== 'undefined') {
      wrapEl = document.createElement('div');
      wrapEl.className = 'hud-minimap-wrap';

      canvas = document.createElement('canvas');
      canvas.className = 'hud-minimap-canvas';
      canvas.setAttribute('aria-label', 'Minimapa GPS');
      g = canvas.getContext('2d');

      wrapEl.appendChild(canvas);
      ensureMounted();
    }

    if (typeof window !== 'undefined') {
      window.addEventListener('resize', onWindowResize);
    }

    if (ctx && ctx.state && typeof ctx.state.getState === 'function') {
      applyStateVisibility(ctx.state.getState());
    }

    const bus = ctx && ctx.bus;
    if (bus && typeof bus.on === 'function') {
      unsubs.push(
        bus.on(EVENTS.STATE_CHANGED, (payload) => {
          if (!payload || !payload.current) return;
          applyStateVisibility(payload.current);
          if (payload.current === GAME_STATES.FREE_ROAM) {
            activeRaceCheckpoints = null;
          }
          accum = minUpdateDt;
        })
      );

      unsubs.push(
        bus.on(EVENTS.RACE_START, (payload) => {
          if (!payload) return;
          activeRaceCheckpoints = Array.isArray(payload.checkpoints) ? payload.checkpoints : null;
          activeRaceType = payload.type || 'circuit';
          accum = minUpdateDt;
        })
      );

      unsubs.push(
        bus.on(EVENTS.RACE_ABORT, () => {
          activeRaceCheckpoints = null;
          accum = minUpdateDt;
        })
      );

      unsubs.push(
        bus.on(EVENTS.CHUNK_LOADED, () => {
          cachedNodeCount = -1;
        })
      );
    }

    accum = minUpdateDt;
  }

  /**
   * Redraws minimap at <= 15 Hz with zero per-frame allocations.
   * @param {number} dt - Fixed step duration in seconds.
   */
  function update(dt) {
    if (!ctx) return;
    pulsePhase += dt * 4.2;
    if (pulsePhase > TWO_PI) {
      pulsePhase -= TWO_PI;
    }

    accum += dt;
    if (accum < minUpdateDt) return;
    accum = 0;

    ensureMounted();
    if (!visible) return;

    sizeCanvas();
    drawRadar();
  }

  /**
   * Optional render hook (no-op, radar draws at <= 15 Hz in fixed update).
   * @param {number} alpha - Interpolation factor in [0, 1).
   */
  function render(alpha) {
    void alpha;
  }

  /**
   * Unsubscribes listeners and removes minimap DOM nodes.
   */
  function dispose() {
    for (let i = 0; i < unsubs.length; i++) {
      unsubs[i]();
    }
    unsubs.length = 0;

    if (typeof window !== 'undefined') {
      window.removeEventListener('resize', onWindowResize);
    }
    if (wrapEl && wrapEl.parentNode) {
      wrapEl.parentNode.removeChild(wrapEl);
    }
    wrapEl = null;
    canvas = null;
    g = null;
    cachedGraphRef = null;
    activeRaceCheckpoints = null;
    ctx = null;
  }

  return { init, update, render, dispose };
}
