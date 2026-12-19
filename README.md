# 集宁一中 · 霸王河校区 3D 漫游

照着校园照片一栋一栋建的 3D 校园，浏览器打开就能逛，不用下载。

[在线漫游 maltt.cn/school](https://maltt.cn/school) · [下载 v11 模型](https://github.com/Maltts/jining-yizhong-3d/releases/tag/model-v11) · [共建指南](CONTRIBUTING.md) · [问题反馈](https://github.com/Maltts/jining-yizhong-3d/issues)

逛完觉得有意思，点个 Star 就是对我最大的支持；发现建错的地方，欢迎提 Issue 附照片纠正。

Maltt，AI 与 3D 开发者。

本仓提供校园漫游网页和建模资料。尺寸和细节仍有待核实，欢迎通过 Issue 提交可公开的纠错依据。请先移除个人信息、可识别的人脸和照片定位数据。

## 仓库里有什么

- `roam-web/` — v11 漫游网页源码：页面、脚本、样式、碰撞数据。模型文件 `campus-web-v11.glb` 体积较大，放在本仓的 [model-v11](https://github.com/Maltts/jining-yizhong-3d/releases/tag/model-v11) 里，下载后放进 `roam-web/assets/` 即可。
- `model/` — 建模源文件说明；主文件 `jining-yizhong-repair-v11.blend`（Blender）与贴图一起打包在同一发布页。
- `docs/` — 建筑档案卡、校门区尺寸台账、素材总目录：每栋建筑的已证尺寸、证据来源与可信等级，纠错和续建都以这套台账为准。
- `CONTRIBUTING.md` — 参与指南：最缺的照片清单、纠错规则、建模协作方式。

## 本地运行漫游页

1. 从 [model-v11](https://github.com/Maltts/jining-yizhong-3d/releases/tag/model-v11) 下载 `campus-web-v11.glb`，放进 `roam-web/assets/`。
2. 在 `roam-web/` 目录起一个静态服务器，例如 `npx serve .` 或 `python3 -m http.server`。
3. 浏览器打开即可：WASD / 方向键移动，鼠标转视角，Shift 疾跑；手机端有触屏方向键。

## 已知问题（首批共建任务）

1. 东岗亭通道内有两个不应存在的灰色柜子，待删除。
2. 东岗亭值班室（砖房）整体位置偏东，待按实景西移。
3. 老子像基座铭文尚未上贴图（文字稿已备好，在维护者处）。

更多待补的照片点位见 `CONTRIBUTING.md` 的缺口清单。

## 授权

本项目采用 **CC BY-NC-SA 4.0**（署名 — 非商业性使用 — 相同方式共享），全文见 `LICENSE`。模型中个别构件（如立像）由 AI 建模工具生成、本身为非商业授权，请遵守相关素材的授权范围。

## 版本核对

本仓 main 使用 v11 GLB 与配套的 `roam-web/collisions.json`（2,629 个碰撞框）。二者需要配套使用。下载模型的 SHA-256 见 [资源说明](roam-web/assets/README.md)。编辑源文件见 [建模说明](model/README.md)。
