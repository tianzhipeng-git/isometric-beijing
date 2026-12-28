import type { EnclaveDef, LandmarkDef, ThermalZone, WindCorridor } from '../types';
export { WATER_ZONES, findWaterZoneAt, pointInWaterZone } from './waterZones';

/**
 * 36 verified Greater Beijing landmarks projected from WGS-84 -> EPSG:32650 onto the
 * published `beijing-coarse-v2` pixel map (12.5 m/px coarse, 1.5625 m/px fine-5th-ring).
 * Covers Core (8), Mid-Ring (12), and Outer Greater Beijing across all 16 districts (16).
 */
export const LANDMARKS: readonly LandmarkDef[] = [
  // --- Core Imperial & Central Axis (Act 1 · regionTier: 'core', 8 landmarks) ---
  {
    id: 'forbidden-city', nameZh: '红墙大瓦房', nameEn: 'Red-Wall Grand Hall', district: '东饼区',
    category: 'imperial', regionTier: 'core', actTier: 1,
    coord: { x: 7283.3, y: 10427.4 }, fineCoord: { x: 10138.4, y: 8667.2 }, lonLat: [116.3907, 39.9163],
    inFineRegion: true, centralAxis: true, sealGlyph: '大瓦',
    factZh: '金瓦红墙的古建筑群，碧绿护城渠环抱城心主线。',
    factEn: 'Golden-tiled red-wall hall framed by an emerald moat at the city core.',
    deliveryRadius: 48, baseScore: 480, preferredAlt: 'low', featureTag: 'axis',
  },
  {
    id: 'tiananmen', nameZh: '中心大广场', nameEn: 'Central Grand Plaza', district: '东饼区',
    category: 'imperial', regionTier: 'core', actTier: 1,
    coord: { x: 7287.4, y: 10532.2 }, fineCoord: { x: 10171.2, y: 9505.6 }, lonLat: [116.3914, 39.9045],
    inFineRegion: true, centralAxis: true, sealGlyph: '广场',
    factZh: '横贯大道与南北中线交汇的开阔广场，西邻银色巨蛋剧场。',
    factEn: 'Broad plaza where the Grand Avenue meets the central line beside the silver dome.',
    deliveryRadius: 46, baseScore: 450, preferredAlt: 'low', featureTag: 'axis',
  },
  {
    id: 'drum-tower', nameZh: '敲钟报时楼', nameEn: 'Chime & Beat Towers', district: '东饼区',
    category: 'imperial', regionTier: 'core', actTier: 1,
    coord: { x: 7277.2, y: 10221.4 }, fineCoord: { x: 10089.6, y: 7019.2 }, lonLat: [116.3896, 39.9395],
    inFineRegion: true, centralAxis: true, sealGlyph: '钟鼓',
    factZh: '城心古老的报时双楼，暮鼓晨钟回荡在老巷与三连湖之间。',
    factEn: 'Twin timekeeping towers overlooking the old alleys and triple lakes.',
    deliveryRadius: 40, baseScore: 460, preferredAlt: 'low', featureTag: 'water',
  },
  {
    id: 'temple-of-heaven', nameZh: '蓝顶大圆亭', nameEn: 'Blue-Dome Rotunda', district: '东饼区',
    category: 'imperial', regionTier: 'core', actTier: 1,
    coord: { x: 7390.0, y: 10730.0 }, fineCoord: { x: 10992.0, y: 11088.0 }, lonLat: [116.4066, 39.8823],
    inFineRegion: true, centralAxis: true, sealGlyph: '蓝顶',
    factZh: '三重蓝琉璃攒尖顶矗立在千亩古柏林中，象征天圆地方。',
    factEn: 'Triple-eaved cobalt rotunda rising from centuries-old cypress groves.',
    deliveryRadius: 44, baseScore: 500, preferredAlt: 'low', featureTag: 'thermal',
  },
  {
    id: 'beihai-park', nameZh: '白萝卜宝塔', nameEn: 'White Radish Pagoda', district: '西饼区',
    category: 'park', regionTier: 'core', actTier: 1,
    coord: { x: 7241.4, y: 10349.9 }, fineCoord: { x: 9803.2, y: 8047.2 }, lonLat: [116.3845, 39.9250],
    inFineRegion: true, centralAxis: false, sealGlyph: '白塔',
    factZh: '古木环绕的水岸园林，琼岛白塔倒映在碧波池面之上。',
    factEn: 'White pagoda perched on a green isle amid serene lake waters.',
    deliveryRadius: 42, baseScore: 450, preferredAlt: 'low', featureTag: 'water',
  },
  {
    id: 'yonghe-temple', nameZh: '许愿红瓦院', nameEn: 'Wishing Red-Tile Court', district: '东饼区',
    category: 'imperial', regionTier: 'core', actTier: 1,
    coord: { x: 7425.3, y: 10154.0 }, fineCoord: { x: 11274.4, y: 6480.0 }, lonLat: [116.4112, 39.9472],
    inFineRegion: true, centralAxis: false, sealGlyph: '许愿',
    factZh: '飞檐红瓦的古色院落，香火缭绕在内环北侧。',
    factEn: 'Incense-wreathed red-tiled courtyard nestled along the inner north ring.',
    deliveryRadius: 38, baseScore: 460, preferredAlt: 'low',
  },
  {
    id: 'sanlitun', nameZh: '三里囤潮街', nameEn: 'Three-Stash Trend Street', district: '晒阳区',
    category: 'culture', regionTier: 'core', actTier: 1,
    coord: { x: 7685.7, y: 10263.1 }, fineCoord: { x: 13357.6, y: 7352.8 }, lonLat: [116.4494, 39.9351],
    inFineRegion: true, centralAxis: false, sealGlyph: '三囤',
    factZh: '潮牌云集的开放街区，入夜后霓虹与玻璃幕墙点亮东区天际。',
    factEn: 'Open-air fashion & nightlife district glowing across the eastern skyline.',
    deliveryRadius: 40, baseScore: 470, preferredAlt: 'low',
  },
  {
    id: 'workers-stadium', nameZh: '绿茵大球场', nameEn: 'Green Turf Stadium', district: '晒阳区',
    category: 'culture', regionTier: 'core', actTier: 1,
    coord: { x: 7633.4, y: 10307.2 }, fineCoord: { x: 12939.2, y: 7705.6 }, lonLat: [116.4418, 39.9301],
    inFineRegion: true, centralAxis: false, sealGlyph: '球场',
    factZh: '大饼城足球圣地，绿色看台与声浪是球迷的共同记忆。',
    factEn: 'Rebuilt temple of city football pulsing with matchday energy.',
    deliveryRadius: 44, baseScore: 460, preferredAlt: 'low',
  },

  // --- Mid-Ring Skyline, Royal Gardens & Hubs (Act 2 · regionTier: 'mid_ring', 12 landmarks) ---
  {
    id: 'olympic-tower', nameZh: '五根大钉子', nameEn: 'Five Giant Spires', district: '晒阳区',
    category: 'skyline', regionTier: 'mid_ring', actTier: 2,
    coord: { x: 7300.1, y: 9658.5 }, fineCoord: { x: 10272.8, y: 2516.0 }, lonLat: [116.3924, 40.0029],
    inFineRegion: true, centralAxis: true, sealGlyph: '五钉',
    factZh: '五座独立观景塔身组成环形造型，矗立在北中线延长线上。',
    factEn: 'Five interlocking observation towers crowning the northern skyline.',
    deliveryRadius: 42, baseScore: 520, preferredAlt: 'mid', featureTag: 'axis',
  },
  {
    id: 'birds-nest', nameZh: '大鸟窝球场', nameEn: 'Giant Nest Stadium', district: '晒阳区',
    category: 'culture', regionTier: 'mid_ring', actTier: 2,
    coord: { x: 7284.4, y: 9758.8 }, fineCoord: { x: 10147.2, y: 3318.4 }, lonLat: [116.3902, 39.9916],
    inFineRegion: true, centralAxis: true, sealGlyph: '鸟窝',
    factZh: '编织钢结构的巨型主场馆，与西侧蓝色方盒场馆隔线相望。',
    factEn: 'Woven-steel mega-stadium paired with the luminous blue cube across the axis.',
    deliveryRadius: 46, baseScore: 500, preferredAlt: 'low', featureTag: 'axis',
  },
  {
    id: 'cbd-china-zun', nameZh: '大花瓶大厦', nameEn: 'Grand Vase Tower', district: '晒阳区',
    category: 'skyline', regionTier: 'mid_ring', actTier: 2,
    coord: { x: 7747.3, y: 10471.2 }, fineCoord: { x: 13850.4, y: 9017.6 }, lonLat: [116.4586, 39.9117],
    inFineRegion: true, centralAxis: false, sealGlyph: '花瓶',
    factZh: '528米第一高楼与造型奇特的大厦并肩而立，楼宇峡谷常年劲风呼啸。',
    factEn: '528m vase-shaped skyscraper forming the city’s high-speed wind canyon.',
    deliveryRadius: 44, baseScore: 560, preferredAlt: 'mid', featureTag: 'wind_tunnel',
  },
  {
    id: 'chaoyang-park', nameZh: '晒阳大公园', nameEn: 'Sunbeam Grand Park', district: '晒阳区',
    category: 'park', regionTier: 'mid_ring', actTier: 2,
    coord: { x: 7871.3, y: 10187.0 }, fineCoord: { x: 14842.4, y: 6744.0 }, lonLat: [116.4765, 39.9438],
    inFineRegion: true, centralAxis: false, sealGlyph: '晒阳',
    factZh: '外环内最大的城市绿肺与湖面，暖流上升极适合滑翔机盘旋。',
    factEn: 'Vast lakeside park generating steady midday thermals.',
    deliveryRadius: 46, baseScore: 490, preferredAlt: 'low', featureTag: 'water',
  },
  {
    id: 'wangjing-soho', nameZh: '三块大鹅卵', nameEn: 'Three Giant Pebbles', district: '晒阳区',
    category: 'skyline', regionTier: 'mid_ring', actTier: 2,
    coord: { x: 7862.5, y: 9717.2 }, fineCoord: { x: 14772.0, y: 2985.6 }, lonLat: [116.4748, 39.9967],
    inFineRegion: true, centralAxis: false, sealGlyph: '鹅卵',
    factZh: '三座流线型白色曲线塔楼如鹅卵石跃出东北远环天际线。',
    factEn: 'Three sculpted pebble-curve towers welcoming flights from the northeast.',
    deliveryRadius: 44, baseScore: 540, preferredAlt: 'mid',
  },
  {
    id: '798-art-zone', nameZh: '897 涂鸦厂区', nameEn: '897 Graffiti Factory', district: '晒阳区',
    category: 'culture', regionTier: 'mid_ring', actTier: 2,
    coord: { x: 7964.3, y: 9829.6 }, fineCoord: { x: 15586.4, y: 3884.8 }, lonLat: [116.4898, 39.9841],
    inFineRegion: true, centralAxis: false, sealGlyph: '涂鸦',
    factZh: '锯齿形红砖厂房群化作当代艺术地标与画廊迷宫。',
    factEn: 'Sawtooth-roof red-brick factory halls transformed into an iconic art maze.',
    deliveryRadius: 42, baseScore: 530, preferredAlt: 'low',
  },
  {
    id: 'summer-palace', nameZh: '划船大园林', nameEn: 'Boating Grand Garden', district: '海垫区',
    category: 'park', regionTier: 'mid_ring', actTier: 2,
    coord: { x: 6432.8, y: 9750.6 }, fineCoord: { x: 3334.4, y: 3252.8 }, lonLat: [116.2655, 39.9918],
    inFineRegion: true, centralAxis: false, sealGlyph: '划船',
    factZh: '长寿山与辽阔大湖铺开山水画卷，贴水掠过即可满格充能。',
    factEn: 'Scenic hill and expansive boating lake—the premier water-skimming runway.',
    deliveryRadius: 52, baseScore: 580, preferredAlt: 'low', featureTag: 'water',
  },
  {
    id: 'yuanmingyuan', nameZh: '荷花残垣园', nameEn: 'Lotus Ruins Garden', district: '海垫区',
    category: 'park', regionTier: 'mid_ring', actTier: 2,
    coord: { x: 6673.0, y: 9608.7 }, fineCoord: { x: 5256.0, y: 2117.6 }, lonLat: [116.3005, 40.0080],
    inFineRegion: true, centralAxis: false, sealGlyph: '荷园',
    factZh: '福海碧波与古石遗迹静卧西北，群岛水道蜿蜒如画。',
    factEn: 'Lotus lake and historic garden waterways across the northwest.',
    deliveryRadius: 46, baseScore: 540, preferredAlt: 'low', featureTag: 'water',
  },
  {
    id: 'zhongguancun', nameZh: '码农电子村', nameEn: 'Coder Tech Village', district: '海垫区',
    category: 'skyline', regionTier: 'mid_ring', actTier: 2,
    coord: { x: 6725.2, y: 9827.5 }, fineCoord: { x: 5673.6, y: 3868.0 }, lonLat: [116.3084, 39.9834],
    inFineRegion: true, centralAxis: false, sealGlyph: '码村',
    factZh: '高校与科创大厦云集，湖畔校园与电子广场近在咫尺。',
    factEn: 'Silicon hub nestled beside leafy university campuses.',
    deliveryRadius: 42, baseScore: 510, preferredAlt: 'mid',
  },
  {
    id: 'cctv-tower', nameZh: '西环信号塔', nameEn: 'West Ring Signal Tower', district: '海垫区',
    category: 'skyline', regionTier: 'mid_ring', actTier: 2,
    coord: { x: 6664.0, y: 10406.0 }, fineCoord: { x: 5184.0, y: 8496.0 }, lonLat: [116.3001, 39.9182],
    inFineRegion: true, centralAxis: false, sealGlyph: '信塔',
    factZh: '405米西中环地标高塔，东望樱花湖面，投下修长西北塔影。',
    factEn: '405m western spire overlooking shimmering cherry-blossom lakes.',
    deliveryRadius: 42, baseScore: 520, preferredAlt: 'mid', featureTag: 'water',
  },
  {
    id: 'beijing-west-stn', nameZh: '西区大火站', nameEn: 'West Grand Station', district: '风台区',
    category: 'transit', regionTier: 'mid_ring', actTier: 2,
    coord: { x: 6764.2, y: 10616.3 }, fineCoord: { x: 5985.6, y: 10178.4 }, lonLat: [116.3150, 39.8946],
    inFineRegion: true, centralAxis: false, sealGlyph: '西站',
    factZh: '古亭飞檐与银色站棚交融的西区铁路大门，列车动脉向西延伸。',
    factEn: 'Pavilion-crowned rail gateway where western tracks fan out.',
    deliveryRadius: 46, baseScore: 520, preferredAlt: 'low',
  },
  {
    id: 'beijing-south-stn', nameZh: '南城飞碟站', nameEn: 'South Saucer Station', district: '风台区',
    category: 'transit', regionTier: 'mid_ring', actTier: 2,
    coord: { x: 7159.1, y: 10882.1 }, fineCoord: { x: 9144.8, y: 12304.8 }, lonLat: [116.3730, 39.8650],
    inFineRegion: true, centralAxis: false, sealGlyph: '南站',
    factZh: '椭圆飞碟形高铁枢纽，流线型快车从南城呼啸启程。',
    factEn: 'Elliptical saucer-shaped high-speed rail hub in the south.',
    deliveryRadius: 46, baseScore: 530, preferredAlt: 'low',
  },

  // --- Outer Greater Beijing Horizons (Act 3 & Expedition High-Value · regionTier: 'outer', 16 landmarks) ---
  {
    id: 'fragrant-hills', nameZh: '红叶香炉坡', nameEn: 'Red-Leaf Incense Slope', district: '西坡岭',
    category: 'horizon', regionTier: 'outer', actTier: 3,
    coord: { x: 5865.9, y: 9748.3 }, fineCoord: null, lonLat: [116.1825, 39.9915],
    inFineRegion: false, centralAxis: false, sealGlyph: '红叶',
    factZh: '西山红叶山脊与强劲山谷上升气流，适合高空滑翔远征。',
    factEn: 'Western ridge famous for autumn foliage and towering ridge thermals.',
    deliveryRadius: 56, baseScore: 760, preferredAlt: 'high', featureTag: 'thermal',
  },
  {
    id: 'shougang-park', nameZh: '钢铁大滑梯', nameEn: 'Steel Mega-Ramp', district: '铁炉山区',
    category: 'culture', regionTier: 'outer', actTier: 3,
    coord: { x: 5657.6, y: 10461.2 }, fineCoord: null, lonLat: [116.1530, 39.9110],
    inFineRegion: false, centralAxis: false, sealGlyph: '滑梯',
    factZh: '冰雪大跳台矗立于钢铁冷却塔群间，工业遗存化作河畔奇观。',
    factEn: 'Snow ramp soaring amid sculptural industrial blast furnaces.',
    deliveryRadius: 56, baseScore: 740, preferredAlt: 'mid',
  },
  {
    id: 'lugou-bridge', nameZh: '数狮子石桥', nameEn: 'Lion-Count Stone Bridge', district: '风台区',
    category: 'imperial', regionTier: 'outer', actTier: 3,
    coord: { x: 6080.2, y: 11011.2 }, fineCoord: null, lonLat: [116.2155, 39.8495],
    inFineRegion: false, centralAxis: false, sealGlyph: '石狮',
    factZh: '十一孔石桥横跨永宁河碧波，桥栏五百石狮数也数不清。',
    factEn: 'Eleven-arch stone bridge lined with hundreds of carved stone lions.',
    deliveryRadius: 54, baseScore: 750, preferredAlt: 'low', featureTag: 'water',
  },
  {
    id: 'capital-airport', nameZh: '东北大机场', nameEn: 'Northeast Mega-Airport', district: '顺风区',
    category: 'transit', regionTier: 'outer', actTier: 3,
    coord: { x: 8785.3, y: 9048.8 }, fineCoord: null, lonLat: [116.6095, 40.0725],
    inFineRegion: false, centralAxis: false, sealGlyph: '东航',
    factZh: '巨龙形航站楼与三条平行跑道，是全境最宏伟的航空门户。',
    factEn: 'Dragon-shaped terminal and triple runways in the northeast.',
    deliveryRadius: 64, baseScore: 860, preferredAlt: 'high',
  },
  {
    id: 'tongzhou-canal', nameZh: '通舟大运河', nameEn: 'Boatway Grand Canal', district: '通舟区',
    category: 'horizon', regionTier: 'outer', actTier: 3,
    coord: { x: 9247.3, y: 10511.3 }, fineCoord: null, lonLat: [116.6780, 39.9080],
    inFineRegion: false, centralAxis: false, sealGlyph: '运河',
    factZh: '大运河北起点与东郊新城，五河交汇碧波万里。',
    factEn: 'Northern terminus of the grand canal winding through the eastern hub.',
    deliveryRadius: 60, baseScore: 820, preferredAlt: 'low', featureTag: 'water',
  },
  {
    id: 'universal-beijing', nameZh: '魔法影城乐园', nameEn: 'Magic Cinema Resort', district: '通舟区',
    category: 'culture', regionTier: 'outer', actTier: 3,
    coord: { x: 9273.0, y: 10990.9 }, fineCoord: null, lonLat: [116.6820, 39.8540],
    inFineRegion: false, centralAxis: false, sealGlyph: '影城',
    factZh: '东远环旁的梦幻主题乐园城堡群，入夜流光溢彩点亮南岸。',
    factEn: 'Sprawling cinema theme resort glowing along the eastern ring.',
    deliveryRadius: 58, baseScore: 820, preferredAlt: 'mid',
  },
  {
    id: 'nanhaizi-park', nameZh: '麋鹿大湿地', nameEn: 'Elk Grand Wetland', district: '大星区',
    category: 'park', regionTier: 'outer', actTier: 3,
    coord: { x: 7811.2, y: 11676.6 }, fineCoord: null, lonLat: [116.4690, 39.7760],
    inFineRegion: false, centralAxis: false, sealGlyph: '麋鹿',
    factZh: '广袤的麋鹿生态湿地与连片湖面纵贯南郊旷野。',
    factEn: 'Vast elk wetland and lakeside meadows across the southern plains.',
    deliveryRadius: 60, baseScore: 780, preferredAlt: 'low', featureTag: 'water',
  },
  {
    id: 'daxing-airport', nameZh: '大海星机场', nameEn: 'Giant Starfish Airport', district: '大星区',
    category: 'transit', regionTier: 'outer', actTier: 3,
    coord: { x: 7304.0, y: 14102.0 }, fineCoord: null, lonLat: [116.4106, 39.5097],
    inFineRegion: false, centralAxis: true, sealGlyph: '海星',
    factZh: '金色海星航站楼展翅于中线极南端，是远航飞手的终极勋章。',
    factEn: 'Golden starfish mega-terminal far south on the extended central line.',
    deliveryRadius: 72, baseScore: 1180, preferredAlt: 'high',
  },
  {
    id: 'ming-tombs', nameZh: '古石象山谷', nameEn: 'Stone Elephant Valley', district: '青坪谷',
    category: 'imperial', regionTier: 'outer', actTier: 3,
    coord: { x: 6219.9, y: 7431.1 }, fineCoord: null, lonLat: [116.2314, 40.2528],
    inFineRegion: false, centralAxis: false, sealGlyph: '石象',
    factZh: '山麓神道石象与古朴石刻群，东依碧绿山谷水库。',
    factEn: 'Ancient stone-elephant avenue beside a serene valley reservoir.',
    deliveryRadius: 64, baseScore: 960, preferredAlt: 'mid', featureTag: 'water',
  },
  {
    id: 'juyongguan', nameZh: '叠翠雄关口', nameEn: 'Emerald Mountain Pass', district: '青坪谷',
    category: 'horizon', regionTier: 'outer', actTier: 3,
    coord: { x: 5121.9, y: 7093.7 }, fineCoord: null, lonLat: [116.0695, 40.2896],
    inFineRegion: false, centralAxis: false, sealGlyph: '雄关',
    factZh: '雄关盘踞关沟咽喉，叠翠峰峦间山风凛冽。',
    factEn: 'Storied mountain pass fortress guarding the dramatic canyon.',
    deliveryRadius: 62, baseScore: 980, preferredAlt: 'high', featureTag: 'thermal',
  },
  {
    id: 'badaling-great-wall', nameZh: '好汉石城墙', nameEn: "Hero's Stone Wall", district: '延晴谷',
    category: 'horizon', regionTier: 'outer', actTier: 3,
    coord: { x: 4769.7, y: 6468.3 }, fineCoord: null, lonLat: [116.0167, 40.3596],
    inFineRegion: false, centralAxis: false, sealGlyph: '好汉',
    factZh: '巍峨古老的石砌雄关，巨龙城垣绵延北岭绝巅。',
    factEn: 'Iconic stone fortress wall cresting the rugged northern mountains.',
    deliveryRadius: 68, baseScore: 1120, preferredAlt: 'high', featureTag: 'thermal',
  },
  {
    id: 'yeyahu-guanting', nameZh: '野鸭大水湾', nameEn: 'Wild Duck Grand Bay', district: '延晴谷',
    category: 'horizon', regionTier: 'outer', actTier: 3,
    coord: { x: 3472.3, y: 5871.3 }, fineCoord: null, lonLat: [115.8250, 40.4220],
    inFineRegion: false, centralAxis: false, sealGlyph: '野鸭',
    factZh: '广袤的水库大湾与全境最大候鸟湿地，碧波万顷水天一色。',
    factEn: 'Vast northwestern wetland bay and migratory bird sanctuary.',
    deliveryRadius: 72, baseScore: 1160, preferredAlt: 'low', featureTag: 'water',
  },
  {
    id: 'yanqi-lake', nameZh: '大雁歇脚湖', nameEn: 'Wild Goose Rest Lake', district: '怀柳湾',
    category: 'horizon', regionTier: 'outer', actTier: 3,
    coord: { x: 9191.6, y: 6172.2 }, fineCoord: null, lonLat: [116.6780, 40.3990],
    inFineRegion: false, centralAxis: false, sealGlyph: '大雁',
    factZh: '日出弧形地标映照北岭湖光，西望层峦叠嶂。',
    factEn: 'Lakeside scenic bay nestled below the northern mountain ridges.',
    deliveryRadius: 64, baseScore: 1020, preferredAlt: 'mid', featureTag: 'water',
  },
  {
    id: 'miyun-reservoir', nameZh: '密雾大水库', nameEn: 'Misty Grand Reservoir', district: '密雾山',
    category: 'horizon', regionTier: 'outer', actTier: 3,
    coord: { x: 10906.8, y: 5302.8 }, fineCoord: null, lonLat: [116.9200, 40.4950],
    inFineRegion: false, centralAxis: false, sealGlyph: '密雾',
    factZh: '广袤人工碧水库区，群山环抱千顷翡翠水面，极佳超长掠水航道。',
    factEn: 'Massive turquoise reservoir ringed by misty northern mountains.',
    deliveryRadius: 82, baseScore: 1240, preferredAlt: 'low', featureTag: 'water',
  },
  {
    id: 'gubei-water-town', nameZh: '边塞灯火镇', nameEn: 'Frontier Lantern Town', district: '密雾山',
    category: 'horizon', regionTier: 'outer', actTier: 3,
    coord: { x: 13257.2, y: 3957.6 }, fineCoord: null, lonLat: [117.2673, 40.6462],
    inFineRegion: false, centralAxis: false, sealGlyph: '水镇',
    factZh: '极北边塞水镇，灯火长街仰望险峻古石城墙。',
    factEn: 'Lantern-lit border water town beneath dramatic mountain walls.',
    deliveryRadius: 72, baseScore: 1350, preferredAlt: 'high', featureTag: 'thermal',
  },
  {
    id: 'jinhai-lake', nameZh: '桃源金水湖', nameEn: 'Peach Valley Gold Lake', district: '桃源谷',
    category: 'horizon', regionTier: 'outer', actTier: 3,
    coord: { x: 13599.5, y: 8140.7 }, fineCoord: null, lonLat: [117.3110, 40.1680],
    inFineRegion: false, centralAxis: false, sealGlyph: '金湖',
    factZh: '东郊山水明珠金水湖，三面青山环抱碧水帆影，桃林簇拥。',
    factEn: 'Eastern sparkling mountain-ringed sail lake surrounded by peach orchards.',
    deliveryRadius: 68, baseScore: 1180, preferredAlt: 'low', featureTag: 'water',
  },
  {
    id: 'shidu-geopark', nameZh: '十弯大峡谷', nameEn: 'Ten-Bend Grand Gorge', district: '奇岩区',
    category: 'horizon', regionTier: 'outer', actTier: 3,
    coord: { x: 1824.2, y: 12864.1 }, fineCoord: null, lonLat: [115.5980, 39.6350],
    inFineRegion: false, centralAxis: false, sealGlyph: '十弯',
    factZh: '壮丽的大型喀斯特岩溶峡谷，溪流十度回转穿行奇峰之间。',
    factEn: 'Dramatic karst canyon where the river winds ten times through sheer cliffs.',
    deliveryRadius: 72, baseScore: 1320, preferredAlt: 'mid', featureTag: 'water',
  },
  {
    id: 'lingshan-peak', nameZh: '云顶大草甸', nameEn: 'Cloudtop Grand Meadow', district: '云岭区',
    category: 'horizon', regionTier: 'outer', actTier: 3,
    coord: { x: 1175.4, y: 9389.7 }, fineCoord: null, lonLat: [115.4950, 40.0250],
    inFineRegion: false, centralAxis: false, sealGlyph: '云顶',
    factZh: '海拔2303米全境第一高峰，高山草甸与云海劲风俯瞰西岭群峰。',
    factEn: 'Highest 2,303m summit of alpine meadows and fierce ridge thermals.',
    deliveryRadius: 74, baseScore: 1360, preferredAlt: 'high', featureTag: 'thermal',
  },
];

