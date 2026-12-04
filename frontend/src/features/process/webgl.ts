/** Browser capability checks for the 3D process diagram. */

let cached: boolean | undefined;

/**
 * True when the browser can create a WebGL context. False in jsdom (no WebGL API) and where the GPU is blocked.
 * The probe context is released at once, so it does not count against the browser's context limit.
 */
export function hasWebGL(): boolean {
  if (cached !== undefined) return cached;
  if (typeof window === "undefined" || typeof window.WebGLRenderingContext === "undefined") return (cached = false);
  try {
    const canvas = document.createElement("canvas");
    const gl = canvas.getContext("webgl2") ?? canvas.getContext("webgl");
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
    return (cached = !!gl);
  } catch {
    return (cached = false);
  }
}

export function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
