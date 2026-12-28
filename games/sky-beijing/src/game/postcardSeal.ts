/**
 * Handcrafted Canvas2D Wax Seal / Embossed Rating Stamp (火漆蜡封/印章)
 * and aspect-preserving image drawing helpers for Flight Postcards.
 */

export interface WaxSealTheme {
  waxHighlight: string;
  waxMid: string;
  waxDeep: string;
  waxEdge: string;
  foilLight: string;
  foilMid: string;
  foilDark: string;
  glow: string;
  ribbonFill: string;
  ribbonTrim: string;
  hasRibbons: boolean;
}

const WAX_THEMES: Record<string, WaxSealTheme> = {
  SSS: {
    waxHighlight: '#E33642',
    waxMid: '#A61826',
    waxDeep: '#5C0913',
    waxEdge: '#3B050B',
    foilLight: '#FFF6CC',
    foilMid: '#F5C451',
    foilDark: '#B37818',
    glow: 'rgba(255, 86, 94, 0.45)',
    ribbonFill: '#8F1622',
    ribbonTrim: '#F5C451',
    hasRibbons: true,
  },
  SS: {
    waxHighlight: '#E59A2B',
    waxMid: '#A85E0E',
    waxDeep: '#5E2F05',
    waxEdge: '#3D1D02',
    foilLight: '#FFF8D8',
    foilMid: '#F8CE62',
    foilDark: '#AD7416',
    glow: 'rgba(245, 184, 46, 0.42)',
    ribbonFill: '#8D4D0B',
    ribbonTrim: '#FFE699',
    hasRibbons: true,
  },
  'S+': {
    waxHighlight: '#27B8A8',
    waxMid: '#0F7673',
    waxDeep: '#074044',
    waxEdge: '#04272B',
    foilLight: '#FFF5C4',
    foilMid: '#F5C451',
    foilDark: '#B07B19',
    glow: 'rgba(56, 232, 216, 0.42)',
    ribbonFill: '#0C5F5D',
    ribbonTrim: '#F5C451',
    hasRibbons: true,
  },
  S: {
    waxHighlight: '#22A89C',
    waxMid: '#106F6D',
    waxDeep: '#083D40',
    waxEdge: '#042426',
    foilLight: '#D8FFF9',
    foilMid: '#72ECD9',
    foilDark: '#268C80',
    glow: 'rgba(56, 232, 216, 0.34)',
    ribbonFill: '#0B5757',
    ribbonTrim: '#72ECD9',
    hasRibbons: false,
  },
  A: {
    waxHighlight: '#3680CF',
    waxMid: '#1B5091',
    waxDeep: '#0D2A52',
    waxEdge: '#071A36',
    foilLight: '#E8F5FF',
    foilMid: '#8CC9FF',
    foilDark: '#3F7AB5',
    glow: 'rgba(88, 184, 255, 0.30)',
    ribbonFill: '#143D70',
    ribbonTrim: '#8CC9FF',
    hasRibbons: false,
  },
  B: {
    waxHighlight: '#7D6E59',
    waxMid: '#4E4438',
    waxDeep: '#2A241E',
    waxEdge: '#1A1612',
    foilLight: '#F3EBDC',
    foilMid: '#C8B898',
    foilDark: '#7D7059',
    glow: 'rgba(200, 184, 152, 0.22)',
    ribbonFill: '#3D352B',
    ribbonTrim: '#C8B898',
    hasRibbons: false,
  },
  C: {
    waxHighlight: '#666E7C',
    waxMid: '#414754',
    waxDeep: '#252932',
    waxEdge: '#171A20',
    foilLight: '#E8ECF2',
    foilMid: '#B5BDCB',
    foilDark: '#6D7584',
    glow: 'rgba(181, 189, 203, 0.18)',
    ribbonFill: '#323742',
    ribbonTrim: '#B5BDCB',
    hasRibbons: false,
  },
  FAIL: {
    waxHighlight: '#8A2B2B',
    waxMid: '#59181A',
    waxDeep: '#330B0D',
    waxEdge: '#200607',
    foilLight: '#FFD6D2',
    foilMid: '#E38A82',
    foilDark: '#8E413C',
    glow: 'rgba(220, 72, 64, 0.28)',
    ribbonFill: '#471214',
    ribbonTrim: '#E38A82',
    hasRibbons: false,
  },
};

