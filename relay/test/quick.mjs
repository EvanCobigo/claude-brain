// Makes the pages' scripts run at their real speed in the tests. In a vm context every use of a built-in name (Math, Map, ...) is looked up through
// the sandbox object, which takes far longer than in a browser, and the drawing code uses Math in every corner it lays down. As constants of the
// context's own script scope they are found at once. Date, performance and console are left out: the tests replace those.
import vm from "node:vm";
const NAMES = "Math Object Array Map Set WeakMap Number String Boolean JSON Symbol Float32Array Uint32Array Uint8Array Uint16Array Int32Array Int8Array Float64Array Uint8ClampedArray".split(" ");
const make = vm.createContext;
vm.createContext = (...a) => { const c = make(...a); vm.runInContext("const " + NAMES.map((n) => `${n} = globalThis.${n}`).join(", "), c); return c; };
