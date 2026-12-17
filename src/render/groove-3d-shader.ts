export const GROOVE_3D_VERT = `#version 300 es
precision highp float;

in vec2 a_pos;
out vec2 v_uv;

void main() {
  v_uv = a_pos * 0.5 + 0.5;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

export const GROOVE_3D_FRAG = `#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 outColor;

uniform vec2 u_res;
uniform sampler2D u_waveTex;
uniform float u_scrollPhase;
uniform float u_tipLat;
uniform float u_tipVert;
uniform float u_cueLift;
uniform float u_mistrack;
uniform int u_tipStyle; // 0=conical, 1=elliptical, 2=shibata, 3=worn
uniform vec3 u_cartColor;
uniform int u_colorMode; // 0=STUDIO (black vinyl + cartridge arm color), 1=SEM (mono)
uniform float u_dust;
uniform float u_camYaw;
uniform float u_camPitch;
uniform float u_camDist;
uniform float u_time;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float hash13(vec3 p3) {
  p3 = fract(p3 * 0.1031);
  p3 += dot(p3, p3.zyx + 31.32);
  return fract((p3.x + p3.y) * p3.z);
}

float noise2D(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash12(i), hash12(i + vec2(1.0, 0.0)), u.x),
    mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float noise3D(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  vec3 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(
      mix(hash13(i), hash13(i + vec3(1.0, 0.0, 0.0)), u.x),
      mix(hash13(i + vec3(0.0, 1.0, 0.0)), hash13(i + vec3(1.0, 1.0, 0.0)), u.x),
      u.y
    ),
    mix(
      mix(hash13(i + vec3(0.0, 0.0, 1.0)), hash13(i + vec3(1.0, 0.0, 1.0)), u.x),
      mix(hash13(i + vec3(0.0, 1.0, 1.0)), hash13(i + vec3(1.0, 1.0, 1.0)), u.x),
      u.y
    ),
    u.z
  );
}

float fbm3D(vec3 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 3; i++) {
    v += a * noise3D(p);
    p = p * 2.13 + vec3(9.1, 4.7, 13.3);
    a *= 0.5;
  }
  return v;
}

float smin(float a, float b, float k) {
  float h = clamp(0.5 + 0.5 * (b - a) / max(1e-5, k), 0.0, 1.0);
  return mix(b, a, h) - k * h * (1.0 - h);
}

float smax(float a, float b, float k) {
  return -smin(-a, -b, k);
}

float sdRoundCone(vec3 p, vec3 a, vec3 b, float r1, float r2) {
  vec3 ba = b - a;
  float l2 = dot(ba, ba);
  float rr = r1 - r2;
  float a2 = max(1e-5, l2 - rr * rr);
  float il2 = 1.0 / max(1e-5, l2);

  vec3 pa = p - a;
  float y = dot(pa, ba);
  float z = y - l2;
  vec3 xp = pa * l2 - ba * y;
  float x2 = dot(xp, xp);
  float y2 = y * y * l2;
  float z2 = z * z * l2;

  float k = sign(rr) * rr * rr * x2;
  if (sign(z) * a2 * z2 > k) return sqrt(x2 + z2) * il2 - r2;
  if (sign(y) * a2 * y2 < k) return sqrt(x2 + y2) * il2 - r1;
  return (sqrt(x2 * a2 * il2) + y * rr) * il2 - r1;
}

float sdEllipsoid(vec3 p, vec3 r) {
  float k0 = length(p / r);
  float k1 = length(p / (r * r));
  return k1 > 1e-6 ? k0 * (k0 - 1.0) / k1 : -min(r.x, min(r.y, r.z));
}

