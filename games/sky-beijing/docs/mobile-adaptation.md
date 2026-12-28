# 移动端适配速查（Coding Agent 索引）

仅覆盖 `games/sky-beijing` 移动端横屏适配的**当前架构、文件落点、不变量与打包命令**。

---

## 一、核心架构与文件落点

| 模块 | 文件路径 | 职责 |
|---|---|---|
| **视口与横屏状态** | `index.html`、`src/ui/useMobileViewport.ts` | `viewport-fit=cover`、`visualViewport` 同步 `--app-w`/`--app-h`、在 `<html>` 维护 `data-mobile-landscape` / `data-touch-device`、拦截 iOS `gesturestart` 双指缩放。 |
| **竖屏遮罩与自动暂停** | `src/ui/PortraitRotateOverlay.tsx`、`src/App.tsx` | 原生 `<dialog>.showModal()` Top Layer 遮罩（仅触屏竖屏弹出，压住 `ArcadeDialog`）；`pausedForPortraitRef` 驱动竖屏自动 `pause()`、横屏自动 `resume()`。 |
| **安全区与横屏样式** | `src/styles/theme.css`、`src/styles/mobile-landscape.css`、`src/platform/bilibiliToy.ts` | `--safe-top/right/bottom/left` 取 `max(env(safe-area-inset-*), var(--platform-safe-*, 0px))`（B站 Toy 宿主经 `window.toy.getContainerState/onContainerChange` 注入）；手机横屏统一走 `[data-mobile-landscape="true"]`，顶栏单行、雷达迁至右上暂停钮下方、所有弹窗保持多列不折叠。 |
| **触控配置与震动** | `src/game/mobileControlsConfig.ts` | 持久化 `localStorage['sky-beijing:mobile-controls-v1']`（`scheme: 'heading' \| 'rudder' \| 'drag'`、`floatingJoystick`、`expeditionAutoFire`、`hapticsEnabled`），变更派发 `sky-beijing:mobile-controls-changed`；安全封装 `haptic()`（iOS 静默降级）。 |
| **输入隔离与防卡键** | `src/game/inputManager.ts` | Canvas 按 `pointerId` + `pointerType` 隔离（触屏默认忽略空白画布，仅 `drag` 模式启用）；`setVirtualHeading()` 支持 360° 航向摇杆并兼容 `drift_slingshot` 蓄力弹射；`resetAllInputs()` 在 `blur`/`pause`/`visibilitychange`/`pagehide`/切状态时清空全部输入与开火态。 |
| **摇杆与动作扇区** | `src/ui/VirtualJoystick.tsx`、`src/ui/HudTouchControls.tsx`、`src/styles/touch-controls.css` | Pointer Events + `setPointerCapture` 独立追踪每个控件的 `activePointerId`；左手浮动/固定摇杆（死区 0.12、避让边缘侧滑返回）；右手分层动作扇区（喷射/技能/滑切升降/条件俯冲/模式动态槽）。 |
| **画质档位与滞回保底** | `src/engine/mobileProfile.ts`、`src/game/gameController.ts` | 四档设备画像（`desktop` / `mobile-high` / `mobile-mid` / `mobile-low`），持久化 `localStorage['sky-beijing:quality-tier-v1']`（`auto\|high\|mid\|low`），变更派发 `sky-beijing:quality-tier-changed`；`FrameRateGovernor` 连续 3s < 42fps 单向降档保底 30fps。 |
| **内存防 OOM 与热路径** | `src/engine/mapRenderer.ts`、`src/engine/pixelTileBakery.ts`、`src/engine/storybookTileBakery.ts`、`src/art/stormRenderer.ts`、`src/art/expeditionCombatRenderer.ts`、`src/art/vfx.ts`、`src/engine/mapAtmosphere.ts`、`src/art/weatherVfx.ts` | 接入档位瓦片预算（`maxEntries` 80–180）与烘焙上限；淘汰离屏 Canvas 必置 `width=0; height=0`；精细区跳过底层 `coarse` 拉取；关闭热路径 `shadowBlur` 与夜晚 `multiply`；`VfxSystem` 视口剔除。 |
| **首屏懒加载与音频** | `src/art/imageSprites.ts`、`src/audio/soundEngine.ts` | 首屏仅 `preloadCraftSprite()`，开局 `preloadModeSprites()`，机库打开 `preloadAllSkinSprites()`，阴影首次绘制按需烘焙；音频统一判断 `state !== 'running'` 兼容 iOS `'interrupted'`，支持 `touchend`/`WeixinJSBridgeReady` 解锁与分批 SFX 解码。 |
| **构建与移动打包** | `vite.config.ts`、`src/main.tsx`、`scripts/build-map-tiles.mjs`、`scripts/build-audio.mjs`、`scripts/pack-release-zip.mjs` | `manualChunks` 拆包；非首屏 CSS 延后加载；支持 `--profile mobile` 资源构建与 ≤L14 瓦片过滤打包。 |
| **UI 布局与交互门禁** | `scripts/ui-layout-audit.mjs`、`scripts/ui-audit-checks.mjs` | 无头 Chrome CDP 自动巡检 3 档手机横屏（`667×375`/`844×390`/`932×430`）+ 桌面（`1440×900`）× 16 状态，守住 5 类布局/交互不变量。 |

