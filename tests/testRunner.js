/**
 * Minimal zero-dependency ES Module test runner (describe, it, assert, assertClose).
 * Runs seamlessly in both browser (tests/index.html) and Node CLI.
 */

/** @type {Array<{ name: string, beforeEachFns: Array<Function>, afterEachFns: Array<Function>, tests: Array<{ name: string, fn: Function }> }>} */
const suites = [];

/** @type {{ name: string, beforeEachFns: Array<Function>, afterEachFns: Array<Function>, tests: Array<{ name: string, fn: Function }> } | null} */
let activeSuite = null;

/**
 * Registers a test suite.
 * @param {string} name - Suite name.
 * @param {() => void} fn - Suite body containing it() / beforeEach() / afterEach() calls.
 */
export function describe(name, fn) {
  const suite = {
    name,
    beforeEachFns: [],
    afterEachFns: [],
    tests: [],
  };
  const prevSuite = activeSuite;
  activeSuite = suite;
  suites.push(suite);
  try {
    fn();
  } finally {
    activeSuite = prevSuite;
  }
}

/**
 * Registers a test case inside the active suite (or an implicit root suite).
 * @param {string} name - Test description.
 * @param {() => (void | Promise<void>)} fn - Test implementation.
 */
export function it(name, fn) {
  if (!activeSuite) {
    const fallback = {
      name: 'General',
      beforeEachFns: [],
      afterEachFns: [],
      tests: [],
    };
    suites.push(fallback);
    fallback.tests.push({ name, fn });
    return;
  }
  activeSuite.tests.push({ name, fn });
}

/**
 * Registers a setup hook run before each test in the current describe() block.
 * @param {() => (void | Promise<void>)} fn
 */
export function beforeEach(fn) {
  if (activeSuite) {
    activeSuite.beforeEachFns.push(fn);
  }
}

/**
 * Registers a teardown hook run after each test in the current describe() block.
 * @param {() => (void | Promise<void>)} fn
 */
export function afterEach(fn) {
  if (activeSuite) {
    activeSuite.afterEachFns.push(fn);
  }
}

/**
 * Formats a value concisely for assertion error messages.
 * @param {*} val
 * @returns {string}
 */
function formatValue(val) {
  if (typeof val === 'string') return JSON.stringify(val);
  if (typeof val === 'number' || typeof val === 'boolean' || val === null || val === undefined) {
    return String(val);
  }
  try {
    return JSON.stringify(val);
  } catch {
    return String(val);
  }
}

/**
 * Asserts that a condition is truthy.
 * @param {*} condition - Value to evaluate.
 * @param {string} [message='Assertion failed'] - Failure message.
 */
export function assert(condition, message = 'Assertion failed') {
  if (!condition) {
    throw new Error(message);
  }
}

/**
 * Asserts strict equality (Object.is / ===).
 * @param {*} actual
 * @param {*} expected
 * @param {string} [message]
 */
assert.equal = function assertEqual(actual, expected, message) {
  if (!Object.is(actual, expected)) {
    const prefix = message ? message + ': ' : '';
    throw new Error(`${prefix}expected ${formatValue(expected)}, got ${formatValue(actual)}`);
  }
};

assert.strictEqual = assert.equal;
assert.ok = assert;

/**
 * Asserts non-strict inequality (!Object.is).
 * @param {*} actual
 * @param {*} notExpected
 * @param {string} [message]
 */
assert.notEqual = function assertNotEqual(actual, notExpected, message) {
  if (Object.is(actual, notExpected)) {
    const prefix = message ? message + ': ' : '';
    throw new Error(`${prefix}expected value not equal to ${formatValue(notExpected)}`);
  }
};

/**
 * Deep equality check for plain objects and arrays.
 * @param {*} a
 * @param {*} b
 * @returns {boolean}
 */
function isDeepEqual(a, b) {
  if (Object.is(a, b)) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') {
    return false;
  }
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!isDeepEqual(a[i], b[i])) return false;
    }
    return true;
  }
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  for (let i = 0; i < keysA.length; i++) {
    const k = keysA[i];
    if (!Object.prototype.hasOwnProperty.call(b, k)) return false;
    if (!isDeepEqual(a[k], b[k])) return false;
  }
  return true;
}

/**
 * Asserts deep structural equality between two values.
 * @param {*} actual
 * @param {*} expected
 * @param {string} [message]
 */
assert.deepEqual = function assertDeepEqual(actual, expected, message) {
  if (!isDeepEqual(actual, expected)) {
    const prefix = message ? message + ': ' : '';
    throw new Error(`${prefix}expected ${formatValue(expected)}, got ${formatValue(actual)}`);
  }
};

/**
 * Asserts that a synchronous callback throws an error.
 * @param {() => void} fn
 * @param {string} [message]
 */