// True Westrex 45°/45° stereo groove coordinates (leftWallX, rightWallX) along z
// 5-tap Gaussian smoothing produces liquid-smooth sculpted lacquer walls
vec2 sampleGroove(float z) {
  float u = fract(u_scrollPhase - (z + 0.65) * 0.135);
  float du = 0.0075;
  vec2 w0 = texture(u_waveTex, vec2(fract(u - 2.0 * du), 0.5)).rg;
  vec2 w1 = texture(u_waveTex, vec2(fract(u - du), 0.5)).rg;
  vec2 w2 = texture(u_waveTex, vec2(u, 0.5)).rg;
  vec2 w3 = texture(u_waveTex, vec2(fract(u + du), 0.5)).rg;
  vec2 w4 = texture(u_waveTex, vec2(fract(u + 2.0 * du), 0.5)).rg;
  vec2 wave = w0 * 0.12 + w1 * 0.22 + w2 * 0.32 + w3 * 0.22 + w4 * 0.12;

  float wL = wave.r * 2.0 - 1.0;
  float wR = wave.g * 2.0 - 1.0;

  // Mono signal (L==R) shifts both walls in fluid lateral S-curves;
  // stereo difference (L!=R) modulates depth & pinch smoothly
  float xLeft = -0.46 + wL * 0.28;
  float xRight = 0.46 + wR * 0.28;

  float mid = 0.5 * (xLeft + xRight);
  float halfSpan = max(0.24, 0.5 * (xRight - xLeft));
  return vec2(mid - halfSpan, mid + halfSpan);
}

// Single Hero 45°/45° Stereo V-Groove framed in flat glossy jet-black vinyl
float vinylHeight(vec2 xz) {
  vec2 lr = sampleGroove(xz.y);
  float wallL = -(xz.x - lr.x);
  float wallR = -(lr.y - xz.x);
  float yV = smax(wallL, wallR, 0.016);
  float ySurf = smin(0.0, yV, 0.024);

  // Subtle fine lacquer texture along the groove direction
  float micro = (noise2D(vec2(xz.x * 42.0, xz.y * 8.0)) - 0.5) * 0.0014;
  ySurf += micro;

  if (u_dust > 0.01) {
    vec2 cell = floor(xz * 3.8);
    float rnd = hash12(cell + vec2(3.1, 8.7));
    if (rnd < clamp(u_dust * 0.045, 0.0, 0.14)) {
      vec2 sub = fract(xz * 3.8) - 0.5;
      float speck = smoothstep(0.18, 0.04, length(sub));
      ySurf += speck * 0.024 * (0.4 + 0.6 * hash12(cell + 17.0));
    }
  }
  return ySurf;
}