export const FINE_LANDMARKS = LANDMARKS.filter((l) => l.inFineRegion);
export const OUTER_LANDMARKS = LANDMARKS.filter((l) => l.regionTier === 'outer');
export const LANDMARK_BY_ID: Record<string, LandmarkDef> = Object.fromEntries(
  LANDMARKS.map((l) => [l.id, l])
);

/**
 * The 2 real Beijing administrative enclaves (飞地) visible as detached floating islands
 * in the far southeast of `beijing-coarse-v2` (pixel-verified from `beijing.geojson` & tiles).
 */
export const BEIJING_ENCLAVES: readonly EnclaveDef[] = [
  {
    id: 'qinghe-west-exclave',
    nameZh: '东南神秘西岛',
    nameEn: 'Southeast Mystery West Island',
    subtitleZh: '漂浮于地图极东南角的神秘孤岛（西区）',
    factZh: '位于全境极东南角的神秘孤岛西片，占地约37平方公里，藏有高阶秘宝。',
    factEn: 'Mysterious 37 km² floating western island in the far southeast corner.',
    coord: { x: 15362, y: 16753 },
    radius: 380,
    sealGlyph: '西岛',
    rewardScore: 5000,
    rewardClockSec: 25,
    accentColor: '#1EE0C2',
  },
  {
    id: 'qinghe-east-exclave',
    nameZh: '东南神秘东岛',
    nameEn: 'Southeast Mystery East Island',
    subtitleZh: '漂浮于极东南海滨的神秘孤岛（东区）',
    factZh: '极东南神秘孤岛东片，占地约73平方公里，稻田渠网纵横，距城心百余公里。',
    factEn: 'Mysterious 73 km² eastern island of the far southeast archipelago.',
    coord: { x: 16119, y: 16541 },
    radius: 450,
    sealGlyph: '东岛',
    rewardScore: 5500,
    rewardClockSec: 28,
    accentColor: '#F5B82E',
  },
];

