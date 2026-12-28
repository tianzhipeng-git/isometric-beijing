# 架构与开发指南

本项目是北京多尺度像素地图（v2）：以星图云 2025 卫星瓦片为底图，经重投影与统一预处理后，通过微调 `Qwen-Image-2.1-Turbo` LoRA 规模化生成等距像素地图，并导出为 WebP DZI 金字塔供 OpenSeadragon 纯静态浏览端展示。

> 当前阶段进度、已交付基线与待办见 [progress.md](progress.md)。历史调研归档见 [archive/research/](../archive/research/)，v1 归档见 [archive/v1-reference/](../archive/v1-reference/)。

---

## 1. 端到端数据流

```text
星图云 2025 瓦片 (EPSG:3857 WebP)
  └─ scripts/imagery/fetch.py          → data/imagery/geovis-2025/tiles/{z}/{x}/{y}.webp + index.sqlite3
       └─ scripts/imagery/reproject.py → 去水印(watermark.py) + 重投影对齐 EPSG:32650 (1024×1024)
            ├─ 黄金样本：scripts/dataset/golden.py (+ osm_guide.py / audit.py) → data/golden/{coarse,fine}/
            └─ 推理窗口：scripts/dataset/city_windows.py                      → data/city-coarse/windows/
                 └─ LoRA 训练：scripts/train/{prepare_dataset,make_config,colab_train}.py (Colab GPU)
                      └─ 无缝推理：scripts/train/{colab_infer,city_infer}.py (512² 象限有序续画)
                           └─ 裁切与发布：scripts/dataset/publish_coarse_scene.py + production/
                                └─ public/scenes/<scene-id>/*.dzi + public/data/scenes.json
                                     └─ 静态浏览端：src/ (React 19 + OpenSeadragon)
```

---

## 2. 冻结技术契约

所有训练、推理与前端渲染必须严格遵守以下冻结参数，确保训练与推理零分布偏移、多尺度零像素跳位：

### 2.1 坐标系与多尺度网格

- **统一投影**：`EPSG:32650`（UTM 50N，北向上），原点与边界锁定于 `data/city/city-scale.json`、`data/city/beijing.geojson`、`data/city/districts.geojson`。
- **2 的幂次整数倍像素对齐**：`1024 px @ 1.5625m` = `128 px @ 12.5m` = `64 px @ 25m`。
- **采集与输出层级**（`~1.7×` 过采样甜点）：

| 层级 | 覆盖区域 | 输出精度 | 星图瓦片 | 重采样 / 引导 | 说明 |
| --- | --- | ---: | --- | --- | --- |
| **Tier 0** | 全市（`16,505 km²`） | `12.5 m/px` | `z14`（5,063 + 2,384 缓冲） | `average` + OSM 道路/水系引导 | 粗图基底（`17,408×17,408`，141 窗口） |
| **Tier 1** | 六环内（`~2,141 km²`，含城六区 + 首都机场 + 回天 + 通州副中心 + 亦庄） | `1.5625 m/px` | `z17`（`~39,400` + 缓冲） | `lanczos` 纯卫星 | 精细主层（898 窗口；五环内 319 窗口已上线，外围无缝续画） |
| **Tier 2** | 核心地标（按需） | `0.78125 m/px` | `z18`（按需） | 照片引导 API 精修 | 局部拼入 Tier 1 |

### 2.2 影像预处理与风格锚点

- **星图接口**：`https://api.open.geovisearth.com/pj/base/v1/2025/{z}/{x}/{y}?format=webp&tmsIds=w&token=...`（密钥 `.env` 的 `GEOVISEARTH_API_KEY`，免费额度 `6,000 次/天`）。客户端强制校验 `Content-Type: image/webp`。
- **去水印**：重投影前对 `(x % 4 == 0, y % 4 == 0)` 瓦片执行数学逆混合去水印（`scripts/imagery/watermark.py`）。
- **满画幅采集 + 后裁切**：边界窗口外扩缓冲瓦片，训练与推理输入严禁出现黑边；全城拼图完成后再按 `beijing.geojson`（并联合 `data/city/clip-inclusions.json` 中的跨界地标如大兴国际机场）统一裁切。
- **风格锚点与提示词**：
  - 粗图：`data/golden/coarse/c04-west-hills-summer-palace/output.png` + `scripts/dataset/prompts/coarse.txt`。
  - 细图：`data/golden/fine/style-anchors/f01-forbidden-city-output.png` + `scripts/dataset/prompts/fine.txt`。
- **数据集与 Infill 规范**：
  - 严禁翻转/旋转增强（保持北向与固定西北光照）。
  - 每组 `approved` 黄金样本按 6 种确定性掩码（`top_half`、`bottom_half`、`left_half`、`right_half`、`br_quadrant`、`l_corner`）+ 全图扩充为 7 条训练对；`val` 样本与训练集保持地理隔离。
  - `build_infill_dataset` 优先读取 `input_guided.png`（粗图）或 `input.png`（细图）。

### 2.3 多尺度前端展示策略

- 各尺度保持各自最优笔触，**不**以细图 8× 降采样硬覆写粗图。
- 前端基于 `src/lib/detail-regions.ts` 与 `src/lib/map-layers.ts` 按精确坐标对齐执行多尺度 LOD 平滑交叉淡入切换。

---

## 3. 代码模块导航