// Chisel / Flathead-Blade Diamond Stylus + Machined Ferrule + Cartridge-Colored Cantilever
// Pivots cleanly around a fixed upper suspension point (PIVOT) while the tip tracks the groove!
// Material IDs: 1.0 = black vinyl, 2.0 = chisel diamond tip, 3.0 = cartridge cantilever, 4.0 = chrome ferrule
vec2 mapStylus(vec3 p) {
  const vec3 PIVOT = vec3(-0.14, 1.25, -2.05);
  const vec3 REST_TIP = vec3(0.0, -0.44, 0.0);
  const float ARM_Z = 2.05;

  // Lock tip trajectory onto live groove apex at z = 0
  vec2 lr0 = sampleGroove(0.0);
  float xApex = 0.5 * (lr0.x + lr0.y) + u_tipLat * 0.012;
  float yApex = -0.5 * (lr0.y - lr0.x) + u_tipVert * 0.010;
  float mistrackJit = u_mistrack * (0.014 * sin(u_time * 36.0) + 0.009 * cos(u_time * 57.0));

  float dx = clamp(xApex, -0.32, 0.32);
  float dy = clamp((yApex + 0.46) + u_cueLift * 0.52 + mistrackJit, -0.22, 0.64);

  // Rotate around fixed upper PIVOT (top stays completely steady, tip swings smoothly)
  float angY = dx / ARM_Z;
  float angX = dy / ARM_Z;
  float cY = cos(angY);
  float sY = sin(angY);
  float cX = cos(angX);
  float sX = sin(angX);

  vec3 rel = p - PIVOT;
  float rx = cY * rel.x - sY * rel.z;
  float rz1 = sY * rel.x + cY * rel.z;
  float ry = cX * rel.y - sX * rz1;
  float rz = sX * rel.y + cX * rz1;
  vec3 q = vec3(rx, ry, rz) + PIVOT - REST_TIP;

  // Tight bounding sphere to skip stylus SDF away from center
  float boundD = length(q - vec3(-0.08, 0.72, -1.02)) - 2.35;
  if (boundD > 0.25) {
    return vec2(boundD, 3.0);
  }

  // 1. Sleek Flathead-Screwdriver / Chisel Diamond Blade with realistic ~20° forward rake (mat = 2.0)
  float zTip = 0.038;
  if (u_tipStyle == 1) zTip = 0.024;      // Elliptical finer blade
  else if (u_tipStyle == 2) zTip = 0.015; // Shibata ultra-thin faceted blade
  else if (u_tipStyle == 3) zTip = 0.056; // Worn broad chipped flat edge

  vec3 qTilt = vec3(q.x, q.y, q.z - q.y * 0.14);
  float yt = clamp(qTilt.y / 0.42, 0.0, 1.0);
  float xHalf = mix(0.022, 0.148, pow(max(1e-4, yt), 0.90));
  float zHalf = mix(zTip, 0.072, yt * yt);
  vec3 dBoxVec = abs(vec3(qTilt.x, qTilt.y - 0.21, qTilt.z)) - vec3(xHalf, 0.21, zHalf);
  float dBlade =
    (length(max(dBoxVec, 0.0)) + min(max(dBoxVec.x, max(dBoxVec.y, dBoxVec.z)), 0.0)) * 0.65 - 0.006;

  // 45° lower V-keel bevels so the chisel edge matches the 45° walls cleanly
  float dVBevel = (abs(qTilt.x) * 0.707 - qTilt.y * 0.707) - 0.010;
  dBlade = smax(dBlade, dVBevel, 0.010);

  if (u_tipStyle == 2) {
    float dFacet = (abs(qTilt.x) * 0.55 + abs(qTilt.z) * 1.15 - qTilt.y * 0.45) - 0.075;
    dBlade = smax(dBlade, dFacet, 0.007);
  } else if (u_tipStyle == 3) {
    dBlade = smax(dBlade, -(qTilt.y - 0.020), 0.007);
  }

  // 2. Precision Machined Chrome Ferrule Collar (mat = 4.0)
  float dFerrule = sdRoundCone(
    q,
    vec3(0.0, 0.39, 0.04),
    vec3(0.0, 0.51, 0.01),
    0.076,
    0.098
  );

  // 3. Slender Cartridge-Colored Anodized Cantilever Arm sweeping through PIVOT (mat = 3.0)
  float dArmShaft = sdRoundCone(
    q,
    vec3(0.0, 0.52, 0.00),
    vec3(-0.17, 1.88, -2.52),
    0.088,
    0.168
  );
  float dArmNose = sdEllipsoid(q - vec3(0.0, 0.52, 0.02), vec3(0.112, 0.068, 0.128));
  float dCantilever = smin(dArmShaft, dArmNose, 0.036);

  float bestD = dBlade;
  float bestM = 2.0;
  if (dFerrule < bestD) {
    bestD = dFerrule;
    bestM = 4.0;
  }
  if (dCantilever < bestD) {
    bestD = dCantilever;
    bestM = 3.0;
  }
  return vec2(bestD, bestM);
}

vec2 mapScene(vec3 p) {
  float dVinyl = p.y > 0.25 ? (p.y - 0.02) : (p.y - vinylHeight(p.xz)) * 0.52;
  vec2 st = mapStylus(p);
  if (dVinyl < st.x) {
    return vec2(dVinyl, 1.0);
  }
  return st;
}

vec3 calcNormal(vec3 p) {
  const vec2 e = vec2(0.0022, -0.0022);
  return normalize(
    e.xyy * mapScene(p + e.xyy).x +
    e.yyx * mapScene(p + e.yyx).x +
    e.yxy * mapScene(p + e.yxy).x +
    e.xxx * mapScene(p + e.xxx).x
  );
}

float calcSoftShadow(vec3 ro, vec3 rd) {
  float res = 1.0;
  float t = 0.025;
  for (int i = 0; i < 14; i++) {
    vec2 h = mapStylus(ro + rd * t);
    float d = min(h.x, ro.y + rd.y * t - vinylHeight(ro.xz + rd.xz * t));
    res = min(res, 6.5 * d / max(0.02, t));
    t += clamp(d, 0.025, 0.22);
    if (res < 0.03 || t > 2.6) break;
  }
  return clamp(res, 0.06, 1.0);
}

float calcAO(vec3 pos, vec3 nor) {
  float occ = 0.0;
  float sca = 1.0;
  for (int i = 1; i <= 3; i++) {
    float h = 0.024 + 0.058 * float(i);
    float d = mapScene(pos + h * nor).x;
    occ += (h - d) * sca;
    sca *= 0.65;
  }
  return clamp(1.0 - 2.2 * occ, 0.10, 1.0);
}