---

## 二、修改代码时必须守住的不变量（防回归坑点）

1. **不要在 `html/body/#root` 写全局 `touch-action: none`**：会锁死弹窗 `.arcade-dialog__body` 的竖向滚动；仅对 `.sky-game-canvas`、触控区、`.alt-vtrack` 施加 `touch-action: none`。
2. **不要在手机横屏用 `max-width` 把 2/3 列卡片折叠成 1 列**：手机横屏高度仅 `375–430px`，折叠成 1 列会纵向撑爆屏幕；横屏紧凑样式统一写在 `src/styles/mobile-landscape.css` 的 `[data-mobile-landscape="true"]` 下。
3. **禁止新增首屏全量精灵预加载**：不要调用 `preloadGameSprites()`；新界面或实体按需使用 `preloadCraftSprite` / `preloadModeSprites` / `preloadAllSkinSprites`。
4. **任何新建离屏 Canvas 缓存淘汰时必须清零尺寸**：`canvas.width = 0; canvas.height = 0`，防止 iOS WKWebView 内存泄漏触发 Jetsam 白屏。
5. **触控控件必须绑定独立 `pointerId` + `setPointerCapture`**：禁止用全局 `pointerup` 或无 ID 校验的 `onPointerUp` 重置状态，防止多指操作互相打断。
6. **竖屏遮罩必须留在 Top Layer**：`PortraitRotateOverlay` 使用 `<dialog>.showModal()`，切勿降级为普通 `z-index` div，否则会被 `ArcadeDialog` 盖住。
7. **新增模式快捷操作必须同步透传到 `HudTouchControls`**：所有局内核心操作都不能仅靠键盘/悬停/右键/双击触发。

---

## 三、常用命令与测试门禁

```bash
# 类型检查 + 全量单测（含 mobileProfile.test.ts、inputManagerMobile.test.ts）+ 生产构建
pnpm --dir games/sky-beijing typecheck
pnpm --dir games/sky-beijing test
pnpm --dir games/sky-beijing build

# 自动化 UI 布局与触控交互门禁（覆盖横屏 667x375 / 844x390 / 932x430 + 桌面 1440x900）
# 检出 5 类回归：C1_BANNER_BUDGET（横幅时长/面积）、C2_LAYOUT_JITTER & C2_HUD_OVERLAP & C2_ALT_RAIL_SPEC（数字防抖/雷达贴靠/双解锁刻度/控件重叠）、
# C3_HUD_DENSITY（顶栏纵深与 HUD 占比）、C4_OVERFLOW_CLIP（文案与卡片溢出/视口裁切）、C5_HIT_OCCLUSION（elementFromPoint 与真触控点击遮挡）
pnpm --dir games/sky-beijing ui:audit

# 移动端/B站 Toy 一键打包（过滤 <=L14 瓦片、重写 manifest、不含桌面启动脚本，产出 ~33MB）
pnpm --dir games/sky-beijing pack:mobile

# 可选：按移动端低码率/Q65 重新生成瓦片与音频（进一步压至 ~29MB）
pnpm --dir games/sky-beijing assets:map:mobile
pnpm --dir games/sky-beijing assets:audio:mobile
```
