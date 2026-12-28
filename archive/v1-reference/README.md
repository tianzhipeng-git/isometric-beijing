# v1 生产参考归档

本目录保留 v1（GIS 底图 + 逐块生图 API）阶段具有代表性的配置、提示词、批次记录、校验报告与缩略视觉样本，供大重构后回溯历史参数与产出效果。原始大体积资产待用户确认后再清理，本目录所有文件均为非破坏性拷贝。

> 按仓库 Git 边界策略（`.gitignore` 与 `scripts/assets/policy.py`），本目录下的 JSON / Markdown / TXT / CSV 元数据可入库（均 `<= 1 MiB`），PNG / JPG 图像文件由 `.gitignore` 全局忽略、仅保留在本地。

## v1 产出与运行概况

- **空间基准**：`EPSG:32650`（UTM 50N，北向上，旋转 `0°`），网格原点 `(446485.61, 4420987.66)`。
- **核心基准场景（`beijing-core-v1`）**：故宫—景山—北海，`2048×2048`，`1.5625 m/px`（`3.2×3.2 km`），共 9 个候选，最终正式发布 `version-267cabd7dd2d` / `release-2cfd752779ac`（`candidate-009`）。
- **全市概览场景（`beijing-overview-25m-v1`）**：北京 16 区（`OSM relation/912940`，`16,504.80 km²`），`9216×9216`，`25 m/px`（核心区对应 `[4096, 5120, 128, 128]`）。
  - **运行方式**：以 OSM + Overture + Copernicus DSM + WorldCover 合成参考图（`combined.png`）作为输入，通过 `scripts/art/city_batch.py` 按 `512×512` 网格、`1024×1024` 编辑窗口沿前沿逐块调用本地生图接口（Magpie `/v1/images/edits`，默认 `gpt-image-1`），最近邻缩放后经 `production/images.py:compose` 按二值蒙版回写并记录于 SQLite 版本链。
  - **产出指标**：累计 `119` 个候选、`13` 个批次，完成市域蒙版 `100%` 覆盖（`26,407,703 / 26,407,703` 像素），静态预览指向 `candidate-119` / `version-7cfd3456b8ed`（`preview.status=pending`）。
  - **未发布原因**：正式发布数为 `0`，受 `337` 项 `dirty` 边界/交点（236 边 + 101 交点）与核心外围过渡环开放问题 `issue-73e5c56d2061` 阻断；且基于 GIS 底图逐块续画的整体视觉与接缝质量未达预期，触发 v2 重构。

## 归档文件索引

### `core-beijing-core-v1/`（核心基准场景）
- `scene.json`：核心场景坐标、范围与尺度定义。
- `manifest.json`：已发布核心版本（`release-2cfd752779ac`）静态清单。
- `candidate-009/{record.json,release.json,prompt.txt}`：核心最终候选记录、发布元数据与提示词。
- `candidate-009/preview-1024.jpg` *(本地图像)*：核心最终母版 `1024×1024` 缩略预览。

### `overview-beijing-25m-v1/`（全市 25 米概览场景）
- `scene.json`、`preview.json`：全市场景配置与最终静态预览清单（含核心 `detailRegions` 挂载）。
- `city-boundaries-119.md`、`boundaries-version-7cfd3456b8ed.csv`：`candidate-119` 对应的 337 项待复验边界/交点清单。
- `candidate-119-overview-2048.jpg` *(本地图像)*：`9216×9216` 全市最终母版下采样至 `2048×2048` 的整体效果预览。
- `candidate-001/{record.json,prompt.txt,input-assembly.json,artwork.png}`：全市首个续画块样本。
- `candidate-119/{record.json,prompt.txt,prompt-render.json,generation.json,input-assembly.json,input-check.json,artwork.png,input-template.png}`：全市最终块（第 119 块）的完整输入组装、数据驱动提示词渲染、生图请求与产出样本。
- `candidate-119/validation/{runtime-progress.json,batch-evidence.json,batch-invariants.json,batch-review.json,review-contact.png}`：最终运行态快照、不变量校验与单块审核对照图。
- `batch-20261027T112854-79901d/{report.md,batch.json,batch-visual-review.json,batch-contact.png,atlas-overview.png}`：收官批次（4 块，累计脚本墙钟 `268.58s` + 收尾 `12.05s`）的完整批次报告、状态机快照、目视审核记录与拼图对照。