void main() {
  vec2 uv = (v_uv * u_res - 0.5 * u_res) / max(1.0, min(u_res.x, u_res.y));

  vec3 ta = vec3(0.0, 0.14 + u_cueLift * 0.14, -0.08);
  float yaw = u_camYaw;
  float pitch = clamp(u_camPitch, 0.14, 1.32);
  float dist = clamp(u_camDist, 1.25, 4.40);
  vec3 ro = ta + dist * vec3(sin(yaw) * cos(pitch), sin(pitch), cos(yaw) * cos(pitch));

  vec3 cw = normalize(ta - ro);
  vec3 cu = normalize(cross(cw, vec3(0.0, 1.0, 0.0)));
  vec3 cv = cross(cu, cw);
  vec3 rd = normalize(uv.x * cu + uv.y * cv + 1.85 * cw);

  float t = 0.05;
  float mat = 0.0;
  bool hit = false;
  for (int i = 0; i < 72; i++) {
    vec3 p = ro + rd * t;
    vec2 res = mapScene(p);
    if (res.x < 0.0020 * (1.0 + t * 0.26)) {
      hit = true;
      mat = res.y;
      break;
    }
    t += max(0.004, res.x * 0.88);
    if (t > 10.5) break;
  }

  if (hit) {
    float tA = max(0.02, t - 0.020);
    float tB = t + 0.008;
    for (int j = 0; j < 3; j++) {
      float tM = 0.5 * (tA + tB);
      if (mapScene(ro + rd * tM).x < 0.0014) tB = tM;
      else tA = tM;
    }
    t = 0.5 * (tA + tB);
  }

  vec3 col = u_colorMode == 0 ? vec3(0.020, 0.018, 0.016) : vec3(0.07, 0.07, 0.07);

  if (hit) {
    vec3 p = ro + rd * t;
    vec3 N = calcNormal(p);
    vec3 V = -rd;
    vec3 L1 = normalize(vec3(0.68, 0.72, 0.32));
    vec3 L2 = normalize(vec3(-0.74, 0.56, 0.40));
    vec3 H1 = normalize(L1 + V);
    vec3 H2 = normalize(L2 + V);

    float diff1 = max(0.0, dot(N, L1));
    float diff2 = max(0.0, dot(N, L2));
    float sh = calcSoftShadow(p + N * 0.006, L1);
    float ao = calcAO(p, N);
    float fresnel = pow(max(1e-4, 1.0 - max(0.0, dot(N, V))), 2.3);

    if (u_colorMode == 0) {
      // === MODE 0: STUDIO MACRO (GLOSSY JET-BLACK VINYL + CARTRIDGE-COLORED ARM) ===
      if (mat < 1.5) {
        // Pure deep black PVC with glossy studio softbox reflections along 45° walls & rim bevel
        float inGroove = 1.0 - smoothstep(-0.08, -0.006, p.y);
        float wallSlope = clamp(1.0 - abs(N.y), 0.0, 1.0);
        vec3 baseBlack = mix(vec3(0.014, 0.015, 0.018), vec3(0.007, 0.008, 0.010), inGroove);

        float spec1 = pow(max(0.0, dot(N, H1)), 34.0) * sh;
        float spec2 = pow(max(0.0, dot(N, H2)), 26.0);
        // Grazing groove-wall ribbons illuminate every modulated S-curve dramatically
        float sheen = (spec1 * 0.95 + spec2 * 0.65) * (0.28 + 1.15 * wallSlope);
        vec3 specCol = mix(vec3(0.75, 0.78, 0.84), vec3(0.95, 0.96, 1.0), wallSlope);

        // Subtle reflected tint from the cartridge cantilever onto surrounding vinyl
        float nearArm = exp(-dot(p.xz, p.xz) * 0.65) * 0.065;
        col = baseBlack * (0.65 + 0.55 * diff1 * sh) + specCol * sheen * 0.52 + u_cartColor * nearArm * sh;
        col *= mix(0.28, 1.0, ao);

        // Subtle glowing contact highlight where the diamond blade kisses left/right walls
        if (u_cueLift < 0.15) {
          float contactDist = length(p.xz - vec2(sampleGroove(0.0).x * 0.5 + sampleGroove(0.0).y * 0.5, 0.0));
          float contactGlow = exp(-contactDist * contactDist * 18.0) * inGroove * (1.0 - u_cueLift * 6.0);
          col += mix(vec3(0.7, 0.85, 1.0), u_cartColor, 0.5) * contactGlow * 0.16;
        }
      } else if (mat < 2.5) {
        // Sparkling faceted diamond chisel blade
        float spec1 = pow(max(0.0, dot(N, H1)), 54.0) * sh;
        float spec2 = pow(max(0.0, dot(N, H2)), 36.0);
        vec3 gemBase = mix(vec3(0.68, 0.74, 0.80), u_cartColor, 0.12);
        col = gemBase * (0.30 + 0.65 * diff1 * sh + 0.35 * diff2);
        col += vec3(0.96, 0.98, 1.0) * (spec1 * 0.95 + spec2 * 0.55 + fresnel * 0.42);
        col *= mix(0.45, 1.0, ao);
      } else if (mat < 3.5) {
        // Anodized metallic cantilever arm in the exact selected Cartridge color
        float brush = (fbm3D(vec3(p.x * 26.0, p.y * 26.0, p.z * 6.0)) - 0.5) * 0.14;
        float spec1 = pow(max(0.0, dot(N, H1)), 28.0);
        float spec2 = pow(max(0.0, dot(N, H2)), 20.0);
        vec3 armAlbedo = clamp(u_cartColor * (0.92 + brush), 0.04, 1.0);
        col = armAlbedo * (0.24 + 0.78 * diff1 + 0.36 * diff2) * mix(0.38, 1.0, ao);
        col += mix(u_cartColor, vec3(1.0), 0.62) * (spec1 * 0.55 + spec2 * 0.30 + fresnel * 0.25);
      } else {
        // Precision machined chrome/titanium ferrule collar
        float spec1 = pow(max(0.0, dot(N, H1)), 42.0);
        float spec2 = pow(max(0.0, dot(N, H2)), 24.0);
        col = vec3(0.32, 0.34, 0.38) * (0.30 + 0.75 * diff1 + 0.35 * diff2) * mix(0.40, 1.0, ao);
        col += vec3(0.92, 0.95, 1.0) * (spec1 * 0.80 + spec2 * 0.42 + fresnel * 0.30);
      }
      float bgFade = smoothstep(4.2, 9.8, t);
      col = mix(col, vec3(0.018, 0.015, 0.013), bgFade * 0.85);
    } else {
      // === MODE 1: MONOCHROME ELECTRON MICROGRAPH (SEM) ===
      float base = 0.25;
      if (mat < 1.5) {
        float onLand = smoothstep(-0.08, -0.008, p.y);
        float wallSlope = clamp(1.0 - abs(N.y), 0.0, 1.0);
        base = mix(0.28, 0.72, onLand) + 0.24 * diff1 * sh + 0.14 * diff2 + 0.22 * fresnel * wallSlope;
        float spec = pow(max(0.0, dot(N, H1)), 16.0) * (0.25 + 0.45 * wallSlope);
        base = base * mix(0.28, 1.0, ao) + spec * sh;
      } else if (mat < 2.5) {
        base = (0.28 + 0.38 * diff1 * sh + 0.20 * diff2 + 0.26 * fresnel) * mix(0.45, 1.0, ao);
      } else {
        float micro = fbm3D(p * 18.0);
        base = (0.14 + 0.28 * diff1 + 0.16 * diff2 + 0.18 * micro + 0.24 * fresnel) * mix(0.30, 1.0, ao);
        base += 0.32 * pow(max(0.0, dot(N, H1)), 22.0);
      }
      float dofFade = smoothstep(3.8, 9.2, t);
      col = mix(vec3(clamp(base, 0.02, 0.96)), vec3(0.42), dofFade * 0.55);
    }
  }

  float vig = smoothstep(1.18, 0.30, length(v_uv - 0.5));
  col *= (0.78 + 0.22 * vig);
  if (u_colorMode == 1) {
    float grain = (hash12(gl_FragCoord.xy + fract(u_time * 17.3) * 100.0) - 0.5) * 0.022;
    col += grain;
  }

  outColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;
