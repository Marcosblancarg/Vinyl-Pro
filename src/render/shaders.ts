export const VERT_SHADER = `#version 300 es
precision highp float;

in vec2 a_pos;
out vec2 v_uv;

void main() {
  v_uv = a_pos * 0.5 + 0.5;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

export const FRAG_SHADER = `#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 outColor;

uniform vec2 u_res;          // canvas pixel size
uniform vec2 u_platterCenter; // platter center in world metres relative to canvas center
uniform float u_viewScale;   // pixels per metre
uniform float u_discAngle;   // thp (rad)
uniform float u_platterAngle;// thPlatter (rad)
uniform vec2 u_ecc;          // off-center shift (m)
uniform float u_power;       // 0 or 1
uniform float u_motor;       // 0 or 1
uniform float u_reverse;     // 0 or 1
uniform float u_needleLight; // 0..1
uniform float u_strobePhase; // strobe LED flicker/sync phase
uniform float u_rProgStart;  // R_LEADIN (m)
uniform float u_rProgEnd;    // R_LOCK (m)
uniform float u_hasRecord;   // 0 or 1
uniform float u_flipProgress;// 0.0 idle, 0..1 during 3D record flip
uniform float u_flipDir;     // +1.0 (A->B) or -1.0 (B->A)

// Tonearm & Cartridge state
uniform vec2 u_pivot;        // arm pivot (m)
uniform float u_armAlpha;    // swing angle (rad)
uniform float u_armZb;       // arm height (m)
uniform float u_armLe;       // effective length (m)
uniform float u_armBeta;     // headshell offset angle (rad)
uniform float u_armHover;    // 0..1 highlight when hovering or dragging tonearm
uniform vec3 u_cartColor;    // cartridge color
uniform float u_isConcorde;  // 1.0 for Concorde integrated, 0.0 for SME headshell + body

// Radial scratches (r0, r1, phi0, phi1)
uniform int u_scratchCount;
uniform vec4 u_scratches[16];
uniform float u_scratchSev;

uniform sampler2D u_visTex;
uniform sampler2D u_labelTex;

const float PI = 3.14159265359;
const float TAU = 6.28318530718;
const float R_PLATTER = 0.1655;
const float R_DISC = 0.1508;
const float R_LABEL = 0.0500;

// Distance from point p to segment ab
float sdSegment(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a;
  vec2 ba = b - a;
  float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
  return length(pa - ba * h);
}

