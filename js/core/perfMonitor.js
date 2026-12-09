import { EVENTS } from './events.js';

const BUFFER_SIZE = 120;
const STATS_RECOMPUTE_INTERVAL = 0.25;

/**
 * Creates the frame performance monitor and adaptive quality controller.
 * Zero allocations in update() and getMetrics().
 * @param {object} options
 * @param {{ emit: (event: string, payload?: any) => void }} options.bus - EventBus instance.
 * @param {object} options.config - Frozen CONFIG object.
 * @param {string} [options.initialQuality='PC'] - Initial quality profile key.
 * @returns {{
 *   update: (frameDtSeconds: number, renderer?: any) => void,
 *   getMetrics: () => {
 *     fps: number,
 *     fps1Low: number,
 *     frameMs: number,
 *     drawCalls: number,
 *     triangles: number,
 *     geometries: number,
 *     textures: number,
 *     quality: string
 *   },
 *   setQuality: (profileName: string) => boolean,
 *   getQuality: () => string,
 *   setAutoAdaptive: (enabled: boolean) => void
 * }} PerfMonitor API.
 */
export function createPerfMonitor({ bus, config, initialQuality = 'PC' }) {
  const order = config.QUALITY_ORDER;
  const profiles = config.QUALITY_PROFILES;

  let currentQuality = profiles[initialQuality] ? initialQuality : 'PC';
  let autoAdaptive = true;

  const frameTimesMs = new Float32Array(BUFFER_SIZE);
  const sortScratch = new Float32Array(BUFFER_SIZE);
  let writeIdx = 0;
  let sampleCount = 0;

  let recomputeTimer = 0;
  let warmupTimer = 0;
  let lowTimer = 0;
  let highTimer = 0;

  const metrics = {
    fps: 60,
    fps1Low: 60,
    frameMs: 16.67,
    drawCalls: 0,
    triangles: 0,
    geometries: 0,
    textures: 0,
    quality: currentQuality,
  };

  /**
   * Computes average FPS and 1% low FPS from ring buffer without allocations.
   */
  function recomputeStats() {
    if (sampleCount === 0) return;

    let sumMs = 0;
    for (let i = 0; i < sampleCount; i++) {
      const ms = frameTimesMs[i];
      sortScratch[i] = ms;
      sumMs += ms;
    }

    // In-place insertion sort over active samples (sampleCount <= 120)
    for (let i = 1; i < sampleCount; i++) {
      const key = sortScratch[i];
      let j = i - 1;
      while (j >= 0 && sortScratch[j] > key) {
        sortScratch[j + 1] = sortScratch[j];
        j--;
      }
      sortScratch[j + 1] = key;
    }

    const avgMs = sumMs / sampleCount;
    metrics.frameMs = avgMs;
    metrics.fps = avgMs > 0 ? 1000 / avgMs : 0;

    // 1% slowest frames = top 1% highest frame durations
    const slowCount = Math.max(1, Math.ceil(sampleCount * 0.01));
    let slowSumMs = 0;
    const startIdx = sampleCount - slowCount;
    for (let i = startIdx; i < sampleCount; i++) {
      slowSumMs += sortScratch[i];
    }
    const slowAvgMs = slowSumMs / slowCount;
    metrics.fps1Low = slowAvgMs > 0 ? 1000 / slowAvgMs : 0;
  }

  /**
   * Finds index of quality profile in QUALITY_ORDER without allocating.
   * @param {string} name
   * @returns {number}
   */
  function getOrderIndex(name) {
    for (let i = 0; i < order.length; i++) {
      if (order[i] === name) return i;
    }
    return -1;
  }

  /**
   * Sets active quality profile and emits EVENTS.QUALITY_CHANGED if changed.
   * @param {string} profileName - Key from CONFIG.QUALITY_PROFILES.
   * @returns {boolean} True if quality changed.
   */
  function setQuality(profileName) {
    if (!profiles[profileName] || profileName === currentQuality) {
      return false;
    }
    const prev = currentQuality;
    currentQuality = profileName;
    metrics.quality = currentQuality;
    lowTimer = 0;
    highTimer = 0;
    warmupTimer = 0;
    sampleCount = 0;
    writeIdx = 0;

    if (bus && typeof bus.emit === 'function') {
      bus.emit(EVENTS.QUALITY_CHANGED, {
        prev,
        current: currentQuality,
        profile: profiles[currentQuality],
      });
    }
    return true;
  }

  /**
   * Returns current quality profile key.
   * @returns {string}
   */
  function getQuality() {
    return currentQuality;
  }

  /**
   * Enables or disables automatic adaptive quality scaling.
   * @param {boolean} enabled
   */
  function setAutoAdaptive(enabled) {
    autoAdaptive = Boolean(enabled);
    lowTimer = 0;
    highTimer = 0;
  }

  /**
   * Updates performance metrics and evaluates adaptive quality hysteresis.
   * @param {number} frameDtSeconds - Elapsed time for the last render frame in seconds.
   * @param {object} [renderer] - Optional THREE.WebGLRenderer instance.
   */
  function update(frameDtSeconds, renderer) {
    if (renderer && renderer.info) {
      const renderInfo = renderer.info.render;
      const memoryInfo = renderer.info.memory;
      if (renderInfo) {
        metrics.drawCalls = renderInfo.calls || 0;
        metrics.triangles = renderInfo.triangles || 0;
      }
      if (memoryInfo) {
        metrics.geometries = memoryInfo.geometries || 0;
        metrics.textures = memoryInfo.textures || 0;
      }
    }

    if (frameDtSeconds <= 0) return;

    // Ignore tab-switch spikes (> 0.25s) in rolling samples and timers
    const clampedDt = frameDtSeconds > 0.25 ? 0.25 : frameDtSeconds;
    const ms = clampedDt * 1000;
    frameTimesMs[writeIdx] = ms;
    writeIdx = (writeIdx + 1) % BUFFER_SIZE;
    if (sampleCount < BUFFER_SIZE) {
      sampleCount++;
    }

    recomputeTimer += clampedDt;
    if (recomputeTimer >= STATS_RECOMPUTE_INTERVAL || sampleCount <= 5) {
      recomputeTimer = 0;
      recomputeStats();
    }

    if (!autoAdaptive || frameDtSeconds > 0.25) return;

    warmupTimer += clampedDt;
    if (warmupTimer < config.PERF.WARMUP_SECONDS || sampleCount < 20) {
      return;
    }

    const idx = getOrderIndex(currentQuality);
    if (idx === -1) return;

    if (metrics.fps < config.PERF.LOW_FPS_THRESHOLD) {
      lowTimer += clampedDt;
      highTimer = 0;
      if (lowTimer >= config.PERF.LOW_FPS_DURATION && idx > 0) {
        setQuality(order[idx - 1]);
      }
    } else if (metrics.fps > config.PERF.HIGH_FPS_THRESHOLD) {
      highTimer += clampedDt;
      lowTimer = 0;
      if (highTimer >= config.PERF.HIGH_FPS_DURATION && idx < order.length - 1) {
        setQuality(order[idx + 1]);
      }
    } else {
      lowTimer = 0;
      highTimer = 0;
    }
  }

  /**
   * Returns preallocated metrics snapshot object (do not mutate externally).
   * @returns {typeof metrics}
   */
  function getMetrics() {
    return metrics;
  }

  return { update, getMetrics, setQuality, getQuality, setAutoAdaptive };
}
