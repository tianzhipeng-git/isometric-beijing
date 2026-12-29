/**
 * 54 curated Greater Beijing Expedition items (all with pre-rendered 128×128 transparent WebP icons):
 * - 32 original Beijing collectibles
 * - 2 hidden Gendou red collectibles (`exclusivePool: 'gendou'`)
 * - 8 district-exclusive specialty relics
 * - 6 volatile high-risk contraband items (`safeBoxAllowed: false`)
 * - 4 district vault keycards (`keycard`)
 * - 2 hideout/barter salvage parts (`salvage`)
 * Plus 6 Relic Sets and district/zone/crate/difficulty-weighted loot rolling.
 */

import {
  LOOT_RARITY_ORDER,
  type ContrabandSpec,
  type CrateTier,
  type ExpeditionDistrictId,
  type LootItemDef,
  type LootItemKind,
  type LootRarity,
  type LootZoneTier,
  type RaidDifficultyId,
  type RelicSetDef,
  type RelicSetId,
} from '../types/expedition';
import { RAID_DIFFICULTY_BY_ID } from './expeditionLoadout';

interface MakeItemExtra {
  itemKind?: LootItemKind;
  enclaveIds?: readonly string[];
  districtIds?: readonly ExpeditionDistrictId[];
  exclusivePool?: string;
  safeBoxAllowed?: boolean;
  volatility?: ContrabandSpec;
  keycardTargetDistrictId?: ExpeditionDistrictId;
  setId?: RelicSetId;
}

function makeItem(
  id: string,
  nameZh: string,
  rarity: LootRarity,
  gridW: 1 | 2 | 3,
  gridH: 1 | 2 | 3,
  baseValue: number,
  weight: number,
  scanDurationSec: number,
  originRegion: LootZoneTier,
  landmarkIds: readonly string[],
  loreZh: string,
  extra: MakeItemExtra = {}
): LootItemDef {
  return {
    id,
    nameZh,
    rarity,
    itemKind: extra.itemKind ?? 'collectible',
    gridW,
    gridH,
    baseValue,
    weight,
    scanDurationSec,
    iconPath: `/assets/icons/loot/${id}.webp`,
    iconKind: 'webp',
    originRegion,
    landmarkIds,
    ...(extra.enclaveIds ? { enclaveIds: extra.enclaveIds } : {}),
    ...(extra.districtIds ? { districtIds: extra.districtIds } : {}),
    ...(extra.exclusivePool ? { exclusivePool: extra.exclusivePool } : {}),
    ...(extra.safeBoxAllowed !== undefined ? { safeBoxAllowed: extra.safeBoxAllowed } : {}),
    ...(extra.volatility ? { volatility: extra.volatility } : {}),
    ...(extra.keycardTargetDistrictId ? { keycardTargetDistrictId: extra.keycardTargetDistrictId } : {}),
    ...(extra.setId ? { setId: extra.setId } : {}),
    loreZh,
  };
}