// Distance to oriented box centered at c with half-extents he and unit forward axis dir
float sdOrientedBox(vec2 p, vec2 c, vec2 dir, vec2 he) {
  vec2 d = p - c;
  vec2 perp = vec2(-dir.y, dir.x);
  vec2 q = vec2(dot(d, dir), dot(d, perp));
  vec2 w = abs(q) - he;
  return length(max(w, 0.0)) + min(max(w.x, w.y), 0.0);
}

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float noise2D(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash12(i);
  float b = hash12(i + vec2(1.0, 0.0));
  float c = hash12(i + vec2(0.0, 1.0));
  float d = hash12(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float fbmWood(vec2 p) {
  float v = 0.0;
  float amp = 0.5;
  for (int i = 0; i < 4; i++) {
    v += amp * noise2D(p);
    p = p * 2.04 + vec2(13.7, 7.1);
    amp *= 0.5;
  }
  return v;
}

void main() {
  // Convert pixel coordinate to world metres (Y up, platter at (0,0))
  vec2 px = v_uv * u_res;
  vec2 centerPx = u_res * 0.5 + u_platterCenter * u_viewScale;
  vec2 wPos = (px - centerPx) / u_viewScale;

  // 1. Traditional Dark Lazur Painted Walnut Wood Plinth
  vec2 woodUv = wPos * vec2(10.0, 72.0);
  float warp = fbmWood(woodUv * vec2(0.45, 0.25)) * 4.2;
  float rings = sin(woodUv.y * 0.65 + warp + fbmWood(woodUv * 0.8) * 2.2) * 0.5 + 0.5;
  float finePores = noise2D(wPos * vec2(85.0, 620.0));
  float woodTone = clamp(rings * 0.68 + fbmWood(woodUv * 0.3) * 0.32, 0.0, 1.0);

  vec3 woodDark = vec3(0.072, 0.039, 0.022);
  vec3 woodMid = vec3(0.158, 0.088, 0.049);
  vec3 woodLight = vec3(0.235, 0.138, 0.076);
  vec3 col = mix(woodDark, woodMid, smoothstep(0.15, 0.68, woodTone));
  col = mix(col, woodLight, smoothstep(0.65, 0.96, woodTone) * 0.65);
  col *= (0.90 + 0.14 * finePores);

  // Satin lazur sheen across plinth & subtle chamfered edge vignette
  float plinthSheen = pow(max(0.0, 1.0 - length((v_uv - vec2(0.42, 0.55)) * vec2(1.1, 1.3))), 2.2);
  col += vec3(0.035, 0.020, 0.010) * plinthSheen;
  float edgeShadow = smoothstep(0.54, 0.36, max(abs(v_uv.x - 0.5), abs(v_uv.y - 0.5)));
  col *= (0.58 + 0.42 * edgeShadow);

  // Dark bronze/graphite recessed platter well shadow
  float rPlatter = length(wPos);
  float wellTrim = smoothstep(0.0022, 0.0004, abs(rPlatter - (R_PLATTER + 0.0042)));
  col = mix(col, vec3(0.16, 0.12, 0.08), wellTrim * 0.65);
  float wellEdge = smoothstep(R_PLATTER + 0.0042, R_PLATTER + 0.0005, rPlatter);
  col = mix(col, vec3(0.016, 0.013, 0.012), wellEdge);

  // Strobe illuminator tower at bottom-left of platter (-0.135, -0.115)
  vec2 strobePos = vec2(-0.134, -0.115);
  float dStrobeBody = length(wPos - strobePos);
  float strobeColorMix = u_reverse > 0.5 ? 1.0 : 0.0;
  vec3 strobeGlowCol = mix(vec3(0.08, 0.58, 1.0), vec3(1.0, 0.25, 0.18), strobeColorMix);

  // 2. Cast Aluminum Platter + 4 Strobe Dot Bands
  if (rPlatter < R_PLATTER) {
    float edgeBevel = smoothstep(R_PLATTER, R_PLATTER - 0.0025, rPlatter);
    vec2 pLocal = vec2(
      wPos.x * cos(u_platterAngle) - wPos.y * sin(u_platterAngle),
      wPos.x * sin(u_platterAngle) + wPos.y * cos(u_platterAngle)
    );
    float phiP = atan(pLocal.y, pLocal.x);

    // Metallic brushed platter rim
    float rimLight = 0.55 + 0.45 * cos(atan(wPos.y, wPos.x) - 0.9);
    vec3 metal = vec3(0.16, 0.175, 0.20) * (0.75 + 0.35 * rimLight);

    // 4 Strobe dot bands on beveled rim (0.1518 .. 0.1645)
    float strobeBand = 0.0;
    float dotMask = 0.0;
    // Row 1 (outer, 108 dots): +6% / +6.4%
    if (rPlatter > 0.1605 && rPlatter < 0.1636) {
      float f = abs(fract(phiP / TAU * 108.0) - 0.5);
      dotMask = smoothstep(0.32, 0.14, f) * smoothstep(0.0015, 0.0005, abs(rPlatter - 0.1620));
    } else if (rPlatter > 0.1572 && rPlatter < 0.1602) {
      // Row 2 (main 0% lock, 120 dots)
      float f = abs(fract(phiP / TAU * 120.0) - 0.5);
      dotMask = smoothstep(0.34, 0.14, f) * smoothstep(0.0015, 0.0005, abs(rPlatter - 0.1587));
    } else if (rPlatter > 0.1544 && rPlatter < 0.1569) {
      // Row 3 (-3.3%, 124 dots)
      float f = abs(fract(phiP / TAU * 124.0) - 0.5);
      dotMask = smoothstep(0.30, 0.13, f) * smoothstep(0.0013, 0.0004, abs(rPlatter - 0.1556));
    } else if (rPlatter > 0.1518 && rPlatter < 0.1541) {
      // Row 4 (-6%, 128 dots)
      float f = abs(fract(phiP / TAU * 128.0) - 0.5);
      dotMask = smoothstep(0.28, 0.12, f) * smoothstep(0.0012, 0.0004, abs(rPlatter - 0.1529));
    }

    // Strobe tower light cone across left-bottom rim
    float strobeCone = u_power * exp(-pow(length(wPos - strobePos) * 14.0, 2.0));
    vec3 dotLit = mix(vec3(0.45, 0.48, 0.54), strobeGlowCol * 1.45, clamp(strobeCone * 1.5, 0.0, 1.0));
    metal = mix(metal, dotLit, dotMask);

    // Matte black/charcoal felt slipmat revealed when disc lifts during flip
    if (rPlatter < R_DISC) {
      float slipMask = smoothstep(R_DISC, R_DISC - 0.0012, rPlatter);
      float fiber = noise2D(pLocal * 280.0);
      vec3 slipCol = vec3(0.042, 0.040, 0.039) * (0.86 + 0.28 * fiber);
      float matRing = smoothstep(0.0014, 0.0003, abs(rPlatter - 0.052));
      slipCol = mix(slipCol, vec3(0.095, 0.088, 0.082), matRing * 0.55);
      metal = mix(metal, slipCol, slipMask);
    }

    col = mix(col, metal, edgeBevel);
  }

  // Fixed stainless steel platter spindle underneath record
  float dSpindleBase = length(wPos);
  if (dSpindleBase < 0.0040) {
    float spindleBaseMask = smoothstep(0.0040, 0.0033, dSpindleBase);
    float spindleShade = 0.65 + 0.35 * cos(atan(wPos.y, wPos.x) - 0.7);
    col = mix(col, vec3(0.68, 0.72, 0.78) * spindleShade, spindleBaseMask);
  }

  // 3. 12-Inch Vinyl Record (flat or 3D perspective flip animation)
  vec2 dCenter = vec2(
    u_ecc.x * cos(u_discAngle) + u_ecc.y * sin(u_discAngle),
    -u_ecc.x * sin(u_discAngle) + u_ecc.y * cos(u_discAngle)
  );

  bool isFlipping = u_flipProgress > 0.0005 && u_flipProgress < 0.9995;
  float zLift = 0.0;
  float cosPhi = 1.0;
  float sinPhi = 0.0;
  vec3 b1 = normalize(vec3(0.14, 0.99, 0.0));
  vec3 b0 = vec3(b1.y, -b1.x, 0.0);

  if (isFlipping) {
    float fp = clamp(u_flipProgress, 0.0, 1.0);
    float liftPhase = smoothstep(0.02, 0.98, fp);
    zLift = 0.125 * pow(sin(liftPhase * PI), 0.82);
    float rotT = smoothstep(0.14, 0.86, fp);
    float rotEase = rotT * rotT * rotT * (rotT * (rotT * 6.0 - 15.0) + 10.0);
    float phiFlip = rotEase * PI * (u_flipDir >= 0.0 ? 1.0 : -1.0);
    cosPhi = cos(phiFlip);
    sinPhi = sin(phiFlip);

    // Dynamic projected elliptical shadow on slipmat / platter / wood plinth
    vec2 shCenter = vec2(0.022, -0.028) * (zLift / 0.125);
    vec2 sp = wPos - shCenter;
    float sx = dot(sp, b0.xy) / max(0.06, abs(cosPhi));
    float sy = dot(sp, b1.xy);
    float sr = length(vec2(sx, sy));
    float blur = 0.006 + 0.026 * (zLift / 0.125);
    float dropShadow = smoothstep(R_DISC + blur, R_DISC - blur * 0.5, sr);
    col *= (1.0 - dropShadow * (0.48 - 0.16 * (zLift / 0.125)));
  }

  vec2 wDisc = wPos - dCenter;
  float rDisc = length(wDisc);
  bool hitDisc = rDisc < R_DISC;
  float discMask = smoothstep(R_DISC, R_DISC - 0.0008, rDisc);
  float flipLightMul = 1.0;
  float flipSpec = 0.0;
  float edgeThicknessMask = 0.0;

  if (isFlipping) {
    hitDisc = false;
    discMask = 0.0;
    vec3 ro = vec3(0.0, 0.0, 0.92);
    vec3 rd = normalize(vec3(wPos.x, wPos.y, -0.92));
    vec3 dc3 = vec3(0.0, 0.0, zLift);
    vec3 uAxis = b0 * cosPhi + vec3(0.0, 0.0, 1.0) * sinPhi;
    vec3 vAxis = b1;
    vec3 nAxis = -b0 * sinPhi + vec3(0.0, 0.0, 1.0) * cosPhi;
    float denom = dot(rd, nAxis);

    if (abs(denom) > 0.004) {
      float tHit = dot(dc3 - ro, nAxis) / denom;
      if (tHit > 0.0) {
        vec3 hp = ro + tHit * rd;
        vec3 rel = hp - dc3;
        float lx = dot(rel, uAxis);
        float ly = dot(rel, vAxis);
        if (cosPhi < 0.0) {
          lx = -lx; // Keep newly revealed side's label upright
        }
        wDisc = lx * b0.xy + ly * b1.xy;
        rDisc = length(wDisc);
        if (rDisc < R_DISC && !(zLift > 0.015 && rDisc < 0.0040)) {
          hitDisc = true;
          discMask = smoothstep(R_DISC, R_DISC - 0.0010, rDisc);
          if (zLift > 0.015) {
            discMask *= smoothstep(0.0038, 0.0046, rDisc);
          }
          vec3 surfN = nAxis * sign(cosPhi);
          if (denom * sign(cosPhi) > 0.0) surfN = -surfN;
          vec3 lightDir = normalize(vec3(-0.35, 0.45, 0.82));
          vec3 halfVec = normalize(lightDir - rd);
          float diff = max(0.28, abs(dot(surfN, lightDir)));
          flipLightMul = 0.42 + 0.72 * diff;
          flipSpec = pow(max(0.0, dot(surfN, halfVec)), 28.0) * 0.45;
        }
      }
    }

    if (abs(cosPhi) < 0.14) {
      float edgeHalfThick = 0.0011;
      float perspScale = 0.92 / max(0.25, 0.92 - zLift);
      vec2 ep = wPos / perspScale;
      float du = abs(dot(ep, b0.xy));
      float dv = abs(dot(ep, b1.xy));
      float eStrength = smoothstep(0.14, 0.02, abs(cosPhi));
      float thickBand = smoothstep(edgeHalfThick + 0.0008, edgeHalfThick * 0.4, du) *
                        smoothstep(R_DISC, R_DISC - 0.002, dv);
      edgeThicknessMask = thickBand * eStrength;
    }
  }

  if (hitDisc) {
    // Rotate into record frame (clockwise rotation for +u_discAngle)
    vec2 recXY = vec2(
      wDisc.x * cos(u_discAngle) - wDisc.y * sin(u_discAngle),
      wDisc.x * sin(u_discAngle) + wDisc.y * cos(u_discAngle)
    );
    float phiRec = atan(recXY.y, recXY.x);
    if (phiRec < 0.0) phiRec += TAU;

    // Base deep black PVC
    vec3 vCol = vec3(0.022, 0.024, 0.029);

    // Anisotropic groove "bowtie" sheen in world coordinates
    float angW = atan(wDisc.y, wDisc.x);
    float bow1 = pow(max(0.0, cos(angW - 0.78)), 6.0);
    float bow2 = pow(max(0.0, cos(angW - 0.78 + PI)), 6.0);
    float sheen = 0.045 * (bow1 + bow2) + 0.015 * pow(max(0.0, cos(angW + 1.1)), 10.0);

    if (rDisc >= R_LABEL && rDisc < R_DISC - 0.0014) {
      // Fine concentric micro-groove rings
      float ringTex = 0.5 + 0.5 * sin(rDisc * 6800.0);
      float modLevel = 0.08;
      if (u_hasRecord > 0.5 && rDisc <= u_rProgStart && rDisc >= u_rProgEnd) {
        float vNorm = clamp((u_rProgStart - rDisc) / max(0.001, u_rProgStart - u_rProgEnd), 0.0, 1.0);
        float uNorm = phiRec / TAU;
        modLevel = texture(u_visTex, vec2(uNorm, vNorm)).r;
      } else if (rDisc < u_rProgEnd && rDisc > R_LABEL + 0.0015) {
        // Mirror deadwax band
        modLevel = 0.01;
        sheen *= 1.6;
      }
      vec3 grooveLight = vec3(0.08, 0.095, 0.115) * (0.35 + 1.45 * modLevel);
      vCol += grooveLight * (0.25 + 0.75 * ringTex) * (0.25 + 1.8 * sheen);
      vCol += vec3(0.11, 0.13, 0.16) * sheen * (0.4 + 0.8 * modLevel);

      // Render physical radial scratches
      for (int i = 0; i < 16; i++) {
        if (i >= u_scratchCount) break;
        vec4 sc = u_scratches[i];
        if (rDisc >= sc.x && rDisc <= sc.y) {
          float t = (rDisc - sc.x) / max(0.0001, sc.y - sc.x);
          float sphi = mod(mix(sc.z, sc.w, t), TAU);
          float dphi = abs(phiRec - sphi);
          dphi = min(dphi, TAU - dphi);
          float arc = rDisc * dphi;
          float scrLine = smoothstep(0.00028, 0.00004, arc);
          vCol += vec3(0.32, 0.36, 0.42) * scrLine * clamp(u_scratchSev * 0.85, 0.15, 1.3);
        }
      }
    }

    // Center label
    if (rDisc < R_LABEL) {
      vec2 luv = recXY / (R_LABEL * 2.0) + 0.5;
      luv.y = 1.0 - luv.y;
      vec3 lab = texture(u_labelTex, luv).rgb;
      float labelEdge = smoothstep(R_LABEL, R_LABEL - 0.0008, rDisc);
      vCol = mix(vCol, lab, labelEdge);
    }

    // Outer vinyl bead rim highlight
    float rim = smoothstep(R_DISC - 0.002, R_DISC - 0.0005, rDisc);
    vCol += vec3(0.05, 0.055, 0.065) * rim;

    // Orientable needle LED spotlight illuminating contact area
    vec2 stylusPos = u_pivot + u_armLe * vec2(cos(u_armAlpha), sin(u_armAlpha));
    if (u_needleLight > 0.01) {
      float dTip = length(wPos - stylusPos);
      float spot = exp(-dTip * dTip * 1800.0);
      vCol += vec3(0.85, 0.95, 1.0) * spot * 0.42 * u_needleLight;
    }

    // Center stainless steel spindle (only drawn on top of disc when seated)
    if (!isFlipping || zLift < 0.016) {
      float spindle = smoothstep(0.0038, 0.0032, length(wPos));
      vCol = mix(vCol, vec3(0.72, 0.76, 0.82), spindle);
    }

    if (isFlipping) {
      vCol = vCol * flipLightMul + vec3(0.92, 0.95, 1.0) * flipSpec;
    }

    col = mix(col, vCol, discMask);
  }

  if (edgeThicknessMask > 0.001) {
    float edgeGlint = 0.45 + 0.55 * pow(max(0.0, sin(dot(wPos, b1.xy) * 18.0 + 0.8)), 4.0);
    vec3 edgeCol = mix(vec3(0.04, 0.045, 0.055), vec3(0.72, 0.78, 0.86), edgeGlint * 0.55);
    col = mix(col, edgeCol, edgeThicknessMask);
  }

  // Draw Strobe Tower hardware cap & LED dot
  if (dStrobeBody < 0.013) {
    float cap = smoothstep(0.013, 0.0115, dStrobeBody);
    col = mix(col, vec3(0.11, 0.12, 0.14), cap);
    if (u_power > 0.5) {
      float led = smoothstep(0.0055, 0.001, dStrobeBody);
      col += strobeGlowCol * led * 0.9;
    }
  }

  // 4. S-Shaped Tonearm, Gimbal Base, Counterweight & Cartridge
  vec2 armDir = vec2(cos(u_armAlpha), sin(u_armAlpha));
  vec2 armPerp = vec2(-armDir.y, armDir.x);
  vec2 tipPos = u_pivot + u_armLe * armDir;
  float liftFactor = clamp(u_armZb / 0.005, 0.0, 1.0);
  vec2 shadowOff = vec2(0.004, -0.006) * (0.35 + 1.15 * liftFactor);

  // S-curve waypoints from pivot -> mid1 -> mid2 -> collar -> tip
  vec2 p0 = u_pivot;
  vec2 p1 = u_pivot + armDir * (u_armLe * 0.30) + armPerp * 0.016;
  vec2 p2 = u_pivot + armDir * (u_armLe * 0.64) - armPerp * 0.018;
  vec2 p3 = u_pivot + armDir * (u_armLe * 0.85) + armPerp * 0.002;
  vec2 hsDir = vec2(cos(u_armAlpha - u_armBeta), sin(u_armAlpha - u_armBeta));
  vec2 hsPos = tipPos - hsDir * 0.016;

  // Tonearm shadow on deck/vinyl
  float shD = min(
    min(sdSegment(wPos - shadowOff, p0, p1), sdSegment(wPos - shadowOff, p1, p2)),
    min(sdSegment(wPos - shadowOff, p2, p3), sdSegment(wPos - shadowOff, p3, tipPos))
  );
  float shAlpha = smoothstep(0.009, 0.001, shD) * (0.48 - 0.18 * liftFactor);
  col *= (1.0 - shAlpha);

  // Gimbal base ring
  float dBase = length(wPos - u_pivot);
  if (dBase < 0.036) {
    float ring = smoothstep(0.036, 0.0345, dBase);
    vec3 baseCol = vec3(0.09, 0.10, 0.12) + vec3(0.04) * smoothstep(0.025, 0.012, dBase);
    float innerRing = smoothstep(0.0012, 0.0003, abs(dBase - 0.027));
    baseCol = mix(baseCol, vec3(0.32, 0.36, 0.42), innerRing * 0.7);
    col = mix(col, baseCol, ring);
  }

  // Counterweight shaft & ring behind pivot
  vec2 cwCenter = u_pivot - armDir * 0.034;
  float dShaft = sdSegment(wPos, u_pivot, u_pivot - armDir * 0.052);
  if (dShaft < 0.004) {
    col = mix(col, vec3(0.55, 0.58, 0.64), smoothstep(0.004, 0.0028, dShaft));
  }
  float dCw = sdOrientedBox(wPos, cwCenter, armDir, vec2(0.013, 0.012));
  if (dCw < 0.002) {
    float cwMask = smoothstep(0.002, 0.0, dCw);
    vec3 cwCol = vec3(0.22, 0.24, 0.28) + 0.12 * cos(dot(wPos - cwCenter, armPerp) * 140.0);
    col = mix(col, cwCol, cwMask);
  }

  // S-shaped chrome/titanium arm tube
  float tubeD = min(
    min(sdSegment(wPos, p0, p1), sdSegment(wPos, p1, p2)),
    sdSegment(wPos, p2, p3)
  );
  if (tubeD < 0.0042) {
    float tMask = smoothstep(0.0042, 0.0028, tubeD);
    float spec = 1.0 - smoothstep(0.0, 0.0028, tubeD);
    vec3 tubeCol = mix(vec3(0.28, 0.30, 0.34), vec3(0.84, 0.88, 0.94), spec * 0.85);
    col = mix(col, tubeCol, tMask);
  }

  // SME Headshell or Concorde integrated cartridge
  if (u_isConcorde > 0.5) {
    // Sleek integrated Concorde body
    float dCollar = sdSegment(wPos, p3, tipPos - hsDir * 0.020);
    if (dCollar < 0.0055) {
      col = mix(col, vec3(0.14, 0.16, 0.20), smoothstep(0.0055, 0.0038, dCollar));
    }
    float dConc = sdOrientedBox(wPos, tipPos - hsDir * 0.012, hsDir, vec2(0.014, 0.0052));
    if (dConc < 0.0015) {
      vec3 bodyCol = mix(vec3(0.10, 0.11, 0.14), u_cartColor, 0.38);
      col = mix(col, bodyCol, smoothstep(0.0015, 0.0, dConc));
    }
    // Bright cyan/accent tip nose
    float dNose = sdOrientedBox(wPos, tipPos - hsDir * 0.002, hsDir, vec2(0.0045, 0.0038));
    if (dNose < 0.001) {
      col = mix(col, u_cartColor, smoothstep(0.001, 0.0, dNose));
    }
  } else {
    // SME headshell + color-coded AT-VM95 / worn cartridge
    float dNeck = sdSegment(wPos, p3, hsPos - hsDir * 0.008);
    if (dNeck < 0.0045) {
      col = mix(col, vec3(0.18, 0.20, 0.23), smoothstep(0.0045, 0.003, dNeck));
    }
    float dShell = sdOrientedBox(wPos, hsPos, hsDir, vec2(0.016, 0.0075));
    if (dShell < 0.0015) {
      col = mix(col, vec3(0.12, 0.13, 0.16), smoothstep(0.0015, 0.0, dShell));
    }
    // Finger lift
    vec2 hsPerp = vec2(-hsDir.y, hsDir.x);
    float dLift = sdSegment(wPos, hsPos + hsPerp * 0.006, hsPos + hsPerp * 0.018 - hsDir * 0.003);
    if (dLift < 0.0018) {
      col = mix(col, vec3(0.65, 0.68, 0.74), smoothstep(0.0018, 0.0007, dLift));
    }
    // Cartridge body color (Blue / Green / Brown / Gray)
    float dCart = sdOrientedBox(wPos, tipPos - hsDir * 0.003, hsDir, vec2(0.0065, 0.0055));
    if (dCart < 0.001) {
      col = mix(col, u_cartColor, smoothstep(0.001, 0.0, dCart));
    }
  }

  // Stylus tip micro dot & interactive grab halo
  float dTip = length(wPos - tipPos);
  if (u_armHover > 0.01) {
    float ring = smoothstep(0.0022, 0.0005, abs(dTip - 0.018));
    col += vec3(0.0, 0.82, 1.0) * ring * 0.55 * u_armHover;
  }
  if (dTip < 0.0018) {
    col = mix(col, vec3(0.95, 0.98, 1.0), smoothstep(0.0018, 0.0006, dTip));
  }

  outColor = vec4(col, 1.0);
}
`;