assert.throws = function assertThrows(fn, message) {
  let threw = false;
  try {
    fn();
  } catch {
    threw = true;
  }
  if (!threw) {
    throw new Error(message || 'Expected function to throw an error');
  }
};

/**
 * Asserts that two finite numbers are within a given tolerance.
 * @param {number} actual - Observed value.
 * @param {number} expected - Expected target value.
 * @param {number} [tolerance=1e-3] - Maximum allowed absolute difference.
 * @param {string} [message] - Optional context message.
 */
export function assertClose(actual, expected, tolerance = 1e-3, message) {
  const valid =
    typeof actual === 'number' &&
    typeof expected === 'number' &&
    Number.isFinite(actual) &&
    Number.isFinite(expected) &&
    Math.abs(actual - expected) <= tolerance;
  if (!valid) {
    const prefix = message ? message + ': ' : '';
    throw new Error(
      `${prefix}expected ${actual} to be within +/-${tolerance} of ${expected}`
    );
  }
}

assert.close = assertClose;

/**
 * Clears all registered suites.
 */
export function clearSuites() {
  suites.length = 0;
}

/**
 * Executes all registered test suites sequentially and returns structured results.
 * @param {object} [options]
 * @param {boolean} [options.silent=false] - Suppress console output when true.
 * @returns {Promise<{
 *   total: number,
 *   passed: number,
 *   failed: number,
 *   durationMs: number,
 *   suites: Array<{ name: string, passed: number, failed: number, tests: Array<object> }>
 * }>} Summary of executed suites and tests.
 */
export async function runTests(options = {}) {
  const silent = Boolean(options.silent);
  const startAll = typeof performance !== 'undefined' ? performance.now() : Date.now();

  let total = 0;
  let passed = 0;
  let failed = 0;
  const suiteResults = [];

  for (let s = 0; s < suites.length; s++) {
    const suite = suites[s];
    const suiteReport = {
      name: suite.name,
      passed: 0,
      failed: 0,
      tests: [],
    };
    if (!silent) {
      console.log(`\n[Suite] ${suite.name}`);
    }

    for (let t = 0; t < suite.tests.length; t++) {
      const test = suite.tests[t];
      const tStart = typeof performance !== 'undefined' ? performance.now() : Date.now();
      total++;
      let errMsg = null;

      try {
        for (let b = 0; b < suite.beforeEachFns.length; b++) {
          await suite.beforeEachFns[b]();
        }
        await test.fn();
        for (let a = 0; a < suite.afterEachFns.length; a++) {
          await suite.afterEachFns[a]();
        }
        passed++;
        suiteReport.passed++;
      } catch (err) {
        failed++;
        suiteReport.failed++;
        errMsg = err && err.stack ? err.stack : String(err);
      }

      const tEnd = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const durationMs = Math.max(0, tEnd - tStart);

      suiteReport.tests.push({
        name: test.name,
        passed: errMsg === null,
        durationMs,
        error: errMsg,
      });

      if (!silent) {
        if (errMsg === null) {
          console.log(`  PASS ${test.name} (${durationMs.toFixed(1)} ms)`);
        } else {
          console.error(`  FAIL ${test.name} (${durationMs.toFixed(1)} ms)\n    ${errMsg}`);
        }
      }
    }

    suiteResults.push(suiteReport);
  }

  const endAll = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const summary = {
    total,
    passed,
    failed,
    durationMs: Math.max(0, endAll - startAll),
    suites: suiteResults,
  };

  if (!silent) {
    console.log(
      `\nResumen: ${passed}/${total} pasaron, ${failed} fallaron (${summary.durationMs.toFixed(1)} ms)`
    );
  }

  return summary;
}

/**
 * Checks if the calling ES module is the Node CLI entry point without node:* imports.
 * @param {string} metaUrl - import.meta.url of the calling module.
 * @returns {boolean}
 */
export function isMainModule(metaUrl) {
  if (
    typeof window !== 'undefined' ||
    typeof process === 'undefined' ||
    !Array.isArray(process.argv) ||
    !process.argv[1]
  ) {
    return false;
  }
  const normalized = process.argv[1].replace(/\\/g, '/');
  return metaUrl.endsWith(normalized) || decodeURIComponent(metaUrl).endsWith(normalized);
}

if (isMainModule(import.meta.url)) {
  const args = process.argv.slice(2);
  const targets = args.length > 0
    ? args
    : ['./physics.test.js', './chunks.test.js', './race.test.js', './ai_audio.test.js'];
  (async () => {
    for (let i = 0; i < targets.length; i++) {
      const target = targets[i].startsWith('.') ? targets[i] : './' + targets[i].replace(/^tests\//, '');
      await import(target);
    }
    const res = await runTests();
    if (res.failed > 0) {
      process.exitCode = 1;
    }
  })().catch((err) => {
    console.error(err);
    process.exitCode = 1;
  });
}
