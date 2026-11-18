# 推箱实验室

课程作业《推箱子：多搜索策略求解算法的实现与对比》的网页版。三关沿用原推箱子地图，另有单箱随机关卡。BFS、随机回溯和迭代加深回溯共用同一套移动规则。空走一步和推动箱子一步各计一次移动。

## 本地运行

使用 Node.js 22.12 或更高版本。

```powershell
npm install
npm run dev
```

在浏览器打开终端给出的本地地址。Windows PowerShell 禁用脚本时，可把命令中的 `npm` 改为 `npm.cmd`。

## 游戏与搜索

- 在关卡列表选择地图，用方向键、WASD 或屏幕方向按钮移动。点击「随机关卡」生成一张可解的单箱地图。点「换一关」生成新地图，按 R 则重置同一张地图。把所有箱子推到目标即通关。
- 提示从当前局面计算下一步。切换到回溯后，「自动求解」随机尝试方向，找到第一条可通关的路线便返回。「回溯求最短解」另用迭代加深回溯逐层找最短路线。路线可逐步播放、暂停和调速，超过 80 步时默认暂停，可拖动进度条或跳到结尾。
- 搜索回放在棋盘上显示求解器实际访问的局面。BFS 按深度扩展，随机回溯显示分支的下探和撤回，迭代加深回溯另显示每轮深度上限。长轨迹会采样保留，回放期间游戏局面保持原状。
- 算法对比用同一个棋盘快照运行 BFS、随机回溯和迭代加深回溯，并展示扩展局面、解长、耗时及终止原因。随机回溯的首个可行解长度随运行变化。课程实验使用固定的三关和记录的随机种子，可重复测量。
- 默认每次搜索最多扩展 200,000 个局面、运行 5 秒。第三关的迭代加深回溯可能达到上限。此时页面显示终止原因，可用更高预算（500,000 次扩展、12 秒）单独重试，也可切换到 BFS。

| 按键 | 功能 |
| --- | --- |
| 方向键 / WASD | 上下左右移动 |
| Z / R | 撤销 / 重开 |
| H / F | 一步提示 / 自动求解 |
| Esc | 退出回放或取消搜索 |

[算法与统计口径](docs/design.md) · [实验与课堂演示](docs/experiment.md)

## 验证、实验与构建

```powershell
npm test
npm run benchmark
npm run build
npm run preview
```

实验默认每个「固定关卡 × 算法」组合正式测量 7 次。原始记录（含随机回溯种子）与中位数写入 `public/experiment/`。用 `npm run benchmark -- --repeats 11 --out ./results` 可写入另一个目录。网页实验页读取 `public/experiment/` 中的结果，重新生成后再构建网页即可更新发布内容。

`npm run build` 生成 `dist/`。`npm run preview` 通过本地 HTTP 验证这份构建产物，包含使用独立线程的求解器。

## 部署到 Cloudflare Pages

- **直接上传**。运行 `npm run build`。在 Cloudflare 控制台进入 **Workers & Pages**，创建 Pages 的 **Direct Upload** 项目，上传 `dist/` 的内容。也可以把 `dist/` 的内容打包为 ZIP，确保 `index.html` 位于 ZIP 根目录。发布成功后用分配的 `*.pages.dev` 域名访问。 [上传指南](https://developers.cloudflare.com/pages/get-started/direct-upload/)
- **自动部署**。把源码提交到 GitHub，创建 Git 集成的 Pages 项目，构建命令填 `npm run build`，输出目录填 `dist`。若代码位于仓库的子目录，设置对应的根目录。之后推送提交会触发部署。 [构建配置](https://developers.cloudflare.com/pages/configuration/build-configuration/)

网页游玩与求解均在浏览器运行。部署只需要静态站点，无需数据库、后端或 Python 环境。课程实验保存在静态文件中，网站不会把玩家局面发送给求解服务器。