function traceOrganicWaxPath(ctx: CanvasRenderingContext2D, radius: number): void {
  const steps = 64;
  ctx.beginPath();
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    // Multi-harmonic organic poured-wax perimeter
    const wobble =
      1 +
      0.042 * Math.sin(a * 7 + 0.4) +
      0.032 * Math.cos(a * 11 - 0.8) +
      0.018 * Math.sin(a * 17 + 1.3);
    const r = radius * wobble;
    const x = Math.cos(a) * r;
    const y = Math.sin(a) * r;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

function drawSwallowtailRibbon(
  ctx: CanvasRenderingContext2D,
  angleRad: number,
  length: number,
  width: number,
  theme: WaxSealTheme
): void {
  ctx.save();
  ctx.rotate(angleRad);
  const hw = width * 0.5;
  ctx.beginPath();
  ctx.moveTo(-hw, 0);
  ctx.lineTo(hw, 0);
  ctx.lineTo(hw, length);
  ctx.lineTo(0, length - width * 0.48);
  ctx.lineTo(-hw, length);
  ctx.closePath();

  const grad = ctx.createLinearGradient(-hw, 0, hw, length);
  grad.addColorStop(0, theme.waxDeep);
  grad.addColorStop(0.45, theme.ribbonFill);
  grad.addColorStop(1, theme.waxDeep);
  ctx.fillStyle = grad;
  ctx.fill();

  ctx.strokeStyle = theme.ribbonTrim;
  ctx.lineWidth = 1.25;
  ctx.stroke();

  // Subtle inner gold stitch line
  ctx.strokeStyle = 'rgba(255, 240, 190, 0.45)';
  ctx.lineWidth = 0.7;
  ctx.beginPath();
  ctx.moveTo(-hw + 3, 2);
  ctx.lineTo(-hw + 3, length - 4);
  ctx.moveTo(hw - 3, 2);
  ctx.lineTo(hw - 3, length - 4);
  ctx.stroke();
  ctx.restore();
}

function drawFourPointStar(ctx: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    const rad = i % 2 === 0 ? r : r * 0.36;
    const px = x + Math.cos(a) * rad;
    const py = y + Math.sin(a) * rad;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fill();
}

export interface WaxSealOptions {
  tiltDeg?: number;
  subtitleZh?: string;
  showRibbons?: boolean;
  themeKey?: string;
}

/**
 * Draws a rich, embossed imperial wax seal stamp centered at `(cx, cy)`.
 */
export function drawRatingWaxSeal(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  gradeText: string,
  options: WaxSealOptions = {}
): void {
  const theme = WAX_THEMES[options.themeKey ?? gradeText] ?? WAX_THEMES.S;
  const tiltRad = ((options.tiltDeg ?? -10) * Math.PI) / 180;
  const showRibbons = options.showRibbons ?? theme.hasRibbons;

  ctx.save();
  ctx.translate(cx, cy);

  // 1. Optional silk swallowtail ribbons underneath the wax seal
  if (showRibbons) {
    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
    ctx.shadowBlur = 8;
    ctx.shadowOffsetY = 3;
    drawSwallowtailRibbon(ctx, 0.28, radius * 1.48, radius * 0.44, theme);
    drawSwallowtailRibbon(ctx, -0.22, radius * 1.42, radius * 0.44, theme);
    ctx.restore();
  }

  ctx.rotate(tiltRad);

  // 2. Ambient drop shadow + subtle tier aura behind the poured wax
  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.62)';
  ctx.shadowBlur = 14;
  ctx.shadowOffsetX = 2;
  ctx.shadowOffsetY = 5;
  traceOrganicWaxPath(ctx, radius);
  ctx.fillStyle = theme.waxDeep;
  ctx.fill();
  ctx.restore();

  // 3. Organic melted wax outer body with 3D dome shading
  ctx.save();
  traceOrganicWaxPath(ctx, radius);
  const bodyGrad = ctx.createRadialGradient(
    -radius * 0.34,
    -radius * 0.34,
    radius * 0.08,
    0,
    0,
    radius * 1.06
  );
  bodyGrad.addColorStop(0, theme.waxHighlight);
  bodyGrad.addColorStop(0.55, theme.waxMid);
  bodyGrad.addColorStop(0.88, theme.waxDeep);
  bodyGrad.addColorStop(1, theme.waxEdge);
  ctx.fillStyle = bodyGrad;
  ctx.fill();

  // Glossy melted rim specular arc (upper-left)
  ctx.strokeStyle = 'rgba(255, 244, 224, 0.28)';
  ctx.lineWidth = Math.max(1.4, radius * 0.045);
  ctx.beginPath();
  ctx.arc(0, 0, radius * 0.89, Math.PI * 0.92, Math.PI * 1.62);
  ctx.stroke();

  // Outer wax edge definition
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.42)';
  ctx.lineWidth = 1.2;
  traceOrganicWaxPath(ctx, radius);
  ctx.stroke();
  ctx.restore();

  // 4. Recessed stamped inner basin (pressed metal die bevel)
  const basinR = radius * 0.77;
  ctx.save();
  ctx.beginPath();
  ctx.arc(0, 0, basinR, 0, Math.PI * 2);
  const basinGrad = ctx.createLinearGradient(-basinR, -basinR, basinR, basinR);
  basinGrad.addColorStop(0, theme.waxEdge);
  basinGrad.addColorStop(0.45, theme.waxDeep);
  basinGrad.addColorStop(1, theme.waxMid);
  ctx.fillStyle = basinGrad;
  ctx.fill();

  // Recessed inner bevel: dark top-left, bright bottom-right catchlight
  ctx.lineWidth = Math.max(1.5, radius * 0.045);
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.55)';
  ctx.beginPath();
  ctx.arc(0, 0, basinR, Math.PI * 0.78, Math.PI * 1.82);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(255, 232, 184, 0.34)';
  ctx.beginPath();
  ctx.arc(0, 0, basinR, -Math.PI * 0.18, Math.PI * 0.78);
  ctx.stroke();
  ctx.restore();

  // 5. Embossed metallic foil rings + decorative bead wreath
  const foilGrad = ctx.createLinearGradient(-basinR, -basinR, basinR, basinR);
  foilGrad.addColorStop(0, theme.foilLight);
  foilGrad.addColorStop(0.48, theme.foilMid);
  foilGrad.addColorStop(1, theme.foilDark);

  ctx.strokeStyle = foilGrad;
  ctx.lineWidth = Math.max(1.4, radius * 0.042);
  ctx.beginPath();
  ctx.arc(0, 0, radius * 0.71, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(255, 240, 198, 0.45)';
  ctx.lineWidth = 0.85;
  ctx.beginPath();
  ctx.arc(0, 0, radius * 0.57, 0, Math.PI * 2);
  ctx.stroke();

  // Micro-beads around ring
  const beadCount = 24;
  const beadR = radius * 0.64;
  ctx.fillStyle = foilGrad;
  for (let i = 0; i < beadCount; i++) {
    const a = (i / beadCount) * Math.PI * 2;
    ctx.beginPath();
    ctx.arc(Math.cos(a) * beadR, Math.sin(a) * beadR, Math.max(1.0, radius * 0.025), 0, Math.PI * 2);
    ctx.fill();
  }

  // Top & bottom 4-point star ornaments
  ctx.fillStyle = theme.foilLight;
  drawFourPointStar(ctx, 0, -radius * 0.44, radius * 0.09);
  if (!options.subtitleZh) {
    drawFourPointStar(ctx, 0, radius * 0.44, radius * 0.08);
  }

  // 6. Raised embossed Grade Typography (SSS / SS / S+ / S / A / B / C)
  const isCjk = /[\u4e00-\u9fff]/.test(gradeText);
  const len = gradeText.length;
  const fontSize = isCjk
    ? Math.round(radius * (len >= 2 ? 0.44 : 0.6))
    : Math.round(radius * (len >= 3 ? 0.56 : len === 2 ? 0.68 : 0.84));
  const gradeY = options.subtitleZh ? -radius * 0.03 : radius * 0.04;

  ctx.font = isCjk
    ? `900 ${fontSize}px "Songti SC", "PingFang SC", serif`
    : `900 ${fontSize}px "JetBrains Mono", "PingFang SC", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  // Dark deboss drop shadow for relief depth
  ctx.fillStyle = 'rgba(0, 0, 0, 0.65)';
  ctx.fillText(gradeText, 1.2, gradeY + 1.8);

  // Metallic foil fill
  ctx.fillStyle = foilGrad;
  ctx.fillText(gradeText, 0, gradeY);

  // Crisp top highlight glint
  ctx.strokeStyle = 'rgba(255, 252, 236, 0.35)';
  ctx.lineWidth = 0.6;
  ctx.strokeText(gradeText, 0, gradeY);

  // Optional compact Chinese rank subtitle inside lower basin
  if (options.subtitleZh) {
    const subSize = Math.max(8.5, Math.round(radius * 0.21));
    ctx.font = `800 ${subSize}px "PingFang SC", sans-serif`;
    ctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
    ctx.fillText(options.subtitleZh.slice(0, 4), 0.7, radius * 0.35 + 1);
    ctx.fillStyle = theme.foilLight;
    ctx.fillText(options.subtitleZh.slice(0, 4), 0, radius * 0.35);
  }

  ctx.restore();
}

/**
 * Draws an image or canvas centered inside `(x, y, w, h)` preserving its natural aspect ratio.
 */
export function drawAspectFittedImage(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement | HTMLCanvasElement,
  x: number,
  y: number,
  w: number,
  h: number
): void {
  const natW = img instanceof HTMLImageElement ? img.naturalWidth || img.width : img.width;
  const natH = img instanceof HTMLImageElement ? img.naturalHeight || img.height : img.height;
  if (natW <= 0 || natH <= 0 || w <= 0 || h <= 0) return;
  const scale = Math.min(w / natW, h / natH);
  const dw = natW * scale;
  const dh = natH * scale;
  const dx = x + (w - dw) * 0.5;
  const dy = y + (h - dh) * 0.5;
  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, dx, dy, dw, dh);
  ctx.restore();
}