export const LOOT_TABLE: readonly LootItemDef[] = [
  // =========================================================================
  // ORIGINAL 32 BEIJING COLLECTIBLES (Pre-rendered WebP icons)
  // =========================================================================
  // --- RED (8) ---
  makeItem('imperial-nine-dragon-seal', '红墙九龙玉印', 'red', 2, 2, 2_200_000, 4.5, 2.4,
    'core', ['forbidden-city'], '红墙大瓦房密库镇馆之宝，九龙盘纽温润生光。',
    { districtIds: ['forbidden_citadel'], setId: 'imperial_axis' }),
  makeItem('qinghe-secret-dossier', '东南孤岛绝密印匣', 'red', 2, 3, 2_050_000, 6.0, 2.4,
    'enclave', [], '封存于东南孤岛深处的朱漆铜封印匣。',
    { enclaveIds: ['qinghe-west-exclave', 'qinghe-east-exclave'], districtIds: ['qinghe_enclave'], setId: 'classified_vault' }),
  makeItem('yuanmingyuan-bronze-head', '荷园十二兽首', 'red', 2, 2, 1_680_000, 5.2, 2.3,
    'mid_ring', ['yuanmingyuan'], '古园水力铜钟遗珍，鎏金工艺纤毫毕现。',
    { districtIds: ['royal_lakes'], setId: 'royal_gardens' }),
  makeItem('daxing-phoenix-core', '海星凤凰金芯', 'red', 2, 2, 1_520_000, 4.8, 2.2,
    'outer', ['daxing-airport'], '南线巨翼航站楼高能航空原型核心。',
    { districtIds: ['airport_hangars'], setId: 'classified_vault' }),
  makeItem('great-wall-dragon-blade', '雄关镇山龙纹剑', 'red', 1, 3, 1_380_000, 3.8, 2.2,
    'outer', ['juyongguan', 'badaling-great-wall'], '北岭古关守将佩剑，霜刃暗刻蟠龙纹。',
    { districtIds: ['greatwall_highlands'], setId: 'frontier_passes' }),
  makeItem('armillary-sphere-gold', '鎏金古观象浑天仪', 'red', 2, 2, 1_180_000, 4.6, 2.1,
    'core', ['forbidden-city', 'tiananmen'], '古观象台缩微鎏金赤道仪。',
    { districtIds: ['forbidden_citadel'], setId: 'imperial_axis' }),
  makeItem('miyun-jade-dragon-vessel', '北岭翠玉龙纹尊', 'red', 2, 2, 1_020_000, 4.2, 2.1,
    'outer', ['miyun-reservoir', 'gubei-water-town'], '北岭深处出土整玉雕尊，碧色如密雾湖水。',
    { districtIds: ['greatwall_highlands'], setId: 'frontier_passes' }),
  makeItem('cbd-vault-gold-case', '花瓶绝密金砖箱', 'red', 2, 3, 880_000, 8.5, 2.0,
    'mid_ring', ['cbd-china-zun'], '满载足金金条的钛合金密码箱，沉重而耀眼。',
    { districtIds: ['cbd_canyon'], setId: 'olympic_metro' }),

  // --- HIDDEN GENDOU REDS (2 — exclusive to 哏儿都主城 vault crate) ---
  makeItem('gendou-giant-twist', '大麻花', 'red', 2, 1, 1_880_000, 2.6, 2.2,
    'enclave', [], '哏儿都老字号非遗巨型什锦麻花，金黄酥脆香飘十里，藏家重金难求。',
    { exclusivePool: 'gendou' }),
  makeItem('renji-smoked-chicken', '任记熏鸡', 'red', 2, 2, 1_760_000, 3.2, 2.15,
    'enclave', [], '哏儿都百年秘卤松柏熏鸡，枣红油亮骨酥肉香，黑市常年高价悬赏。',
    { exclusivePool: 'gendou' }),

  // --- GOLD (8) ---
  makeItem('temple-cobalt-finial', '蓝顶琉璃宝顶', 'gold', 2, 2, 520_000, 3.6, 1.5,
    'core', ['temple-of-heaven'], '蓝顶圆亭同窑烧制霁蓝琉璃鎏金攒尖顶。',
    { districtIds: ['forbidden_citadel'], setId: 'imperial_axis' }),
  makeItem('olympic-torch-gold', '盛会金羽圣火炬', 'gold', 1, 2, 460_000, 2.2, 1.4,
    'mid_ring', ['birds-nest', 'olympic-tower'], '盛会典藏鎏金火炬，飘带仍带余温。',
    { districtIds: ['olympic_corridor'], setId: 'olympic_metro' }),
  makeItem('shichahai-gold-whistle', '沉底鎏金鸽哨', 'gold', 1, 1, 420_000, 0.8, 1.4,
    'core', ['drum-tower'], '老巷湖底捞出的名匠金哨，轻巧易入安全箱。',
    { districtIds: ['hutong_alley'], setId: 'old_beijing' }),
  makeItem('summer-palace-jade-boat', '大湖白玉石舫', 'gold', 2, 1, 380_000, 2.6, 1.3,
    'mid_ring', ['summer-palace'], '园林水岸珍藏的羊脂白玉微雕摆件。',
    { districtIds: ['royal_lakes'], setId: 'royal_gardens' }),
  makeItem('lama-gold-vajra', '许愿院鎏金金刚杵', 'gold', 1, 2, 340_000, 2.0, 1.3,
    'core', ['yonghe-temple'], '古法精铸的五股鎏金法器。',
    { districtIds: ['hutong_alley'] }),
  makeItem('beihai-white-stupa-relic', '白塔珍藏舍利匣', 'gold', 1, 2, 310_000, 2.1, 1.3,
    'core', ['beihai-park'], '象牙白与错金嵌玉的微缩白塔宝匣。',
    { districtIds: ['hutong_alley', 'royal_lakes'], setId: 'royal_gardens' }),
  makeItem('shougang-titanium-medal', '滑梯冰雪纯金勋章', 'gold', 1, 1, 275_000, 1.0, 1.2,
    'outer', ['shougang-park'], '高炉精钢与足金复合锻造的冰雪纪念章。',
    { districtIds: ['outer_suburbs'], setId: 'olympic_metro' }),
  makeItem('canal-tribute-ledger', '通舟漕运金册', 'gold', 2, 1, 240_000, 1.8, 1.2,
    'outer', ['tongzhou-canal'], '泥金抄录的大运河古法漕粮总册。',
    { districtIds: ['outer_suburbs'], setId: 'frontier_passes' }),

  // --- PURPLE (6) ---
  makeItem('cloisonne-vase', '景泰蓝缠枝赏瓶', 'purple', 1, 2, 180_000, 1.8, 0.95,
    'core', ['forbidden-city', 'temple-of-heaven'], '掐丝珐琅缠枝莲纹，古法工艺瑰宝。',
    { districtIds: ['forbidden_citadel'], setId: 'imperial_axis' }),
  makeItem('peking-opera-crown', '鎏金点翠凤冠', 'purple', 2, 2, 165_000, 2.4, 0.9,
    'core', ['tiananmen', 'sanlitun'], '老戏楼镇箱名角凤冠，翠羽流光溢彩。',
    { districtIds: ['hutong_alley'], setId: 'old_beijing' }),
  makeItem('hutong-bronze-knocker', '古院椒图铜门环', 'purple', 1, 1, 140_000, 1.4, 0.85,
    'core', ['drum-tower', 'beihai-park'], '朱门古铜兽面铺首，叩之清越。',
    { districtIds: ['hutong_alley'], setId: 'old_beijing' }),
  makeItem('798-neon-sculpture', '897赛博青铜像', 'purple', 1, 2, 128_000, 2.0, 0.85,
    'mid_ring', ['798-art-zone', 'wangjing-soho'], '涂鸦厂房限量紫光青铜潮玩雕塑。',
    { districtIds: ['olympic_corridor'], setId: 'olympic_metro' }),
  makeItem('fragrant-hills-amber', '红叶坡琥珀印', 'purple', 1, 1, 112_000, 0.7, 0.8,
    'outer', ['fragrant-hills'], '透亮金珀中凝住一整片深秋红叶坡霜叶。',
    { districtIds: ['greatwall_highlands'], setId: 'royal_gardens' }),
  makeItem('rail-brass-pocketwatch', '老铁道黄铜怀表', 'purple', 1, 1, 95_000, 0.6, 0.75,
    'mid_ring', ['beijing-west-stn', 'beijing-south-stn'], '百年铁路司务长黄铜校时怀表，走时仍准。',
    { districtIds: ['outer_suburbs'] }),

  // --- BLUE (5) ---
  makeItem('swallow-silk-kite', '手绘真丝沙燕风筝', 'blue', 2, 1, 68_000, 0.6, 0.6,
    'mid_ring', ['chaoyang-park', 'summer-palace'], '非遗传人手绘绢面，轻盈若羽。',
    { districtIds: ['royal_lakes', 'cbd_canyon'] }),
  makeItem('snuff-bottle-jade', '内画鼻烟壶', 'blue', 1, 1, 56_000, 0.4, 0.55,
    'core', ['drum-tower', 'yonghe-temple'], '水晶壶内反笔绘就大饼城雪景，配珊瑚盖。',
    { districtIds: ['hutong_alley'], setId: 'old_beijing' }),
  makeItem('cricket-gourd', '雕花蛐蛐葫芦', 'blue', 1, 1, 46_000, 0.3, 0.5,
    'core', ['temple-of-heaven', 'beihai-park'], '范制秋虫葫芦，盘出温润枣红包浆。',
    { districtIds: ['hutong_alley'], setId: 'old_beijing' }),
  makeItem('porcelain-tea-set', '青花三才盖碗', 'blue', 1, 1, 38_000, 0.5, 0.48,
    'mid_ring', ['zhongguancun', 'cctv-tower'], '胎薄如纸的青花三才盖碗，釉色清雅。',
    { districtIds: ['olympic_corridor'] }),
  makeItem('aviation-flight-log', '双翼航校铜罗盘', 'blue', 1, 1, 32_000, 0.5, 0.45,
    'outer', ['nanhaizi-park', 'capital-airport'], '老机场飞行教官随身黄铜指北罗盘。',
    { districtIds: ['airport_hangars'], setId: 'frontier_passes' }),

  // --- GREEN (5) ---
  makeItem('sugar-hulu-charm', '冰糖葫芦挂件', 'green', 1, 1, 22_000, 0.2, 0.38,
    'core', ['tiananmen', 'sanlitun'], '琉璃烧制的红果糖衣挂坠，冬日市井气息。',
    { districtIds: ['hutong_alley'] }),
  makeItem('brick-tile-rubbing', '钟鼓瓦当拓片', 'green', 1, 1, 18_000, 0.3, 0.35,
    'core', ['drum-tower'], '宣纸朱拓古瓦当纹样，墨香犹存。',
    { districtIds: ['hutong_alley'] }),
  makeItem('vintage-bus-ticket', '大饼城怀旧车票册', 'green', 1, 1, 14_000, 0.2, 0.33,
    'mid_ring', ['workers-stadium', 'beijing-west-stn'], '泛黄的无轨电车与老地铁纸质票根合集。',
    { districtIds: ['cbd_canyon'] }),
  makeItem('copper-tea-can', '茉莉花茶锡罐', 'green', 1, 1, 11_000, 0.4, 0.32,
    'core', ['yonghe-temple', 'sanlitun'], '老茶庄雕花双盖防潮锡罐。',
    { districtIds: ['hutong_alley'] }),
  makeItem('hutong-pigeon-feather', '银哨白鸽翎', 'green', 1, 1, 8_000, 0.1, 0.3,
    'core', ['beihai-park', 'forbidden-city'], '系着细银环的洁白鸽翎，轻若无物。',
    { districtIds: ['hutong_alley'] }),

  // =========================================================================
  // +8 DISTRICT SPECIALTY COLLECTIBLES
  // =========================================================================
  makeItem('zgc-quantum-crystal', '码农村量子晶核', 'gold', 1, 2, 410_000, 1.5, 1.35,
    'mid_ring', ['zhongguancun'], '北线实验室封装的低温超导光晶模块。',
    { districtIds: ['olympic_corridor'] }),
  makeItem('cbd-platinum-bond', '摩天暗网不记名金券', 'gold', 2, 1, 360_000, 0.9, 1.3,
    'mid_ring', ['cbd-china-zun', 'sanlitun'], '摩天金库流出的钛箔加密债券，轻盈值钱。',
    { districtIds: ['cbd_canyon'] }),
  makeItem('capital-turbine-blade', '东航机库单晶涡轮叶', 'purple', 1, 2, 175_000, 2.3, 0.9,
    'outer', ['capital-airport', 'daxing-airport'], '稀有航空单晶合金叶片，军工级精密铸造。',
    { districtIds: ['airport_hangars'] }),
  makeItem('yanqi-meteor-seal', '大雁天外陨铁印', 'purple', 1, 1, 158_000, 1.6, 0.88,
    'outer', ['yanqi-lake', 'miyun-reservoir'], '北岭山麓陨铁琢成的高密度徽印。',
    { districtIds: ['greatwall_highlands'] }),
  makeItem('kunming-lotus-jade', '大湖荷花碧玉佩', 'purple', 1, 1, 136_000, 0.6, 0.82,
    'mid_ring', ['summer-palace', 'yuanmingyuan'], '西湖园林遗落的冰种翠玉荷花佩。',
    { districtIds: ['royal_lakes'] }),
  makeItem('lugou-stone-lion-mini', '石狮桥青石镇纸', 'blue', 1, 1, 62_000, 1.2, 0.55,
    'outer', ['lugou-bridge'], '仿古精雕青石小狮，稳重压案。',
    { districtIds: ['outer_suburbs'] }),
  makeItem('shidu-fossil-slab', '十弯玄武古化石', 'blue', 2, 1, 54_000, 1.8, 0.52,
    'outer', ['shidu-geopark', 'lingshan-peak'], '奇岩峡谷采出的完整三叶虫岩板。',
    { districtIds: ['outer_suburbs'] }),
  makeItem('ming-tomb-brass-token', '石象谷玄铜通行符', 'blue', 1, 1, 48_000, 0.7, 0.5,
    'outer', ['ming-tombs', 'juyongguan'], '北郊古谷守卫铜牌，纹饰古朴。',
    { districtIds: ['greatwall_highlands'] }),

  // =========================================================================
  // +6 VOLATILE CONTRABAND (`safeBoxAllowed: false` — High Risk / High Reward)
  // =========================================================================
  makeItem('volatile-reactor-cell', '失稳聚变芯', 'red', 2, 2, 1_950_000, 7.5, 2.25,
    'outer', ['daxing-airport', 'capital-airport'], '极高能试验堆芯，持续升温并受击易爆。',
    {
      itemKind: 'contraband', safeBoxAllowed: false,
      districtIds: ['airport_hangars', 'qinghe_enclave'], setId: 'classified_vault',
      volatility: {
        heatPerSec: 1.8, pingIntervalSec: 12, stabilityMax: 100,
        hitStabilityLoss: 45, explodeDamage: 1, warningZh: '受击失稳引爆 · 禁入安全箱',
      },
    }),
  makeItem('encrypted-blackbox', '绝密航空黑匣子', 'red', 1, 2, 1_320_000, 3.8, 2.05,
    'mid_ring', ['cbd-china-zun', 'olympic-tower'], '持续向外广播加密求救信标，无法装入安全箱。',
    {
      itemKind: 'contraband', safeBoxAllowed: false,
      districtIds: ['cbd_canyon', 'olympic_corridor'], setId: 'classified_vault',
      volatility: {
        heatPerSec: 2.1, pingIntervalSec: 9, stabilityMax: 100,
        hitStabilityLoss: 30, explodeDamage: 1, warningZh: '高频广播信号 · 禁入安全箱',
      },
    }),
  makeItem('imperial-mercury-urn', '红墙水银鎏金瓶', 'gold', 2, 2, 760_000, 6.8, 1.5,
    'core', ['forbidden-city', 'temple-of-heaven'], '内盛古法朱砂水银，沉重易碎，严禁入安全箱。',
    {
      itemKind: 'contraband', safeBoxAllowed: false,
      districtIds: ['forbidden_citadel'],
      volatility: {
        heatPerSec: 1.1, stabilityMax: 100,
        hitStabilityLoss: 40, explodeDamage: 1, warningZh: '重压易裂泄露 · 禁入安全箱',
      },
    }),
  makeItem('sam-guidance-core', '防空制导核心', 'gold', 1, 2, 680_000, 4.2, 1.45,
    'core', ['forbidden-city', 'capital-airport'], '拆自禁飞区雷达阵列的火控芯片，强烈吸引猎手。',
    {
      itemKind: 'contraband', safeBoxAllowed: false,
      districtIds: ['forbidden_citadel', 'airport_hangars'],
      volatility: {
        heatPerSec: 1.6, pingIntervalSec: 11, stabilityMax: 100,
        hitStabilityLoss: 35, explodeDamage: 1, warningZh: '触发雷达追踪 · 禁入安全箱',
      },
    }),
  makeItem('smuggled-chip-wafer', '走私光刻晶圆匣', 'gold', 2, 1, 590_000, 2.8, 1.35,
    'mid_ring', ['zhongguancun', 'cbd-china-zun'], '未申报的精密晶圆箱，受击即破损。',
    {
      itemKind: 'contraband', safeBoxAllowed: false,
      districtIds: ['olympic_corridor', 'cbd_canyon'],
      volatility: {
        heatPerSec: 1.0, stabilityMax: 100,
        hitStabilityLoss: 50, explodeDamage: 0, warningZh: '极脆受击损毁 · 禁入安全箱',
      },
    }),
  makeItem('bio-cryo-canister', '低温生物样本罐', 'purple', 1, 2, 340_000, 3.5, 0.95,
    'mid_ring', ['798-art-zone', 'summer-palace'], '恒温压力样本罐，需快速带离防失压。',
    {
      itemKind: 'contraband', safeBoxAllowed: false,
      districtIds: ['royal_lakes', 'olympic_corridor'],
      volatility: {
        heatPerSec: 0.9, stabilityMax: 100,
        hitStabilityLoss: 38, explodeDamage: 1, warningZh: '失压易爆 · 禁入安全箱',
      },
    }),

  // =========================================================================
  // +4 DISTRICT VAULT KEYCARDS (`keycard` — stashed on extract)
  // =========================================================================
  makeItem('key-imperial-vault', '红墙秘库密钥卡', 'gold', 1, 1, 260_000, 0.2, 1.1,
    'core', ['drum-tower', 'forbidden-city'], '静默开启红墙密库与暗巷撤离点的加密卡。',
    { itemKind: 'keycard', districtIds: ['hutong_alley', 'forbidden_citadel'], keycardTargetDistrictId: 'forbidden_citadel' }),
  makeItem('key-cbd-safe', '花瓶金库密钥卡', 'purple', 1, 1, 185_000, 0.2, 0.85,
    'mid_ring', ['cbd-china-zun', 'olympic-tower'], '开启花瓶高层加密金库，免去强拆警报。',
    { itemKind: 'keycard', districtIds: ['olympic_corridor', 'cbd_canyon'], keycardTargetDistrictId: 'cbd_canyon' }),
  makeItem('key-airport-hangar', '双港机库密钥卡', 'purple', 1, 1, 195_000, 0.2, 0.85,
    'outer', ['capital-airport', 'daxing-airport'], '静默解锁东航/海星禁航加密机库。',
    { itemKind: 'keycard', districtIds: ['airport_hangars', 'olympic_corridor'], keycardTargetDistrictId: 'airport_hangars' }),
  makeItem('key-blackout-pass', '天网绝密通行证', 'red', 1, 1, 480_000, 0.2, 1.7,
    'outer', ['daxing-airport', 'juyongguan'], '进入「绝密天网」行动或静默开启东南孤岛金库的最高凭证。',
    { itemKind: 'keycard', districtIds: ['qinghe_enclave', 'greatwall_highlands'], keycardTargetDistrictId: 'qinghe_enclave' }),

  // =========================================================================
  // +2 HIDEOUT / BARTER SALVAGE PARTS (`salvage` — stashed on extract)
  // =========================================================================
  makeItem('salvage-titanium-alloy', '钛合金结构件', 'blue', 1, 1, 45_000, 1.4, 0.45,
    'mid_ring', ['shougang-park', 'capital-airport'], '藏身处货舱与安全仓扩容必需的高强合金材。',
    { itemKind: 'salvage', districtIds: ['airport_hangars', 'cbd_canyon', 'outer_suburbs'] }),
  makeItem('salvage-cipher-module', '加密航电芯', 'purple', 1, 1, 92_000, 0.6, 0.72,
    'mid_ring', ['zhongguancun', 'olympic-tower'], '升级军械库与黑市情报网的核心航电芯片。',
    { itemKind: 'salvage', districtIds: ['olympic_corridor', 'hutong_alley', 'forbidden_citadel'] }),
];

