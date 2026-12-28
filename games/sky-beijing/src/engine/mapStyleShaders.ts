/**
 * Zero-dependency WebGL1 GLSL shaders for real-time Beijing map stylization:
 * 1. Storybook / Ghibli Gouache (2-Pass Kuwahara + semantic gouache + Sobel ink + paper)
 * 2. Miniature Diorama & Vintage Aviation Atlas (bilateral + bevel + tilt-shift + chart overlay)
 * (16-bit Pixel Art runs world-locked at tile bake time in `pixelTileBakery.ts`.)
 */

export const VS_MAP_QUAD = `
attribute vec2 aPos;
varying vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

export const FS_KUWAHARA = `
precision highp float;
varying vec2 vUv;
uniform sampler2D uTex;
uniform vec2 uTexel;
uniform float uRadius;

void main() {
  int steps = int(clamp(ceil(uRadius), 1.0, 5.0));
  float scale = uRadius / float(steps);
  float count = float((steps + 1) * (steps + 1));
  vec3 bestMean = vec3(0.0);
  float bestVar = 1e9;

  for (int q = 0; q < 4; q++) {
    float sx = (q == 0 || q == 2) ? -1.0 : 1.0;
    float sy = (q < 2) ? -1.0 : 1.0;
    vec3 m = vec3(0.0);
    vec3 s = vec3(0.0);
    for (int dy = 0; dy <= 5; dy++) {
      if (dy > steps) break;
      for (int dx = 0; dx <= 5; dx++) {
        if (dx > steps) break;
        vec2 off = vec2(float(dx) * sx, float(dy) * sy) * scale * uTexel;
        vec3 c = texture2D(uTex, clamp(vUv + off, 0.001, 0.999)).rgb;
        m += c;
        s += c * c;
      }
    }
    m /= count;
    float v = dot(max(s / count - m * m, 0.0), vec3(0.299, 0.587, 0.114));
    if (v < bestVar) {
      bestVar = v;
      bestMean = m;
    }
  }
  gl_FragColor = vec4(bestMean, 1.0);
}
`;

export const FS_STORYBOOK_TILE = `
precision highp float;
varying vec2 vUv;
uniform sampler2D uRawTex;
uniform sampler2D uKuwTex;
uniform vec2 uTexel;
uniform vec2 uCropOrigin;
uniform vec2 uCropScale;
uniform vec2 uTileOffset;
uniform float uGrade;
uniform float uOutline;
uniform float uPaper;

