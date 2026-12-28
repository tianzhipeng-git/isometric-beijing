# 项目进度

> 系统架构、冻结契约与代码模块导航见 [architecture.md](architecture.md)。每次完成里程碑或切换阶段时更新本文件，仅保留当前基线与活跃任务。

## 当前状态

- **所处阶段**：**v1.0 初步结项（Phase 0～3 全部完成）** —— 全市粗图（`12.5 m/px`）、六环内全量精细图（`1.5625 m/px`，898 窗口）、27 处六环内核心地标独立无损精修补丁层与双尺度 LOD 静态浏览端均已完成上线。
- **当前状态 / 可选后续**：
  1. **主线交付已闭环**：`beijing-coarse-v2` 静态浏览端已上线全屏多尺度 LOD（`12.5 m/px ↔ 1.5625 m/px` 平滑交叉淡入），六环精细层已按非破坏性补丁层合入 27 处核心地标精修（`data/city-fine/patches/manifest.json`，不覆盖原始 LoRA 推理母版 `city-fine-mosaic.png`，随时可开关单点或 `--no-patches` 还原）。
  2. 可选延伸方向（非 v1.0 阻塞）：
     - **子游戏地图同步**：如需在 `games/sky-beijing` 同步带 27 处精修地标的六环精细层，重跑其 `pnpm assets:map` 即可自动识别 `detailRegions[]`；
     - **六环外远郊地标扩展**：如后续需要大兴机场、八达岭长城等 11 处远郊地标的精细层，可按需增补独立局部 `detailRegion`。

---

## 已交付基线快照

| 模块 | 状态 | 关键产物与指标 |
| --- | --- | --- |
| **星图云基线瓦片** | 已满库 | `data/imagery/geovis-2025/`：Tier 0 全市 `z14`（5,063 + 2,384 缓冲）与 Tier 1 六环内 `z17`（43,236 张，覆盖 898 窗口含缓冲，`incomplete_count: 0`）均已满库 |
| **粗图黄金样本** | 已冻结 | `data/golden/coarse/manifest.json`：24/24 `approved`（train 20 / val 4） |
| **Phase 1 全市粗图（12.5 m/px）** | 已上线 | 锁定 Step 1000 LoRA（`data/train/coarse-full/run1/`）；488 步无缝拼出 `17,408²` 母图（`data/city-coarse/infer-step1000/city-coarse-mosaic.png`，1,050 条接缝 L1 均值 9.37，零返修）；已发布三层 WebP DZI 至 `public/scenes/beijing-coarse-v2/`（`art` / `guided` / `reference`，各 6,197 张瓦片）与 `public/data/scenes.json` |
| **细图 LoRA 基线（`fine-v1`）** | 已评估 | 41 组基图在 Colab A100 训练 2,000 步（日志与采样图在 `data/train/fine-v1/run1/`，权重在 Drive `output-fine-v1/`）；`fv01..fv04` 在 Step 1000 最优（MAE 31.42），因样本偏少决定先扩充黄金样本再训生产版 |
| **细图黄金样本扩充** | 已冻结（98 train + 8 val） | `data/golden/fine/manifest.json`：`approved: 106`（98 train + 8 val）、`rejected: 3`（弃用 `f069`/`f086`/`f099`）；精简原始包 `data/train/fine-v2/golden-fine-v2-raw.tar`（448 MB）已上传 Drive，Colab 单元格脚本见 `data/train/fine-v2/colab/` |
| **细图 LoRA 生产版（`fine-v2`）** | 已锁定 `Step 2500` | 3,000 步训练完成（`data/train/fine-v2/run1/`，权重在 Drive `output-fine-v2/`）；在 `fv04` 3×3（25 步、`3072²`）真实接缝小试中 `Step 2500` 胜出（60 条内部接缝净增量均值 `+3.50`、中心块 `MAE 31.13 / SharpRat 0.646`，2.5D 立体感与河道几何保真显著优于 `Step 2000`，产物见 `data/pilot/fine-v2-seam-test/`） |
| **Phase 2 六环内精细图（`1.5625 m/px`）** | 已上线（双尺度 LOD） | `fine-v2 @2500` 全量跑完六环内 898 窗口 / 3,592 象限（五环内 319 窗口 1,201 步 + 第一批西/北/南 323 窗口 1,254 步 + 第二批东侧 256 窗口 1,006 步，A100 `~9.4 s/步`），拼出 `34,816 × 32,768` 无损母图（7,052 条内部接缝 L1 均值 `12.141` / P95 `20.748` / Max `48.786`，零黑边、零返修）；已通过 `publish_fine_detail.py` 导出全周羽化透明 WebP DZI 至 `public/scenes/beijing-coarse-v2/details/fine-6th-ring/`（`art` / `reference` 各 23,229 瓦片），接入 `published.json` + `scene.json` 平滑交叉淡入（`1.0×→2.0×` smoothstep） |
| **Phase 3 核心地标无损补丁层** | 已上线（27/27） | 覆盖六环内全部 27 处核心地标（故宫、天安门+大剧院、钟鼓楼、天坛、北海白塔、雍和宫、三里屯、工体、奥林匹克塔、鸟巢+水立方、CBD 央视+中国尊、朝阳公园、望京 SOHO、798、颐和园、圆明园、中关村、中央电视塔、北京西站、北京南站、香山、首钢大跳台、卢沟桥+宛平城、首都机场 T3、通州大运河、环球影城、南海子公园）；独立存于 `data/city-fine/patches/`（边界校色后 L1 中位数 `9.17`，不覆写原始母版），由 `scripts/dataset/landmark_patches.py` 在 DZI 导出时按 `enabled` 开关实时羽化合入 |

---

## 剩余路线图

### Phase 2：核心精细扩面

- [x] 补齐并验收扩充细图黄金样本（冻结 98 train + 8 val，弃用 3 张风格漂移样本）
- [x] 完成生产版 `beijing-fine-lora`（`fine-v2`）训练、步数选优与 `val` 接缝验收（锁定 `Step 2500`）
- [x] 生产五环内 `1.5625 m/px`（Tier 1 核心区，`z17`）无缝母图（`19,456²`，2,476 条接缝均值 L1 `14.105`）
- [x] 外扩 Tier 1 精细层至六环内（`1.5625 m/px`，898 窗口 / 3,592 象限 / `0` 条未条件化接缝）：全量推理、无缝拼图（`34,816 × 32,768`，7,052 条接缝均值 L1 `12.141`）与双层 WebP DZI 上线已完成

### Phase 3：地标精修与多尺度 LOD 发布

- [x] 前端（`src/lib/detail-regions.ts`、`src/lib/map-layers.ts`）接入多尺度 LOD 平滑交叉淡入切换
- [x] 导出六环内双层（像素美术 + 星图卫星）羽化透明 DZI 金字塔并在静态浏览端上线验收
- [x] 27 处六环内核心地标像素风精修，以独立无损补丁层（`data/city-fine/patches/`）在发布时合入精细 DZI

---

## 常用运维与验收命令

```sh
# 1. 地标补丁质检与带补丁重导精细层 DZI（--no-patches 可导出纯原生 LoRA 版）
.venv-data/bin/python -m scripts.dataset.landmark_patches audit
.venv-data/bin/python -m scripts.dataset.publish_fine_detail --detail-id fine-6th-ring

# 2. 全量本地验证门禁
pnpm test && pnpm build
.venv/bin/pytest -q tests/production/ tests/train/
.venv-data/bin/python -m unittest discover -s tests/imagery -t . -v
pnpm run check:assets
```