export const LOOT_BY_ID: Record<string, LootItemDef> = Object.fromEntries(
  LOOT_TABLE.map((item) => [item.id, item])
);

export const COLLECTIBLE_LOOT_TABLE: readonly LootItemDef[] = LOOT_TABLE.filter(
  (item) => item.itemKind === 'collectible' || item.itemKind === 'contraband'
);

export const KEYCARD_ITEM_IDS: readonly string[] = LOOT_TABLE
  .filter((i) => i.itemKind === 'keycard')
  .map((i) => i.id);

export const SALVAGE_ITEM_IDS: readonly string[] = LOOT_TABLE
  .filter((i) => i.itemKind === 'salvage')
  .map((i) => i.id);

export const GENDOU_HIDDEN_RED_IDS = [
  'gendou-giant-twist',
  'renji-smoked-chicken',
] as const;

const STANDARD_LOOT_TABLE = LOOT_TABLE.filter((i) => !i.exclusivePool);

export const LOOT_BY_RARITY: Record<LootRarity, readonly LootItemDef[]> = {
  green: STANDARD_LOOT_TABLE.filter((i) => i.rarity === 'green'),
  blue: STANDARD_LOOT_TABLE.filter((i) => i.rarity === 'blue'),
  purple: STANDARD_LOOT_TABLE.filter((i) => i.rarity === 'purple'),
  gold: STANDARD_LOOT_TABLE.filter((i) => i.rarity === 'gold'),
  red: STANDARD_LOOT_TABLE.filter((i) => i.rarity === 'red'),
};