export const ENCLAVE_BY_ID: Record<string, EnclaveDef> = Object.fromEntries(
  BEIJING_ENCLAVES.map((e) => [e.id, e])
);

/** Warm rising air pillars over inner parks & outer Beijing mountain ridges/valleys (29 zones). */
export const THERMAL_ZONES: readonly ThermalZone[] = [
  // Core & Mid-Ring (5)
  { id: 'jingshan-thermal', nameZh: '城心山暖流', coord: { x: 7283.1, y: 10357.3 }, radius: 42, strength: 1.0 },
  { id: 'temple-cypress-thermal', nameZh: '蓝顶古柏热流', coord: { x: 7390.0, y: 10710.0 }, radius: 52, strength: 1.1 },
  { id: 'olympic-forest-thermal', nameZh: '北园热气流', coord: { x: 7295.0, y: 9580.0 }, radius: 60, strength: 1.2 },
  { id: 'chaoyang-thermal', nameZh: '晒阳绿肺暖流', coord: { x: 7875.0, y: 10140.0 }, radius: 52, strength: 1.0 },
  { id: 'longevity-hill-thermal', nameZh: '长寿山坡风', coord: { x: 6450.0, y: 9695.0 }, radius: 48, strength: 1.15 },
  // Outer Mountains, Valleys & Wetlands (24)
  { id: 'fragrant-ridge-thermal', nameZh: '红叶山脊劲风', coord: { x: 5895.0, y: 9750.0 }, radius: 95, strength: 1.4 },
  { id: 'fenghuangling-thermal', nameZh: '彩凤坡劲风', coord: { x: 5240.0, y: 8860.0 }, radius: 120, strength: 1.45 },
  { id: 'miaofeng-thermal', nameZh: '奇峰上升气流', coord: { x: 4730.0, y: 9022.0 }, radius: 130, strength: 1.5 },
  { id: 'tanzhe-valley-thermal', nameZh: '古寺禅谷暖风', coord: { x: 4792.0, y: 10519.0 }, radius: 125, strength: 1.45 },
  { id: 'lingshan-summit-thermal', nameZh: '云顶绝顶天风', coord: { x: 1260.0, y: 9380.0 }, radius: 170, strength: 1.8 },
  { id: 'baihuashan-thermal', nameZh: '繁花山高山暖流', coord: { x: 2280.0, y: 10850.0 }, radius: 155, strength: 1.65 },
  { id: 'shidu-canyon-thermal', nameZh: '十弯峡谷升腾流', coord: { x: 1860.0, y: 12840.0 }, radius: 150, strength: 1.6 },
  { id: 'shangfangshan-thermal', nameZh: '叠翠峰云海热柱', coord: { x: 3520.0, y: 13080.0 }, radius: 145, strength: 1.55 },
  { id: 'qinglong-ridge-thermal', nameZh: '翠龙湖山谷气流', coord: { x: 5060.0, y: 11460.0 }, radius: 125, strength: 1.4 },
  { id: 'juyong-canyon-thermal', nameZh: '雄关峡谷升腾流', coord: { x: 5122.0, y: 7094.0 }, radius: 135, strength: 1.55 },
  { id: 'badaling-ridge-thermal', nameZh: '好汉石城山风', coord: { x: 4820.0, y: 6520.0 }, radius: 145, strength: 1.6 },
  { id: 'yanqing-basin-thermal', nameZh: '延晴盆地上升流', coord: { x: 4160.0, y: 5680.0 }, radius: 155, strength: 1.55 },
  { id: 'haituo-peak-thermal', nameZh: '北巅劲流', coord: { x: 3409.0, y: 4707.0 }, radius: 160, strength: 1.75 },
  { id: 'mangshan-thermal', nameZh: '青龙脊天池热流', coord: { x: 6450.0, y: 7420.0 }, radius: 130, strength: 1.45 },
  { id: 'mutianyu-ridge-thermal', nameZh: '北岭雄关暖流', coord: { x: 8480.0, y: 5856.0 }, radius: 150, strength: 1.6 },
  { id: 'huairou-valley-thermal', nameZh: '大雁湖谷山风', coord: { x: 8960.0, y: 6280.0 }, radius: 135, strength: 1.5 },
  { id: 'yunmeng-ridge-thermal', nameZh: '云雾山云海热柱', coord: { x: 9329.0, y: 4802.0 }, radius: 165, strength: 1.7 },
  { id: 'wuling-miyun-thermal', nameZh: '密雾北岭暖流', coord: { x: 12180.0, y: 4460.0 }, radius: 165, strength: 1.65 },
  { id: 'shunyi-greenbelt-thermal', nameZh: '顺风河绿洲热柱', coord: { x: 9620.0, y: 8450.0 }, radius: 135, strength: 1.4 },
  { id: 'pinggu-peach-thermal', nameZh: '桃源桃花海热柱', coord: { x: 12460.0, y: 8180.0 }, radius: 150, strength: 1.5 },
  { id: 'jinhai-valley-thermal', nameZh: '东郊金水山风', coord: { x: 13440.0, y: 8060.0 }, radius: 145, strength: 1.55 },
  { id: 'grand-canal-forest-thermal', nameZh: '大运河森林暖流', coord: { x: 9450.0, y: 10720.0 }, radius: 135, strength: 1.4 },
  { id: 'nanhaizi-meadow-thermal', nameZh: '麋鹿湿地热柱', coord: { x: 7811.0, y: 11677.0 }, radius: 130, strength: 1.35 },
  { id: 'daxing-forest-thermal', nameZh: '永宁河森林暖流', coord: { x: 6860.0, y: 13450.0 }, radius: 145, strength: 1.5 },
];