float luma(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

vec3 softQuant(vec3 c, float n) {
  vec3 sc = c * n;
  return (floor(sc) + smoothstep(0.26, 0.74, fract(sc))) / n;
}

vec3 gradeGouache(vec3 src) {
  vec3 c = src;
  float y = luma(c);
  float maxC = max(c.r, max(c.g, c.b));
  float minC = min(c.r, min(c.g, c.b));
  float sat = (maxC - minC) / (maxC + 0.0005);

  // Foliage -> sunlit emerald / sage-jade
  float gDom = smoothstep(0.004, 0.075, c.g - max(c.r, c.b)) * smoothstep(0.04, 0.18, c.g);
  float olive = smoothstep(0.015, 0.10, min(c.r, c.g) - c.b) * smoothstep(-0.02, 0.035, c.g - c.r * 0.92);
  float veg = clamp(max(gDom, olive * 0.72), 0.0, 1.0);
  vec3 lush = mix(vec3(0.22, 0.54, 0.37), vec3(0.56, 0.79, 0.39), smoothstep(0.10, 0.55, y));
  c = mix(c, mix(c * vec3(0.90, 1.20, 0.86), lush, 0.56), veg * 0.88);

  // Water -> clear turquoise / cerulean (guarded so dark green mountain shadows stay green)
  float bDom = smoothstep(0.03, 0.11, c.b - c.r)
             * smoothstep(0.015, 0.08, c.b - c.g * 0.96)
             * smoothstep(0.16, 0.28, y);
  float teal = smoothstep(0.04, 0.12, 0.5 * (c.g + c.b) - c.r)
             * smoothstep(0.02, -0.02, c.g - c.b * 1.04)
             * smoothstep(0.18, 0.30, y)
             * smoothstep(0.22, 0.38, sat);
  float water = clamp(max(bDom, teal * 0.85) * (1.0 - veg * 0.85), 0.0, 1.0);
  vec3 cerul = mix(vec3(0.18, 0.50, 0.64), vec3(0.42, 0.76, 0.78), smoothstep(0.12, 0.48, y));
  c = mix(c, cerul, water * 0.82);

  // Warm palace & terracotta roofs -> ochre-vermilion
  float warmRoof = smoothstep(0.035, 0.15, c.r - c.b) * smoothstep(0.005, 0.09, c.r - c.g * 0.92);
  c = mix(c, c * vec3(1.16, 1.05, 0.80) + vec3(0.04, 0.018, 0.0), warmRoof * 0.68);

  // Grey/tan roads & plazas -> sunlit cream / parchment
  float neutral = smoothstep(0.26, 0.05, sat) * (1.0 - max(veg, water));
  vec3 parchment = mix(vec3(0.60, 0.54, 0.48), vec3(0.96, 0.89, 0.76), smoothstep(0.20, 0.76, y));
  c = mix(c, mix(c * vec3(1.10, 1.03, 0.90), parchment, 0.52), neutral * 0.78);

  // Lift shadows -> warm indigo-violet; warm sunlight highlights
  float y2 = luma(c);
  float sh = pow(clamp(1.0 - y2 * 1.85, 0.0, 1.0), 1.75);
  vec3 shTint = vec3(0.180, 0.153, 0.259);
  c = mix(c, max(c, shTint), sh * 0.70);
  c = mix(c, shTint + c * 0.48, sh * 0.30);
  float hi = smoothstep(0.46, 0.94, y2);
  c = mix(c, c * vec3(1.03, 0.99, 0.90) + vec3(1.0, 0.949, 0.839) * 0.09, hi * 0.56);

  c = clamp(mix(vec3(luma(c)), c, 1.24), 0.0, 1.0);
  return clamp(mix(c, softQuant(c, 9.5), 0.34), 0.0, 1.0);
}

float sobelEdge(vec2 uv) {
  vec2 t = uTexel;
  vec3 tl = texture2D(uKuwTex, uv + vec2(-t.x,  t.y)).rgb;
  vec3 tc = texture2D(uKuwTex, uv + vec2( 0.0,  t.y)).rgb;
  vec3 tr = texture2D(uKuwTex, uv + vec2( t.x,  t.y)).rgb;
  vec3 ml = texture2D(uKuwTex, uv + vec2(-t.x,  0.0)).rgb;
  vec3 mr = texture2D(uKuwTex, uv + vec2( t.x,  0.0)).rgb;
  vec3 bl = texture2D(uKuwTex, uv + vec2(-t.x, -t.y)).rgb;
  vec3 bc = texture2D(uKuwTex, uv + vec2( 0.0, -t.y)).rgb;
  vec3 br = texture2D(uKuwTex, uv + vec2( t.x, -t.y)).rgb;
  vec3 gx = -tl - 2.0 * ml - bl + tr + 2.0 * mr + br;
  vec3 gy = -tl - 2.0 * tc - tr + bl + 2.0 * bc + br;
  return max(length(vec2(luma(gx), luma(gy))) * 1.18, length(vec2(length(gx), length(gy))) * 0.72);
}

void main() {
  vec2 uv = uCropOrigin + vUv * uCropScale;
  vec4 rawSample = texture2D(uRawTex, uv);
  if (rawSample.a <= 0.002) {
    gl_FragColor = vec4(0.0);
    return;
  }

  vec3 kuw = texture2D(uKuwTex, uv).rgb;
  vec3 col = clamp(mix(kuw, gradeGouache(kuw), uGrade), 0.0, 1.0);

  if (uOutline > 0.005) {
    float ink = smoothstep(0.085, 0.29, sobelEdge(uv)) * clamp(uOutline, 0.0, 1.2);
    col = mix(col, vec3(0.169, 0.106, 0.078), clamp(ink * 0.88, 0.0, 0.92));
  }

  if (uPaper > 0.005) {
    vec2 p = (uTileOffset + gl_FragCoord.xy) * 0.34;
    float weave = 0.5 * (vnoise(vec2(p.x * 0.45, p.y * 3.1)) + vnoise(vec2(p.x * 3.1, p.y * 0.45)));
    float grain = (vnoise(p) * 0.45 + vnoise(p * 2.7 + vec2(17.3, 9.1)) * 0.35 + weave * 0.20) - 0.5;
    float midTone = clamp(1.0 - abs(luma(col) - 0.52) * 1.15, 0.35, 1.0);
    col += grain * uPaper * 0.17 * midTone * vec3(1.06, 1.0, 0.88);
  }
  gl_FragColor = vec4(clamp(col, 0.0, 1.0), rawSample.a);
}
`;

export const FS_DIORAMA = `
precision highp float;
varying vec2 vUv;
uniform sampler2D uTex;
uniform vec2 uTexel;
uniform vec2 uResolution;
uniform float uSmooth;
uniform float uColorPop;
uniform float uTiltShift;
uniform float uRelief;
uniform float uAtlas;
uniform float uSplit;

float luma(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }

vec3 rgb2hsv(vec3 c) {
  vec4 K = vec4(0.0, -1.0 / 3.0, 2.0 / 3.0, -1.0);
  vec4 p = mix(vec4(c.bg, K.wz), vec4(c.gb, K.xy), step(c.b, c.g));
  vec4 q = mix(vec4(p.xyw, c.r), vec4(c.r, p.yzx), step(p.x, c.r));
  float d = q.x - min(q.w, q.y);
  return vec3(abs(q.z + (q.w - q.y) / (6.0 * d + 1e-4)), d / (q.x + 1e-4), q.x);
}

vec3 hsv2rgb(vec3 c) {
  vec3 p = abs(fract(c.xxx + vec3(0.0, 2.0 / 3.0, 1.0 / 3.0)) * 6.0 - 3.0);
  return c.z * mix(vec3(1.0), clamp(p - 1.0, 0.0, 1.0), c.y);
}

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

vec3 gradeDiorama(vec3 col, float pop) {
  float lum = luma(col);
  vec3 lifted = max(col, vec3(0.0)) * 0.90 + vec3(0.055, 0.070, 0.092) * (1.0 - smoothstep(0.0, 0.55, lum));
  vec3 curved = mix(lifted, lifted * lifted * (3.0 - 2.0 * lifted), 0.22);
  vec3 hsv = rgb2hsv(clamp(curved, 0.0, 1.0));
  float h = hsv.x, s = hsv.y, v = hsv.z;

  float greenW = smoothstep(0.16, 0.24, h) * (1.0 - smoothstep(0.40, 0.47, h)) * smoothstep(0.10, 0.28, s);
  h = mix(h, mix(h, 0.355, 0.42), greenW);
  s += greenW * 0.16;
  v += greenW * 0.055;

  float waterW = smoothstep(0.43, 0.49, h) * (1.0 - smoothstep(0.57, 0.64, h)) * smoothstep(0.12, 0.30, s);
  h = mix(h, 0.505, waterW * 0.35);
  s += waterW * 0.14;
  v += waterW * 0.06;

  float warmW = (1.0 - smoothstep(0.09, 0.16, h) + smoothstep(0.91, 0.97, h)) * smoothstep(0.14, 0.32, s);
  s += warmW * 0.13;
  v += warmW * 0.04;

  s = clamp(s * 1.18 + 0.025 * (1.0 - s), 0.0, 0.92);
  v = clamp(v * 1.05 + 0.02, 0.0, 1.0);
  vec3 graded = hsv2rgb(vec3(fract(h), s, v));

  float hiMask = smoothstep(0.55, 0.92, lum) * (1.0 - s * 0.65);
  float shMask = (1.0 - smoothstep(0.08, 0.42, lum)) * (1.0 - s * 0.5);
  graded = mix(graded, graded * vec3(1.06, 1.02, 0.92) + vec3(0.04, 0.03, 0.005), hiMask * 0.55);
  graded = mix(graded, graded * vec3(0.88, 0.94, 1.06) + vec3(0.015, 0.022, 0.036), shMask * 0.52);
  return mix(col, clamp(graded, 0.0, 1.0), clamp(pop, 0.0, 1.5));
}

void sampleDioramaBase(vec2 uv, out vec3 smoothCol, out float bevel, out vec3 highPass) {
  vec3 center = texture2D(uTex, uv).rgb;
  vec3 bSum = vec3(0.0);
  vec3 gSum = vec3(0.0);
  float bW = 0.0, gW = 0.0, nwAcc = 0.0, nwW = 0.0, seAcc = 0.0, seW = 0.0;
  float stepScale = 1.0 + 1.1 * uSmooth;
  float inv2SigmaR = 1.0 / (2.0 * pow(mix(0.055, 0.21, uSmooth), 2.0));
  float inv2SigmaS = 1.0 / (2.0 * 1.35 * 1.35);

  for (int iy = -1; iy <= 1; iy++) {
    for (int ix = -1; ix <= 1; ix++) {
      vec2 off = vec2(float(ix), float(iy));
      vec3 sCol = texture2D(uTex, clamp(uv + off * uTexel * stepScale, 0.001, 0.999)).rgb;
      float sw = exp(-dot(off, off) * inv2SigmaS);
      vec3 diff = sCol - center;
      float w = sw * exp(-dot(diff, diff) * inv2SigmaR);
      bSum += sCol * w;
      bW += w;
      gSum += sCol * sw;
      gW += sw;
      float dirDot = dot(off, vec2(-0.7071, 0.7071));
      float sLum = luma(sCol);
      if (dirDot > 0.35) { nwAcc += sLum * sw; nwW += sw; }
      else if (dirDot < -0.35) { seAcc += sLum * sw; seW += sw; }
    }
  }
  vec3 bilat = bSum / max(bW, 1e-4);
  smoothCol = mix(center, bilat, uSmooth);
  bevel = (nwAcc / max(nwW, 1e-4)) - (seAcc / max(seW, 1e-4));
  highPass = smoothCol - (gSum / max(gW, 1e-4));
}

vec3 applyAtlasOverlay(vec3 col, vec2 uv) {
  if (uAtlas <= 0.001) return col;
  vec2 px = uv * uResolution;
  float aspect = uResolution.x / max(uResolution.y, 1.0);
  float grain = (hash21(floor(px * 0.85)) - 0.5) * 0.055 + (hash21(floor(px * 0.42) + 17.3) - 0.5) * 0.025;
  vec3 paper = col * vec3(1.035, 1.00, 0.935) + vec3(0.020, 0.015, 0.004) + grain * vec3(1.0, 0.96, 0.88);

  vec2 gridUv = vec2((uv.x - 0.5) * aspect, uv.y - 0.5) * 5.2;
  vec2 cell = abs(fract(gridUv + 0.5) - 0.5);
  vec2 fw = vec2(5.2 / max(uResolution.y, 1.0));
  float gridLine = max(
    1.0 - smoothstep(fw.x * 0.45, fw.x * 1.45, cell.x),
    1.0 - smoothstep(fw.y * 0.45, fw.y * 1.45, cell.y)
  );
  float crossMark = max(
    (1.0 - smoothstep(fw.y * 0.6, fw.y * 1.5, cell.y)) * (1.0 - smoothstep(0.045, 0.065, cell.x)),
    (1.0 - smoothstep(fw.x * 0.6, fw.x * 1.5, cell.x)) * (1.0 - smoothstep(0.045, 0.065, cell.y))
  );
  float inkAlpha = gridLine * 0.13 + crossMark * 0.22;
  paper = mix(paper, vec3(0.17, 0.27, 0.33), clamp(inkAlpha, 0.0, 0.38));
  vec2 d = (uv - 0.5) * vec2(1.05, 1.15);
  paper = mix(paper, paper * vec3(0.92, 0.88, 0.80), smoothstep(0.32, 0.85, dot(d, d)) * 0.30);
  return mix(col, clamp(paper, 0.0, 1.0), uAtlas);
}

void main() {
  if (vUv.x < uSplit) {
    gl_FragColor = vec4(texture2D(uTex, vUv).rgb, 1.0);
  } else {
    vec3 baseCol, highPass;
    float bevel;
    sampleDioramaBase(vUv, baseCol, bevel, highPass);
    vec3 reliefCol = baseCol
      + highPass * (1.35 * uRelief)
      + vec3(1.05, 1.00, 0.88) * max(bevel, 0.0) * (1.15 * uRelief)
      - vec3(0.70, 0.80, 0.95) * max(-bevel, 0.0) * (1.05 * uRelief);
    vec3 styled = gradeDiorama(clamp(reliefCol, 0.0, 1.0), uColorPop);

    float dof = smoothstep(0.14, 0.49, abs(vUv.y - 0.50)) * uTiltShift;
    if (dof > 0.01) {
      float blurRadius = dof * 8.5;
      vec3 bokehAcc = styled * 0.22;
      float bokehW = 0.22;
      for (int i = 0; i < 8; i++) {
        float fi = float(i);
        float angle = fi * 2.3999632;
        float rad = sqrt((fi + 0.5) / 8.0) * blurRadius;
        vec2 bUv = clamp(vUv + vec2(cos(angle), sin(angle)) * rad * uTexel, 0.001, 0.999);
        vec3 tap = texture2D(uTex, bUv).rgb;
        float w = 1.0 + 0.45 * smoothstep(0.68, 0.96, luma(tap));
        bokehAcc += tap * w;
        bokehW += w;
      }
      vec3 blurred = gradeDiorama(bokehAcc / bokehW, uColorPop);
      blurred = mix(blurred, blurred * vec3(1.03, 1.01, 0.98) + vec3(0.016), dof * 0.22);
      styled = mix(styled, blurred, smoothstep(0.01, 0.55, dof));
    }
    gl_FragColor = vec4(applyAtlasOverlay(styled, vUv), 1.0);
  }

  if (uSplit > 0.002 && uSplit < 0.998) {
    float dxPx = abs(vUv.x - uSplit) * uResolution.x;
    float shadow = smoothstep(4.0, 1.0, dxPx) * 0.35;
    gl_FragColor.rgb = mix(gl_FragColor.rgb * (1.0 - shadow), vec3(1.0, 0.98, 0.94), smoothstep(1.6, 0.5, dxPx));
  }
}
`;