export const RELIC_SETS: readonly RelicSetDef[] = [
  {
    id: 'imperial_axis',
    nameZh: '红墙中线',
    itemIds: ['imperial-nine-dragon-seal', 'armillary-sphere-gold', 'temple-cobalt-finial', 'cloisonne-vase'],
    bonusLabelZh: '藏品基础估值 +8%',
    accentColor: '#F5B82E',
    effects: { lootValueMult: 0.08 },
  },
  {
    id: 'royal_gardens',
    nameZh: '西湖园林',
    itemIds: ['yuanmingyuan-bronze-head', 'summer-palace-jade-boat', 'beihai-white-stupa-relic', 'fragrant-hills-amber'],
    bonusLabelZh: '低空扫箱速率 +15%',
    accentColor: '#4CD98A',
    effects: { scanSpeedMult: 0.15 },
  },
  {
    id: 'olympic_metro',
    nameZh: '摩天盛会',
    itemIds: ['cbd-vault-gold-case', 'olympic-torch-gold', 'shougang-titanium-medal', '798-neon-sculpture'],
    bonusLabelZh: '武器散热速率 +12%',
    accentColor: '#38B8FF',
    effects: { weaponCoolMult: 0.12 },
  },
  {
    id: 'frontier_passes',
    nameZh: '北岭关隘',
    itemIds: ['great-wall-dragon-blade', 'miyun-jade-dragon-vessel', 'canal-tribute-ledger', 'aviation-flight-log'],
    bonusLabelZh: '撤离悬停耗时 -12%',
    accentColor: '#B86BFF',
    effects: { extractTimeMult: 0.88 },
  },
  {
    id: 'old_beijing',
    nameZh: '老城烟火',
    itemIds: ['shichahai-gold-whistle', 'peking-opera-crown', 'hutong-bronze-knocker', 'snuff-bottle-jade', 'cricket-gourd'],
    bonusLabelZh: '战备消耗品费用 -15%',
    accentColor: '#FF9A4A',
    effects: { consumableCostMult: 0.85 },
  },
  {
    id: 'classified_vault',
    nameZh: '绝密禁区',
    itemIds: ['qinghe-secret-dossier', 'daxing-phoenix-core', 'volatile-reactor-cell', 'encrypted-blackbox'],
    bonusLabelZh: '高危与大红权重 +10%',
    accentColor: '#FF4655',
    effects: { highTierWeightBonus: 0.1 },
  },
];