/**
 * 11 organic curved Beijing jetstream highways: 3 core urban wind channels +
 * 8 wide (260–360px halfWidth) interconnected Greater Beijing suburban wind highways.
 */
export const WIND_CORRIDORS: readonly WindCorridor[] = [
  // --- Core Urban Corridors (3) ---
  {
    id: 'central-axis-corridor', nameZh: '中线穿风走廊', halfWidth: 58, speedBonus: 0.36, bidirectional: true, accentColor: '#F5C445',
    points: [{ x: 7295, y: 9560 }, { x: 7288, y: 9850 }, { x: 7280, y: 10220 }, { x: 7285, y: 10540 }, { x: 7345, y: 10860 }, { x: 7490, y: 11260 }],
  },
  {
    id: 'changan-avenue-corridor', nameZh: '横贯大道风道', halfWidth: 54, speedBonus: 0.35, bidirectional: true, accentColor: '#3CE8F5',
    points: [{ x: 5820, y: 10470 }, { x: 6420, y: 10495 }, { x: 6950, y: 10512 }, { x: 7450, y: 10510 }, { x: 8020, y: 10505 }, { x: 8780, y: 10508 }, { x: 9240, y: 10510 }],
  },
  {
    id: 'cbd-wind-tunnel', nameZh: '摩天风洞', halfWidth: 56, speedBonus: 0.42, bidirectional: true, accentColor: '#38E8D8',
    points: [{ x: 7870, y: 9720 }, { x: 7855, y: 10040 }, { x: 7775, y: 10280 }, { x: 7746, y: 10475 }, { x: 7768, y: 10720 }],
  },
  // --- Outer Interconnected Regional Wind Highways (8, halfWidth 260–360px) ---
  {
    id: 'great-wall-ridge-stream', nameZh: '北岭石城高空急流', halfWidth: 320, speedBonus: 0.48, bidirectional: true, accentColor: '#B86BFF',
    points: [{ x: 3560, y: 5890 }, { x: 4770, y: 6468 }, { x: 5460, y: 7180 }, { x: 6420, y: 7360 }, { x: 7620, y: 6520 }, { x: 8780, y: 6040 }, { x: 10480, y: 5360 }, { x: 12050, y: 4680 }, { x: 13220, y: 4010 }],
  },
  {
    id: 'north-axis-express', nameZh: '北郊石象远征风道', halfWidth: 260, speedBonus: 0.44, bidirectional: true, accentColor: '#7CE8FF',
    points: [{ x: 7295, y: 9560 }, { x: 6920, y: 8560 }, { x: 6320, y: 7460 }, { x: 7480, y: 6980 }, { x: 8760, y: 6780 }, { x: 9680, y: 5980 }, { x: 10860, y: 5320 }],
  },
  {
    id: 'chaobai-canal-corridor', nameZh: '通舟大运河纵贯风道', halfWidth: 270, speedBonus: 0.45, bidirectional: true, accentColor: '#56C8FF',
    points: [{ x: 10840, y: 5360 }, { x: 9740, y: 6720 }, { x: 9320, y: 8060 }, { x: 8840, y: 9020 }, { x: 9660, y: 9760 }, { x: 9340, y: 10540 }, { x: 9280, y: 11060 }],
  },
  {
    id: 'eastern-pinggu-highway', nameZh: '顺风桃源金水风廊', halfWidth: 290, speedBonus: 0.46, bidirectional: true, accentColor: '#68E4CD',
    points: [{ x: 8785, y: 9048 }, { x: 9640, y: 8520 }, { x: 10940, y: 8340 }, { x: 12360, y: 8220 }, { x: 13580, y: 8140 }],
  },
  {
    id: 'yongding-river-jet', nameZh: '永宁河谷南下风道', halfWidth: 280, speedBonus: 0.46, bidirectional: true, accentColor: '#1EE0C2',
    points: [{ x: 5680, y: 10460 }, { x: 6060, y: 11040 }, { x: 6200, y: 11920 }, { x: 6090, y: 12920 }, { x: 6480, y: 13960 }, { x: 7304, y: 14102 }],
  },
  {
    id: 'western-hills-corridor', nameZh: '西岭繁花云顶天风', halfWidth: 310, speedBonus: 0.48, bidirectional: true, accentColor: '#F5C445',
    points: [{ x: 5866, y: 9748 }, { x: 4760, y: 9120 }, { x: 3180, y: 9260 }, { x: 1280, y: 9420 }, { x: 2180, y: 10880 }, { x: 1860, y: 12840 }],
  },
  {
    id: 'southern-gorge-arc', nameZh: '奇岩十弯南郊风带', halfWidth: 290, speedBonus: 0.46, bidirectional: true, accentColor: '#FF9E64',
    points: [{ x: 1860, y: 12840 }, { x: 3480, y: 13040 }, { x: 5120, y: 12280 }, { x: 6340, y: 12960 }, { x: 7304, y: 14080 }, { x: 8420, y: 12620 }, { x: 9270, y: 11020 }],
  },
  {
    id: 'southeast-enclave-jetstream', nameZh: '孤岛秘境远航风带', halfWidth: 360, speedBonus: 0.56, bidirectional: true, accentColor: '#F5B82E',
    points: [{ x: 9260, y: 11100 }, { x: 10420, y: 12280 }, { x: 11880, y: 13680 }, { x: 13540, y: 15120 }, { x: 15280, y: 16580 }, { x: 16050, y: 16560 }],
  },
];
