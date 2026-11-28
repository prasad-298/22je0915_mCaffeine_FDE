// Minimal subset of the Vitest API mapped onto node:test + node:assert.
import { describe as d, it as i, before } from "node:test";
import assert from "node:assert/strict";
import util from "node:util";

export const describe = d;
export const beforeAll = (fn) => before(fn);
export const it = Object.assign((name, fn) => i(name, fn), {
  each: (cases) => (name, fn) => cases.forEach((c) => i(util.format(name.replace(/%j/g, "%o"), c), () => fn(c))),
});

const MATCHER = Symbol("matcher");
const isMatcher = (v) => v && typeof v === "object" && v[MATCHER];
function equals(a, b) {
  if (isMatcher(b)) return b.test(a);
  if (Object.is(a, b)) return true;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, k) => equals(x, b[k]));
  if (a && b && typeof a === "object" && typeof b === "object") {
    const ka = Object.keys(a).filter((k) => a[k] !== undefined), kb = Object.keys(b).filter((k) => b[k] !== undefined);
    return ka.length === kb.length && kb.every((k) => equals(a[k], b[k]));
  }
  return false;
}
function partial(a, b) {
  if (isMatcher(b)) return b.test(a);
  if (b && typeof b === "object" && !Array.isArray(b)) return a != null && typeof a === "object" && Object.keys(b).every((k) => partial(a[k], b[k]));
  if (Array.isArray(b)) return Array.isArray(a) && a.length === b.length && b.every((x, k) => partial(a[k], x));
  return Object.is(a, b);
}
const show = (v) => util.inspect(v, { depth: 6 });

function matchers(actual, msg, negate) {
  const check = (ok, text) => { if (ok === negate) assert.fail(`${msg ? msg + ": " : ""}expected ${show(actual)} ${negate ? "not " : ""}${text}`); };
  return {
    toBe: (e) => check(Object.is(actual, e), `to be ${show(e)}`),
    toEqual: (e) => check(equals(actual, e), `to equal ${show(e)}`),
    toBeNull: () => check(actual === null, "to be null"),
    toBeTruthy: () => check(!!actual, "to be truthy"),
    toHaveLength: (n) => check(actual?.length === n, `to have length ${n}`),
    toMatchObject: (e) => check(partial(actual, e), `to match object ${show(e)}`),
    toContain: (e) => check(actual?.includes?.(e), `to contain ${show(e)}`),
    toMatch: (re) => check(typeof actual === "string" && (re instanceof RegExp ? re.test(actual) : actual.includes(re)), `to match ${re}`),
  };
}
export const expect = Object.assign(
  (actual, msg) => ({ ...matchers(actual, msg, false), not: matchers(actual, msg, true) }),
  { arrayContaining: (items) => ({ [MATCHER]: true, test: (a) => Array.isArray(a) && items.every((x) => a.some((y) => equals(y, x))) }) },
);