export const RELIC_SET_BY_ID: Record<RelicSetId, RelicSetDef> = Object.fromEntries(
  RELIC_SETS.map((s) => [s.id, s])
) as Record<RelicSetId, RelicSetDef>;

export const ZONE_RARITY_WEIGHTS: Record<LootZoneTier, Record<LootRarity, number>> = {
  core: { green: 44, blue: 32, purple: 17, gold: 6.0, red: 1.0 },
  mid_ring: { green: 26, blue: 30, purple: 26, gold: 14.5, red: 3.5 },
  outer: { green: 12, blue: 22, purple: 30, gold: 27.0, red: 9.0 },
  enclave: { green: 2, blue: 10, purple: 24, gold: 40.0, red: 24.0 },
};

const DEFAULT_CRATE_FOR_ZONE: Record<LootZoneTier, CrateTier> = {
  core: 'common',
  mid_ring: 'royal',
  outer: 'secret',
  enclave: 'enclave_vault',
};

const CRATE_ROLL_PARAMS: Record<CrateTier, { slotRange: readonly [number, number]; rarityBonus: number }> = {
  common: { slotRange: [2, 3], rarityBonus: 0 },
  royal: { slotRange: [3, 4], rarityBonus: 0.45 },
  secret: { slotRange: [3, 5], rarityBonus: 1.0 },
  enclave_vault: { slotRange: [4, 5], rarityBonus: 1.6 },
};

