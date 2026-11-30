/** True when WebGL is drawn in software (no GPU: headless browsers, some VMs): sampled light is too slow there. */
let soft: boolean | null = null;
export function softwareGl(): boolean {
  if (soft !== null) return soft;
  if (typeof document === 'undefined') return false;
  try {
    const gl = document.createElement('canvas').getContext('webgl');
    const info = gl?.getExtension('WEBGL_debug_renderer_info');
    const name = gl && info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : '';
    soft = !gl || /swiftshader|llvmpipe|software|softpipe/i.test(name);
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
  } catch { soft = true; }
  return soft;
}
