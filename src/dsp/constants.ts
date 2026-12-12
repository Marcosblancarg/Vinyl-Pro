// Physical constants of the 12" LP disc, mastering lathe, and 9" Baerwald tonearm (SI units).

export const TAU = Math.PI * 2;
export const SQ2 = Math.SQRT2;
export const IS2 = Math.SQRT1_2;
export const G_ACCEL = 9.80665;
export const E_VINYL = 3.4e9; // Reduced Young's modulus E/(1-nu^2) of PVC against diamond (Pa)

// Nominal speeds
export const RPM33 = 100 / 3;
export const RPM45 = 45;
export const RPM78 = 78;
export const W33 = (TAU * RPM33) / 60;
export const REV_SECONDS = 60 / RPM33; // 1.8 s per revolution at 33 1/3 RPM

// 12" LP Geometry (metres)
export const R_DISC = 0.1508;
export const R_LEADIN = 0.1490;
export const R_PROGRAM = 0.1463;
export const R_PROGRAM_MIN = 0.0603;
export const R_LOCK = 0.0532;
export const R_LABEL = 0.0500;

// Groove geometry: 90-degree V, walls at 45 degrees.
export const GROOVE_W = 30e-6;
export const LAND_MIN = 15e-6;
export const TAB_PER_REV = 64;

// Tonearm (9" S-shaped Baerwald alignment, nulls at 66.0 / 120.9 mm)
export const ARM_LE = 0.2286;
export const ARM_D = Math.sqrt(ARM_LE * ARM_LE - 0.066 * 0.1209);
export const ARM_BETA = Math.asin((0.066 + 0.1209) / (2 * ARM_LE));
export const PIVOT_ANG = (27 * Math.PI) / 180;
export const PIVOT_X = ARM_D * Math.cos(PIVOT_ANG);
export const PIVOT_Y = ARM_D * Math.sin(PIVOT_ANG);

export function alphaForRadius(r: number): number {
  const c = (ARM_D * ARM_D + ARM_LE * ARM_LE - r * r) / (2 * ARM_D * ARM_LE);
  return PIVOT_ANG + Math.PI + Math.acos(Math.max(-1, Math.min(1, c)));
}

export function stylusXY(alpha: number): [number, number] {
  return [PIVOT_X + ARM_LE * Math.cos(alpha), PIVOT_Y + ARM_LE * Math.sin(alpha)];
}

export const ALPHA_REST = alphaForRadius(0.172);
export const ALPHA_MIN = alphaForRadius(0.049);

export function grooveRadius(rTab: Float64Array, theta: number): number {
  const x = theta * (TAB_PER_REV / TAU);
  const n = rTab.length;
  if (x <= 0) return rTab[0];
  if (x >= n - 1) return rTab[n - 1];
  const i = Math.floor(x);
  const f = x - i;
  const p1 = rTab[i];
  const p2 = rTab[i + 1];
  const p0 = i > 0 ? rTab[i - 1] : 2 * p1 - p2;
  const p3 = i + 2 < n ? rTab[i + 2] : 2 * p2 - p1;
  return (
    p1 +
    0.5 *
      f *
      (p2 -
        p0 +
        f * (2 * p0 - 5 * p1 + 4 * p2 - p3 + f * (3 * (p1 - p2) + p3 - p0)))
  );
}

export function thetaForRadius(rTab: Float64Array, r: number): number {
  let lo = 0;
  let hi = rTab.length - 1;
  if (r >= rTab[0]) return 0;
  if (r <= rTab[hi]) return (hi * TAU) / TAB_PER_REV;
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (rTab[m] > r) lo = m;
    else hi = m;
  }
  const d = rTab[lo] - rTab[hi];
  return ((lo + (d > 0 ? (rTab[lo] - r) / d : 0)) * TAU) / TAB_PER_REV;
}