export interface RollCrateLootOptions {
  zone: LootZoneTier;
  difficultyId: RaidDifficultyId;
  crateTier?: CrateTier;
  districtId?: ExpeditionDistrictId;
  landmarkId?: string;
  enclaveId?: string;
  slotCount?: number;
  highTierBonus?: number;
  rng?: () => number;
}

export function getEffectiveRarityWeights(
  zone: LootZoneTier,
  difficultyId: RaidDifficultyId,
  crateTier: CrateTier = 'common',
  highTierBonus = 0
): Record<LootRarity, number> {
  const base = ZONE_RARITY_WEIGHTS[zone];
  const diff = RAID_DIFFICULTY_BY_ID[difficultyId] ?? RAID_DIFFICULTY_BY_ID.hutong_knife;
  const cb = CRATE_ROLL_PARAMS[crateTier].rarityBonus;
  const rb = diff.redRateBonus;
  const setBoost = Math.max(0, highTierBonus);

  return {
    green: base.green * Math.max(0.18, 1 - rb * 3.5 - cb * 0.25),
    blue: base.blue * Math.max(0.35, 1 - rb * 1.5 - cb * 0.12),
    purple: base.purple * (1 + cb * 0.15),
    gold: base.gold * (1 + rb * 4.5 + cb * 0.45 + setBoost),
    red: base.red * (1 + rb * 12 + cb * 0.85 + setBoost * 1.5) + rb * 18,
  };
}

