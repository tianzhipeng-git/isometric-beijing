import type { CSSProperties } from 'react';
import {
  Anchor,
  Camera,
  ClipboardList,
  Clock,
  CloudLightning,
  Compass,
  Film,
  Flag,
  Flame,
  Gamepad2,
  HelpCircle,
  Lock,
  MapPin,
  Package,
  Paintbrush,
  Plane,
  Play,
  Radio,
  Scale,
  ShieldCheck,
  Sparkles,
  Sun,
  Thermometer,
  TrendingUp,
  Type,
  Wrench,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import { soundEngine } from '../audio/soundEngine';
import type { GameMode } from '../types';
import { ArcadeDialog } from './ArcadeDialog';
import { useMobileViewport } from './useMobileViewport';
import '../styles/expedition-guide.css';

export interface ModeGuideModalProps {
  open: boolean;
  mode: GameMode;
  onClose: () => void;
}

interface GuideItem {
  readonly id: string;
  readonly title: string;
  readonly accent: string;
  readonly Icon: LucideIcon;
  readonly desc: string;
}

interface ModeGuideSpec {
  readonly titleZh: string;
  readonly items: readonly GuideItem[];
}

const MODE_GUIDES: Record<GameMode, ModeGuideSpec> = {
  express: {
    titleZh: '极速冲关玩法说明',
    items: [
      {
        id: 'acts',
        title: '三幕十站',
        accent: '#F5B82E',
        Icon: Flag,
        desc: '依次突破古堡晨钟（3 站）、环城逐风（3 站）与雷雪决战（4 站），10 站凯旋后可挑战无尽超频。',
      },
      {
        id: 'delivery',
        title: '急递与续航',
        accent: '#38B8FF',
        Icon: Clock,
        desc: '飞抵高亮地标完成送达并续命加时；低空精准穿标、俯冲冲线或喷射穿标可获额外加成。',
      },
      {
        id: 'draft',
        title: '秘宝构筑',
        accent: '#B86BFF',
        Icon: Sparkles,
        desc: '每完成 3 站或通关一幕触发遗物三选一，自由叠加强化流派并提升战机阶位。',
      },
      {
        id: 'fever',
        title: '连击与狂热',
        accent: '#FF8A54',
        Icon: Flame,
        desc: '连续送达、穿过风廊或完成特技可叠加连击；达到 6 连击激活狂热，分数与航速同步飙升。',
      },
      {
        id: 'skills',
        title: '俯冲与主动技',
        accent: '#1EE0C2',
        Icon: Zap,
        desc: '按 W / S 连续升降，高空按 F 俯冲加速，按 E 或右键释放机型专属主动技能。',
      },
      {
        id: 'weather',
        title: '气象与险情',
        accent: '#FF5A79',
        Icon: CloudLightning,
        desc: '随幕次切换落日、瑞雪与雷暴，注意及时避开红圈雷击预警、强侧风与低空风筝。',
      },
    ],
  },
  expedition: {
    titleZh: '摸金玩法说明',
    items: [
      {
        id: 'relay',
        title: '中继骇入',
        accent: '#B86BFF',
        Icon: Radio,
        desc: '中低空停在紫色雷达圈内 2.5 秒完成骇入，透视 2800m 密匣与敌机 30 秒并降热 25%。',
      },
      {
        id: 'consumables',
        title: '战术消耗品',
        accent: '#38B8FF',
        Icon: Zap,
        desc: '整备页携带的单局应急道具，局内按 1 / 2 键触发修补、热诱、干扰、探测或紧急强撤。',
      },
      {
        id: 'safebox',
        title: '货舱与安全箱',
        accent: '#4CD98A',
        Icon: ShieldCheck,
        desc: '按 Tab 暂停整理货舱，双击物品可快速移入或移出安全箱；安全箱内物品坠机仍保留。',
      },
      {
        id: 'crates',
        title: '搜箱与大红信号',
        accent: '#F5B82E',
        Icon: Package,
        desc: '低空悬停圈内逐格搜刮；金红菱形标为高价值大红，未入安全箱将触发全城追击。',
      },
      {
        id: 'vaults',
        title: '加密金库与浮标',
        accent: '#FF8A54',
        Icon: Lock,
        desc: '加密金库低空强破 5.5 秒（高热）或持密钥速开掉密匣；补给浮标中低空掠过回 1 耐久。',
      },
      {
        id: 'extract',
        title: '四类撤离坪',
        accent: '#1EE0C2',
        Icon: Compass,
        desc: '安全廊低空稳悬 5 秒；信号坪先坚守 8 秒；暗巷需拉闸或密钥；滑翔点限载重 ≤18kg。',
      },
    ],
  },
  courier: {
    titleZh: '云端专送玩法说明',
    items: [
      {
        id: 'dispatch',
        title: '接单与调度',
        accent: '#18E0C0',
        Icon: ClipboardList,
        desc: '按 Tab 打开慢动作调度抽屉，挑选顺路订单并整理货舱布局；也可在界面一键速接推荐单。',
      },
      {
        id: 'hover',
        title: '低空取送',
        accent: '#F5B82E',
        Icon: Package,
        desc: '飞抵取货或收货地标后降到低空悬停圈内完成装卸，超低空贴地可大幅缩短装货耗时。',
      },
      {
        id: 'condition',
        title: '温控与防震',
        accent: '#FF8A54',
        Icon: Thermometer,
        desc: '冷热餐、易碎品与精密件受高度、剧烈机动和气象影响，放入保温或减震格可稳住完好度。',
      },
      {
        id: 'weight',
        title: '载重与补给',
        accent: '#38B8FF',
        Icon: Scale,
        desc: '货舱越满机身越沉，转向与爬升变慢且喷射更耗能；合理拼单，必要时飞经补给站整修。',
      },
      {
        id: 'surge',
        title: '溢价与晋升',
        accent: '#B86BFF',
        Icon: TrendingUp,
        desc: '班次后段进入高峰溢价，准时完好送达累积好评与连单收益，达标即可晋升职级并解锁新班次。',
      },
      {
        id: 'rigs',
        title: '装备与协同技',
        accent: '#4CD98A',
        Icon: Wrench,
        desc: '整备页用专送收益研发并装配最多 3 件装备；局内按 E 触发机型专属专送协同技护航。',
      },
    ],
  },
  'free-flight': {
    titleZh: '自由巡游玩法说明',
    items: [
      {
        id: 'sandbox',
        title: '无伤零冷却',
        accent: '#4CD98A',
        Icon: ShieldCheck,
        desc: '无倒计时与坠机惩罚，喷射无限且主动技能零冷却，全高度层自由畅飞云端空域。',
      },
      {
        id: 'paint',
        title: '天际画笔',
        accent: '#F5B82E',
        Icon: Paintbrush,
        desc: '按 P 开关航迹画笔，在左下控制台切换传统国色与笔触粗细，随时撤销或清空重画。',
      },
      {
        id: 'hotswap',
        title: '空中换机与试飞',
        accent: '#38D6FF',
        Icon: Plane,
        desc: '按 1–8 键或点左下机队栏即时切换全部战机（含未解锁试飞机型）并切换已拥有涂装。',
      },
      {
        id: 'brake',
        title: '空中刹停',
        accent: '#FF8A54',
        Icon: Anchor,
        desc: '按 B 键一键刹停悬空，方便观景、构图或对准下一笔航迹起点，再按恢复飞行。',
      },
      {
        id: 'teleport',
        title: '地标瞬移',
        accent: '#18E0C0',
        Icon: Compass,
        desc: '点击右上角奖杯打开云端成就，选择任意已收录地标即可一键瞬移前往打卡。',
      },
      {
        id: 'atmosphere',
        title: '天色与画风',
        accent: '#B86BFF',
        Icon: Sun,
        desc: '在左下角随时切换晨曦、正午、落日、夜景、雷暴与瑞雪，右上调色盘可切换地图画风。',
      },
    ],
  },
  skywriting: {
    titleZh: '天际彩绘玩法说明',
    items: [
      {
        id: 'source',
        title: '文字与图形导入',
        accent: '#F5C445',
        Icon: Type,
        desc: '输入中英文或选用预设词句，也可拖拽导入 SVG 矢量与图片线稿，自动规划空中笔画。',
      },
      {
        id: 'layout',
        title: '选址与画幅',
        accent: '#38D6FF',
        Icon: MapPin,
        desc: '在预览图点选地标或任意空域定锚，调节画幅跨度；拐角过急时可一键放大画幅或换灵活机型。',
      },
      {
        id: 'autopilot',
        title: '自动执飞控制',
        accent: '#18E0C0',
        Icon: Play,
        desc: '起飞后战机按真实气动轨迹自动拉烟，底部控制条支持 1×–8× 倍速、暂停与抬笔空飞加速。',
      },
      {
        id: 'camera',
        title: '三档运镜视角',
        accent: '#B86BFF',
        Icon: Camera,
        desc: '执飞中随时切换智能运镜、全景定机位与跟随战机视角，收笔后自动定格全景 2 秒展示成图。',
      },
      {
        id: 'takeover',
        title: '手飞接管补画',
        accent: '#FF8A54',
        Icon: Gamepad2,
        desc: '随时点击接管转入手飞模式，按 P 开关画笔补绘细节或签名，满意后点击成片结算。',
      },
      {
        id: 'export',
        title: '明信片与航拍导出',
        accent: '#4CD98A',
        Icon: Film,
        desc: '后台自动录制纯净航拍视频，结算页可导出横竖版航迹明信片并下载执飞航拍成片。',
      },
    ],
  },
};

function adaptGuideDescForTouch(desc: string): string {
  return desc
    .replace('按 W / S 连续升降，高空按 F 俯冲加速，按 E 或右键释放机型专属主动技能。', '通过右侧升降键调整高度，高空可点击俯冲加速，点击技能键释放机型主动技。')
    .replace('局内按 1 / 2 键触发', '局内点击道具按钮触发')
    .replace('按 Tab 暂停整理货舱，双击物品可快速移入或移出安全箱；', '点击货舱按钮暂停整理，选中物品后可一键移入或移出安全箱；')
    .replace('按 Tab 打开慢动作调度抽屉', '点击货箱按钮打开调度抽屉')
    .replace('按 P 开关画笔', '点击画笔按钮开关绘制');
}

export function ModeGuideModal({ open, mode, onClose }: ModeGuideModalProps) {
  const guide = MODE_GUIDES[mode];
  const { isTouchDevice, isMobileLandscape } = useMobileViewport();
  const isMobileUi = isTouchDevice || isMobileLandscape;

  return (
    <ArcadeDialog
      open={open}
      onClose={onClose}
      titleZh={guide.titleZh}
      icon={<HelpCircle size={18} color="var(--gold-bright)" />}
      maxWidth={680}
      footer={
        <div className="exp-guide-footer">
          <button
            type="button"
            className="arcade-btn arcade-btn--primary"
            onClick={() => {
              soundEngine.playSfx('ui_click');
              onClose();
            }}
          >
            知道了
          </button>
        </div>
      }
    >
      <div className="exp-guide-grid">
        {guide.items.map(({ id, title, accent, Icon, desc }) => (
          <article
            key={id}
            className="exp-guide-card"
            style={{ '--guide-accent': accent } as CSSProperties}
          >
            <div className="exp-guide-card__icon" aria-hidden="true">
              <Icon size={17} color={accent} />
            </div>
            <div className="exp-guide-card__body">
              <h4 className="exp-guide-card__title">{title}</h4>
              <p className="exp-guide-card__desc">
                {isMobileUi ? adaptGuideDescForTouch(desc) : desc}
              </p>
            </div>
          </article>
        ))}
      </div>
    </ArcadeDialog>
  );
}
