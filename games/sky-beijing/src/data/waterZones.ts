import type { WaterZone, WorldCoord } from '../types';

/**
 * 34 pixel-verified Beijing water bodies extracted directly from the published
 * `beijing-coarse-v2` (17408×17408, 12.5 m/px) map tiles across inner 5th-ring
 * royal lakes/moats AND Greater Beijing reservoirs, lakes, and river corridors.
 */
export const WATER_ZONES: readonly WaterZone[] = [
  // --- Inner Imperial & 5th-Ring Lakes, Moats & Canals (15) ---
  {
    id: 'kunming-lake',
    nameZh: '划船大湖',
    shape: 'polygon',
    coord: { x: 6427, y: 9788 },
    boundingRadius: 155,
    points: [
      { x: 6325, y: 9761 }, { x: 6349, y: 9711 }, { x: 6397, y: 9678 }, { x: 6457, y: 9675 },
      { x: 6493, y: 9721 }, { x: 6493, y: 9770 }, { x: 6487, y: 9804 }, { x: 6492, y: 9854 },
      { x: 6465, y: 9933 }, { x: 6390, y: 9926 }, { x: 6347, y: 9868 }, { x: 6334, y: 9813 },
    ],
  },
  {
    id: 'yuanmingyuan-lake',
    nameZh: '荷花福海',
    shape: 'ellipse',
    coord: { x: 6663.4, y: 9610.7 },
    rx: 96,
    ry: 32,
    rotationRad: -0.17,
  },
  {
    id: 'beihai-lake',
    nameZh: '白塔碧波池',
    shape: 'ellipse',
    coord: { x: 7225.6, y: 10336.7 },
    rx: 44,
    ry: 24,
    rotationRad: 1.8,
  },
  {
    id: 'zhongnanhai-lake',
    nameZh: '西苑静湖',
    shape: 'ellipse',
    coord: { x: 7213.2, y: 10458.1 },
    rx: 74,
    ry: 20,
    rotationRad: 1.76,
  },
  {
    id: 'shichahai-lake',
    nameZh: '老巷三连湖',
    shape: 'ellipse',
    coord: { x: 7224.5, y: 10226.7 },
    rx: 80,
    ry: 17,
    rotationRad: -2.38,
  },
  {
    id: 'forbidden-moat',
    nameZh: '红墙护城渠',
    shape: 'ring',
    coord: { x: 7284.0, y: 10424.0 },
    innerRadius: 30,
    outerRadius: 48,
  },
  {
    id: 'olympic-waterway',
    nameZh: '北塔龙形水系',
    shape: 'ellipse',
    coord: { x: 7269.1, y: 9561.7 },
    rx: 57,
    ry: 40,
    rotationRad: 1.94,
  },
  {
    id: 'olympic-north-lake',
    nameZh: '北园碧水系',
    shape: 'ellipse',
    coord: { x: 7268.7, y: 9410.0 },
    rx: 95,
    ry: 42,
    rotationRad: -0.15,
  },
  {
    id: 'chaoyang-lake',
    nameZh: '晒阳公园北湖',
    shape: 'ellipse',
    coord: { x: 7860.8, y: 10168.0 },
    rx: 44,
    ry: 28,
    rotationRad: 1.79,
  },
  {
    id: 'chaoyang-south-lake',
    nameZh: '晒阳公园南湖',
    shape: 'ellipse',
    coord: { x: 7839.7, y: 10255.4 },
    rx: 35,
    ry: 19,
    rotationRad: 1.37,
  },
  {
    id: 'yuyuantan-lake',
    nameZh: '樱花碧潭湖',
    shape: 'ellipse',
    coord: { x: 6755.2, y: 10430.0 },
    rx: 64,
    ry: 17,
    rotationRad: -0.01,
  },
  {
    id: 'longtan-lake',
    nameZh: '青龙潭湖',
    shape: 'ellipse',
    coord: { x: 7582.6, y: 10777.9 },
    rx: 30,
    ry: 19,
    rotationRad: 0.94,
  },
  {
    id: 'zizhuyuan-lake',
    nameZh: '翠竹园湖',
    shape: 'ellipse',
    coord: { x: 6747.6, y: 10204.2 },
    rx: 27,
    ry: 16,
    rotationRad: 0.21,
  },
  {
    id: 'tonghui-canal',
    nameZh: '通舟运渠',
    shape: 'polyline',
    coord: { x: 8425, y: 10525 },
    boundingRadius: 820,
    halfWidth: 18,
    points: [
      { x: 7650, y: 10557 }, { x: 7800, y: 10548 }, { x: 8000, y: 10536 },
      { x: 8200, y: 10516 }, { x: 8450, y: 10524 }, { x: 8700, y: 10536 },
      { x: 8950, y: 10502 }, { x: 9220, y: 10482 },
    ],
  },
  {
    id: 'liangma-river',
    nameZh: '星马河',
    shape: 'polyline',
    coord: { x: 8035, y: 10105 },
    boundingRadius: 460,
    halfWidth: 16,
    points: [
      { x: 7620, y: 10188 }, { x: 7750, y: 10211 }, { x: 7900, y: 10149 },
      { x: 8082, y: 10026 }, { x: 8222, y: 9947 }, { x: 8450, y: 10239 },
    ],
  },

  // --- Outer Beijing Reservoirs, Lakes & Major River Valleys (19) ---
  {
    id: 'miyun-reservoir-west',
    nameZh: '密雾水库·西湖',
    shape: 'polygon',
    coord: { x: 10725, y: 5129 },
    boundingRadius: 700,
    points: [
      { x: 10276, y: 5026 }, { x: 10229, y: 4734 }, { x: 10485, y: 4631 }, { x: 10725, y: 4900 },
      { x: 10977, y: 4604 }, { x: 11089, y: 4838 }, { x: 11091, y: 5045 }, { x: 11095, y: 5213 },
      { x: 11129, y: 5452 }, { x: 10983, y: 5666 }, { x: 10725, y: 5581 }, { x: 10630, y: 5325 },
      { x: 10185, y: 5559 }, { x: 10241, y: 5239 },
    ],
  },
  {
    id: 'miyun-reservoir-east',
    nameZh: '密雾水库·东湖',
    shape: 'polygon',
    coord: { x: 11316, y: 5175 },
    boundingRadius: 740,
    points: [
      { x: 10905, y: 5093 }, { x: 10900, y: 4897 }, { x: 11025, y: 4740 }, { x: 11242, y: 4802 },
      { x: 11384, y: 4833 }, { x: 11564, y: 4804 }, { x: 11922, y: 4769 }, { x: 11891, y: 5060 },
      { x: 11673, y: 5246 }, { x: 11580, y: 5351 }, { x: 11525, y: 5487 }, { x: 11415, y: 5673 },
      { x: 11198, y: 5765 }, { x: 11018, y: 5621 }, { x: 10915, y: 5442 }, { x: 10911, y: 5255 },
    ],
  },
  {
    id: 'miyun-north-bay',
    nameZh: '密雾水库·北湾',
    shape: 'polygon',
    coord: { x: 10748, y: 4759 },
    boundingRadius: 350,
    points: [
      { x: 10456, y: 4664 }, { x: 10545, y: 4480 }, { x: 10748, y: 4548 }, { x: 10929, y: 4510 },
      { x: 11064, y: 4656 }, { x: 11038, y: 4853 }, { x: 10869, y: 4926 }, { x: 10748, y: 4901 },
      { x: 10616, y: 4941 }, { x: 10474, y: 4848 },
    ],
  },
  {
    id: 'yeyahu-guanting',
    nameZh: '野鸭大水湾',
    shape: 'polygon',
    coord: { x: 3549, y: 5846 },
    boundingRadius: 680,
    points: [
      { x: 3296, y: 5789 }, { x: 3421, y: 5744 }, { x: 3501, y: 5746 }, { x: 3549, y: 5720 },
      { x: 3658, y: 5622 }, { x: 3918, y: 5552 }, { x: 4177, y: 5703 }, { x: 4134, y: 5980 },
      { x: 4071, y: 6262 }, { x: 3608, y: 5969 }, { x: 3549, y: 6186 }, { x: 3415, y: 6125 },
      { x: 3349, y: 6006 }, { x: 3279, y: 5908 },
    ],
  },
  {
    id: 'huairou-reservoir',
    nameZh: '怀柳水库',
    shape: 'polygon',
    coord: { x: 8735, y: 6850 },
    boundingRadius: 220,
    points: [
      { x: 8587, y: 6810 }, { x: 8674, y: 6789 }, { x: 8679, y: 6643 }, { x: 8778, y: 6688 },
      { x: 8846, y: 6739 }, { x: 8868, y: 6814 }, { x: 8858, y: 6883 }, { x: 8861, y: 6976 },
      { x: 8771, y: 6985 }, { x: 8702, y: 6972 }, { x: 8632, y: 6952 }, { x: 8540, y: 6902 },
    ],
  },
  {
    id: 'jinhai-lake',
    nameZh: '桃源金水湖',
    shape: 'polygon',
    coord: { x: 13600, y: 8142 },
    boundingRadius: 210,
    points: [
      { x: 13476, y: 8109 }, { x: 13492, y: 8035 }, { x: 13571, y: 8032 }, { x: 13623, y: 8056 },
      { x: 13678, y: 8065 }, { x: 13772, y: 8096 }, { x: 13672, y: 8162 }, { x: 13744, y: 8287 },
      { x: 13637, y: 8279 }, { x: 13572, y: 8249 }, { x: 13551, y: 8192 }, { x: 13501, y: 8169 },
    ],
  },
  {
    id: 'ming-tombs-reservoir',
    nameZh: '石象山谷水库',
    shape: 'polygon',
    coord: { x: 6381, y: 7386 },
    boundingRadius: 105,
    points: [
      { x: 6287, y: 7356 }, { x: 6324, y: 7307 }, { x: 6381, y: 7332 }, { x: 6406, y: 7352 },
      { x: 6428, y: 7371 }, { x: 6471, y: 7415 }, { x: 6439, y: 7466 }, { x: 6381, y: 7449 },
      { x: 6352, y: 7426 }, { x: 6288, y: 7416 },
    ],
  },
  {
    id: 'yanqi-lake',
    nameZh: '大雁歇脚湖',
    shape: 'polygon',
    coord: { x: 9184, y: 6180 },
    boundingRadius: 138,
    points: [
      { x: 9112, y: 6157 }, { x: 9107, y: 6075 }, { x: 9184, y: 6095 }, { x: 9224, y: 6126 },
      { x: 9259, y: 6156 }, { x: 9239, y: 6198 }, { x: 9232, y: 6246 }, { x: 9184, y: 6252 },
      { x: 9115, y: 6275 }, { x: 9068, y: 6218 },
    ],
  },
  {
    id: 'baihepu-reservoir',
    nameZh: '白河谷水库',
    shape: 'ellipse',
    coord: { x: 5808.7, y: 3941.9 },
    rx: 108,
    ry: 86,
    rotationRad: -0.25,
  },
  {
    id: 'shahe-reservoir-west',
    nameZh: '沙湾水库·西湖',
    shape: 'ellipse',
    coord: { x: 6710.1, y: 8514.6 },
    rx: 220,
    ry: 72,
    rotationRad: 0.14,
  },
  {
    id: 'shahe-reservoir-east',
    nameZh: '沙湾水库·东湖',
    shape: 'ellipse',
    coord: { x: 7132.0, y: 8565.7 },
    rx: 195,
    ry: 75,
    rotationRad: -0.12,
  },
  {
    id: 'qinglong-lake',
    nameZh: '翠龙湖',
    shape: 'ellipse',
    coord: { x: 5107.8, y: 11473.2 },
    rx: 84,
    ry: 56,
    rotationRad: 1.45,
  },
  {
    id: 'nanhaizi-west-lake',
    nameZh: '麋鹿湿地西湖',
    shape: 'ellipse',
    coord: { x: 7730.2, y: 11673.7 },
    rx: 105,
    ry: 50,
    rotationRad: 0.66,
  },
  {
    id: 'nanhaizi-east-lake',
    nameZh: '麋鹿湿地东湖',
    shape: 'ellipse',
    coord: { x: 7895.2, y: 11707.5 },
    rx: 49,
    ry: 30,
    rotationRad: 0.73,
  },
  {
    id: 'shunyi-rowing-park',
    nameZh: '顺风赛艇水上公园',
    shape: 'ellipse',
    coord: { x: 9304.0, y: 8096.0 },
    rx: 65,
    ry: 22,
    rotationRad: 1.38,
  },
  {
    id: 'yongding-river',
    nameZh: '永宁大河',
    shape: 'polyline',
    coord: { x: 6250, y: 12620 },
    boundingRadius: 2150,
    halfWidth: 58,
    points: [
      { x: 5949, y: 10780 }, { x: 6046, y: 10980 }, { x: 6064, y: 11180 }, { x: 6153, y: 11380 },
      { x: 6269, y: 11620 }, { x: 6194, y: 11890 }, { x: 6200, y: 12160 }, { x: 6121, y: 12450 },
      { x: 6089, y: 12750 }, { x: 6016, y: 13050 }, { x: 6077, y: 13350 }, { x: 6261, y: 13750 },
      { x: 6341, y: 14080 }, { x: 6798, y: 14460 }, { x: 7160, y: 14510 },
    ],
  },
  {
    id: 'chaobai-grand-canal',
    nameZh: '顺风河·通舟大运河',
    shape: 'polyline',
    coord: { x: 9700, y: 9280 },
    boundingRadius: 2550,
    halfWidth: 52,
    points: [
      { x: 9780, y: 6930 }, { x: 9426, y: 7450 }, { x: 9309, y: 8090 }, { x: 9396, y: 8660 },
      { x: 9588, y: 9010 }, { x: 9776, y: 9280 }, { x: 9867, y: 9680 }, { x: 9863, y: 10150 },
      { x: 9905, y: 10500 }, { x: 9677, y: 10840 }, { x: 9979, y: 11250 }, { x: 10093, y: 11630 },
    ],
  },
  {
    id: 'wenyu-river',
    nameZh: '暖榆河',
    shape: 'polyline',
    coord: { x: 8250, y: 9520 },
    boundingRadius: 1550,
    halfWidth: 28,
    points: [
      { x: 7250, y: 8570 }, { x: 7733, y: 8560 }, { x: 8184, y: 8800 }, { x: 8212, y: 9100 },
      { x: 8266, y: 9700 }, { x: 8583, y: 10000 }, { x: 8836, y: 10300 }, { x: 9250, y: 10490 },
    ],
  },
  {
    id: 'shidu-juma-river',
    nameZh: '十弯峡谷河',
    shape: 'polyline',
    coord: { x: 2350, y: 13320 },
    boundingRadius: 1180,
    halfWidth: 36,
    points: [
      { x: 1480, y: 12720 }, { x: 1824, y: 12864 }, { x: 2240, y: 13040 },
      { x: 2820, y: 13660 }, { x: 3150, y: 13920 },
    ],
  },
];