function pickWeightedRarity(weights: Record<LootRarity, number>, rng: () => number): LootRarity {
  let total = 0;
  for (const r of LOOT_RARITY_ORDER) total += weights[r];
  let roll = rng() * total;
  for (const r of LOOT_RARITY_ORDER) {
    roll -= weights[r];
    if (roll <= 0) return r;
  }
  return 'green';
}

function pickItemFromRarity(
  rarity: LootRarity,
  zone: LootZoneTier,
  difficultyId: RaidDifficultyId,
  districtId: ExpeditionDistrictId | undefined,
  landmarkId: string | undefined,
  enclaveId: string | undefined,
  excludeIds: ReadonlySet<string>,
  rng: () => number
): LootItemDef {
  const diff = RAID_DIFFICULTY_BY_ID[difficultyId] ?? RAID_DIFFICULTY_BY_ID.hutong_knife;
  const allowContraband = difficultyId !== 'hutong_knife';
  const fullPool = LOOT_BY_RARITY[rarity];
  const filtered = fullPool.filter(
    (item) => !excludeIds.has(item.id) && (allowContraband || item.itemKind !== 'contraband')
  );
  const pool = filtered.length > 0 ? filtered : fullPool;

  let totalWeight = 0;
  const weights = pool.map((item) => {
    let w = 1.0;
    if (landmarkId && item.landmarkIds.includes(landmarkId)) w *= 3.0;
    else if (enclaveId && item.enclaveIds?.includes(enclaveId)) w *= 4.0;
    else if (districtId && item.districtIds?.includes(districtId)) w *= 2.4;
    else if (item.originRegion === zone) w *= 1.5;

    if (item.itemKind === 'contraband') {
      w *= 0.85 + (diff.contrabandChanceBonus ?? 0) * 6.5;
    } else if (item.itemKind === 'salvage') {
      w *= 1.35;
    } else if (item.itemKind === 'keycard') {
      w *= districtId === 'hutong_alley' || districtId === 'olympic_corridor' ? 1.45 : 0.75;
    }
    totalWeight += w;
    return w;
  });

  let roll = rng() * totalWeight;
  for (let i = 0; i < pool.length; i++) {
    roll -= weights[i];
    if (roll <= 0) return pool[i];
  }
  return pool[pool.length - 1];
}