| 功能域 | 核心目录 / 文件 | 职责 | 对应测试 |
| --- | --- | --- | --- |
| **星图影像采集与重投影** | `scripts/imagery/fetch.py`<br>`scripts/imagery/geovis_client.py`<br>`scripts/imagery/tile_cache.py`<br>`scripts/imagery/plan_tiles.py`<br>`scripts/imagery/reproject.py`<br>`scripts/imagery/watermark.py`<br>`scripts/imagery/osm_guide.py` | 断点续传采集、日配额熔断、不可变 WebP 缓存与 SQLite 索引、多层级瓦片规划、`EPSG:3857 → EPSG:32650` 重投影、去水印、OSM 道路水系引导栅格化 | `tests/imagery/test_imagery.py`<br>`tests/imagery/test_preprocess.py` |
| **黄金样本、地标补丁与场景发布** | `scripts/dataset/golden.py`<br>`scripts/dataset/audit.py`<br>`scripts/dataset/city_windows.py`<br>`scripts/dataset/landmark_patches.py`<br>`scripts/dataset/publish_coarse_scene.py`<br>`scripts/dataset/publish_fine_detail.py`<br>`scripts/dataset/prompts/{coarse,fine}.txt` | 黄金样本初始化/质检/Infill 构造、全市推理窗口导出、核心地标独立无损补丁层（`data/city-fine/patches/` 裁切/校色羽化合入/质检）、市界裁切与三层粗图 DZI 发布、六环内细图羽化透明 LOD DZI 导出与挂载 | `tests/imagery/test_golden.py`<br>`tests/imagery/test_city_windows.py`<br>`tests/imagery/test_publish_fine_detail.py` |
| **LoRA 训练与无缝推理** | `scripts/train/prepare_dataset.py`<br>`scripts/train/make_config.py`<br>`scripts/train/colab_train.py`<br>`scripts/train/colab_infer.py`<br>`scripts/train/city_infer.py`<br>`scripts/train/colab_mcp.py`<br>`scripts/train/colab_remote.py` | `ostris/ai-toolkit` 数据集打包、YAML 配置生成、Colab 训练入口、地理隔离验证推理、全城 `512²` 象限断点续跑无缝推理与拼图、Colab Remote MCP 自动开/关机 + SSH 流式上传与增量同步 | `tests/train/test_prepare_dataset.py`<br>`tests/train/test_train_scripts.py`<br>`tests/train/test_city_infer.py`<br>`tests/train/test_colab_remote.py` |
| **离线发布基础设施** | `production/{cli,releases,registry,images,image_assets,scope,db}.py`<br>`data/upstream/{export_dzi,infill_template,image_preprocessing}.py` | 离线 DZI 金字塔导出（`libvips` 优先）、原子发布指针、场景注册、蒙版合成与无损增量图像存储 | `tests/production/` |
| **静态地图浏览端** | `src/App.tsx`<br>`src/components/MapViewer.tsx`<br>`src/lib/{scenes,map-layers,detail-regions,view,useSceneData,types}.ts`<br>`src/styles.css` | React 19 + TypeScript + OpenSeadragon 全屏极简多尺度地图浏览与 `12.5 m/px ↔ 1.5625 m/px` 平滑交叉淡入 | `src/lib/*.test.ts`（Vitest） |
| **资产与 Git 门禁** | `scripts/assets/{audit_git_separation,policy,local_assets,compact_storage,rebind_storage}.py` | 拦截二进制大文件、LFS 指针与密钥进入 Git，管理本地不可变资产校验 | `tests/production/test_asset_policy.py`<br>`tests/production/test_local_assets.py` |
| **辅助脚本** | `scripts/art/{generate_art,preview_pyramid,export_boundary_crops}.py`<br>`scripts/data/{city_boundaries,export_city_preview}.py` | 单候选生图 API 调用、无 `libvips` 预览金字塔、接缝裁切、行政区划边界处理 | `tests/production/test_generate_art.py`<br>`tests/production/test_boundary_crops.py` |

---

## 4. 模型训练与 Colab 运维规范

- **锁定底座与配置**：`Qwen-Image-2.1-Turbo`（7B），基于 `ostris/ai-toolkit`（`qwen_image_2` + `assistant_lora_path`），`rank=32`，`1024×1024`，`bf16`。
- **Colab 运行注意点**：
  - Python 3.13 运行时安装 `ostris/ai-toolkit` 需过滤 `requirements_base.txt` / `requirements.txt` 中的 `numpy/scipy/torch*/xformers` 固定版本。
  - CLI 无头训练须保持前台 Jupyter kernel 处于 `BUSY` 状态（避免 `nohup` 触发空闲回收）。
  - `1024×1024` 成对图生图拼接后序列长度达 8,276 tokens，即使在 A100 80G 上也必须保持 `gradient_checkpointing: true`（仅关闭 `low_vram: false`），否则前向激活会撑爆 80G 显存。
  - 实测速率：A100 ~4.7 s/step（~16 GB 显存）、L4 ~20 s/step（~15.5 GB 显存，`colab_infer.py` 在 `low_vram` 模式下于 `vae.decode` 前卸载 TE/DiT）。
- **Google Drive 备份目录**：训练数据包与权重按阶段备份至个人 Google Drive `MyDrive/beijing-lora/`（如 `output/`、`output-fine-v1/`、`output-fine-v2/`）。

---

## 5. 环境与验证门禁

本项目有两套 Python 虚拟环境与一套前端工具链：

- **前端（Node / pnpm）**：`pnpm dev`、`pnpm test`、`pnpm build`
- **主 Python 环境（`.venv`，`uv` 管理）**：运行 `production/`、`scripts/train/`、`scripts/assets/` 与对应测试
- **GIS 影像环境（`.venv-data`，含 `rasterio/pyproj/shapely`）**：运行 `scripts/imagery/`、`scripts/dataset/` 与 `tests/imagery/`

提交前全量检查：

```sh
pnpm test && pnpm build
.venv/bin/pytest -q tests/production/ tests/train/
.venv-data/bin/python -m unittest discover -s tests/imagery -t . -v
pnpm run check:assets
```