function pointInPolygon(x: number, y: number, pts: readonly WorldCoord[]): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i].x;
    const yi = pts[i].y;
    const xj = pts[j].x;
    const yj = pts[j].y;
    const intersects = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

function pointNearPolyline(
  x: number,
  y: number,
  pts: readonly WorldCoord[],
  halfWidth: number
): boolean {
  const hwSq = halfWidth * halfWidth;
  for (let i = 0; i < pts.length - 1; i++) {
    const ax = pts[i].x;
    const ay = pts[i].y;
    const sx = pts[i + 1].x - ax;
    const sy = pts[i + 1].y - ay;
    const lenSq = sx * sx + sy * sy;
    if (lenSq < 1e-4) continue;
    const t = Math.max(0, Math.min(1, ((x - ax) * sx + (y - ay) * sy) / lenSq));
    const dx = x - (ax + sx * t);
    const dy = y - (ay + sy * t);
    if (dx * dx + dy * dy <= hwSq) return true;
  }
  return false;
}

/** Exact geometric containment check for any WaterZone shape (with fast bounding-radius reject). */
export function pointInWaterZone(x: number, y: number, zone: WaterZone): boolean {
  const dx = x - zone.coord.x;
  const dy = y - zone.coord.y;
  const distSq = dx * dx + dy * dy;

  switch (zone.shape) {
    case 'circle':
      return distSq <= zone.radius * zone.radius;
    case 'ring':
      return (
        distSq >= zone.innerRadius * zone.innerRadius &&
        distSq <= zone.outerRadius * zone.outerRadius
      );
    case 'ellipse': {
      const maxR = Math.max(zone.rx, zone.ry);
      if (distSq > maxR * maxR) return false;
      const rot = -(zone.rotationRad ?? 0);
      const cos = Math.cos(rot);
      const sin = Math.sin(rot);
      const lx = dx * cos - dy * sin;
      const ly = dx * sin + dy * cos;
      return (lx * lx) / (zone.rx * zone.rx) + (ly * ly) / (zone.ry * zone.ry) <= 1;
    }
    case 'polygon':
      if (distSq > zone.boundingRadius * zone.boundingRadius) return false;
      return pointInPolygon(x, y, zone.points);
    case 'polyline':
      if (distSq > zone.boundingRadius * zone.boundingRadius) return false;
      return pointNearPolyline(x, y, zone.points, zone.halfWidth);
  }
}

/** Returns the first verified Beijing water zone containing `(x, y)` in coarse pixels, or `null`. */
export function findWaterZoneAt(x: number, y: number): WaterZone | null {
  for (const zone of WATER_ZONES) {
    if (pointInWaterZone(x, y, zone)) return zone;
  }
  return null;
}