export function rollSingleLoot(
  options: Omit<RollCrateLootOptions, 'slotCount'>,
  excludeRedIds: ReadonlySet<string> = new Set()
): LootItemDef {
  const rng = options.rng ?? Math.random;
  const crateTier = options.crateTier ?? DEFAULT_CRATE_FOR_ZONE[options.zone];
  const weights = getEffectiveRarityWeights(
    options.zone,
    options.difficultyId,
    crateTier,
    options.highTierBonus ?? 0
  );
  const rarity = pickWeightedRarity(weights, rng);
  const exclude = rarity === 'red' ? excludeRedIds : new Set<string>();
  return pickItemFromRarity(
    rarity,
    options.zone,
    options.difficultyId,
    options.districtId,
    options.landmarkId,
    options.enclaveId,
    exclude,
    rng
  );
}

export function rollCrateLoot(options: RollCrateLootOptions): LootItemDef[] {
  const rng = options.rng ?? Math.random;
  const crateTier = options.crateTier ?? DEFAULT_CRATE_FOR_ZONE[options.zone];
  const [minSlots, maxSlots] = CRATE_ROLL_PARAMS[crateTier].slotRange;
  const count =
    options.slotCount ?? minSlots + Math.floor(rng() * (maxSlots - minSlots + 1));

  const results: LootItemDef[] = [];
  const rolledRedIds = new Set<string>();
  for (let i = 0; i < count; i++) {
    const item = rollSingleLoot({ ...options, crateTier, rng }, rolledRedIds);
    if (item.rarity === 'red') rolledRedIds.add(item.id);
    results.push(item);
  }
  return results;
}

/** Rolls the dedicated 哏儿都主城 vault crate with high probability (~90%) for hidden reds 大麻花 / 任记熏鸡. */
export function rollGendouCrateLoot(
  difficultyId: RaidDifficultyId,
  highTierBonus = 0,
  rng: () => number = Math.random
): LootItemDef[] {
  const results = rollCrateLoot({
    zone: 'enclave',
    difficultyId,
    crateTier: 'enclave_vault',
    highTierBonus: highTierBonus + 0.4,
    rng,
  });
  const firstIdx = rng() < 0.5 ? 0 : 1;
  const primary = LOOT_BY_ID[GENDOU_HIDDEN_RED_IDS[firstIdx]];
  const secondary = LOOT_BY_ID[GENDOU_HIDDEN_RED_IDS[1 - firstIdx]];
  if (primary && results.length > 0 && rng() < 0.9) {
    results[results.length - 1] = primary;
    if (secondary && results.length > 1 && rng() < 0.35) {
      results[results.length - 2] = secondary;
    }
  }
  return results;
}
