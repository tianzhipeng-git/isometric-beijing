# 119 边界与交点复验清单（version-7cfd3456b8ed）

由 `scripts/art/export_scene_reports.py --scene beijing-overview-25m-v1` 从运行库生成，当前版本为 `version-7cfd3456b8ed`，共 343 项：337 项 dirty、6 项 approved。

> 这不是缺陷数。dirty 表示该边界/交点尚未复验或相邻块尚未完成美术；当前检查过 6 项受影响边界，其余 331 项未在本阶段检查。

## 汇总

| 状态 | edge | junction | 小计 |
| --- | --- | --- | --- |
| dirty | 236 | 101 | 337 |
| approved | 4 | 2 | 6 |

逐项坐标和状态见 [`boundaries-version-7cfd3456b8ed.csv`](<boundaries-version-7cfd3456b8ed.csv>)，可直接筛选、勾选和回填审核结论。

## 119 修改矩形触及的 6 项

119 修改矩形为 `[8704, 8168, 77, 195]`，触及的边界与交点如下：

| 编号 | 类型 | 几何 `[x,y,w,h]` | 状态 | 裁切 |
| --- | --- | --- | --- | --- |
| 1 | edge | `[8696, 7680, 16, 512]` | dirty | [boundary-341.png](<../art/candidate-119/validation/preview-boundaries/boundary-341.png>) |
| 2 | junction | `[8688, 8176, 32, 32]` | dirty | [boundary-340.png](<../art/candidate-119/validation/preview-boundaries/boundary-340.png>) |
| 3 | edge | `[8192, 8184, 512, 16]` | dirty | [boundary-339.png](<../art/candidate-119/validation/preview-boundaries/boundary-339.png>) |
| 4 | edge | `[8704, 8184, 512, 16]` | dirty | [boundary-343.png](<../art/candidate-119/validation/preview-boundaries/boundary-343.png>) |
| 5 | edge | `[8184, 8192, 16, 512]` | dirty | [boundary-338.png](<../art/candidate-119/validation/preview-boundaries/boundary-338.png>) |
| 6 | edge | `[8696, 8192, 16, 512]` | dirty | [boundary-342.png](<../art/candidate-119/validation/preview-boundaries/boundary-342.png>) |

西侧第 1 项（朝白河河面 x=5120 两侧蓝色色差）仍需新绘修缝；其余 7 项含未完成美术的邻块，待相邻块完成后共同复验。

## 复验操作

```sh
uv run --frozen python scripts/art/export_scene_reports.py --scene beijing-overview-25m-v1
curl -X POST http://127.0.0.1:8000/api/scenes/beijing-overview-25m-v1/dependencies/<dependency-id>/review \
  -H 'Content-Type: application/json' \
  -d '{"reviewer":"<name>","notes":"<依据>"}'
```

复验后重新生成本清单，approved 数应随之增加；不要用全图调色或覆盖已接受像素来关闭条目。
