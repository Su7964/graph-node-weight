# Graph Node Weight

一个 Obsidian 社区插件：让**关系图谱（Graph View / Local Graph）**的节点按权重着色，权重由两类因素共同决定：

- **自动权重**：每条笔记被其他笔记内部链接（`[[...]]`）引用的次数（反向链接数）。
- **手动权重**：在笔记正文写入 1–5 级权重标记，显式设置该笔记的权重。

颜色由低到高为：**白 → 蓝 → 紫 → 粉 → 红**。节点大小保持 Obsidian 原生表现，本插件不做任何缩放。

```
自动分 = 自动强度 × min(1, log₂(1 + 反向链接数) ÷ log₂(17))     （默认强度 0.60，范围 0 ~ 0.60）
手动分 = (等级 - 1) ÷ 4                                      （1 级 0，2 级 0.25，3 级 0.5，4 级 0.75，5 级 1）
综合分 = min(1, 自动分 + 手动分)
档位   = floor(综合分 × 5)   → 0 白 / 1 蓝 / 2 紫 / 3 粉 / 4 红
```

> 没有手动标记的笔记，手动分为 `0`，不会被误当成 1 级以外的颜色；没有反向链接也没有标记的笔记为白色档。

---

## 颜色档位

| 档位 | 颜色 | 色值 | 仅手动标记 | 仅反向链接（默认强度 0.60） |
| --- | --- | --- | --- | --- |
| 0 | 白 | `#FFFFFF` | 1 级 / 无标记 | 0–1 条 |
| 1 | 蓝 | `#4C9AFF` | 2 级 | 2–5 条 |
| 2 | 紫 | `#A66BFF` | 3 级 | 6–15 条 |
| 3 | 粉 | `#FF6FB5` | 4 级 | 16 条及以上（自动分封顶 0.60） |
| 4 | 红 | `#FF4D4F` | 5 级 | 默认强度下不会仅靠反向链接到达；把强度调到 ≥ 0.80 后 16 条以上可到红 |

手动分与自动分是**相加**关系，所以高等级标记叠加引用会升档，例如：

| 笔记情况 | 综合分 | 颜色 |
| --- | --- | --- |
| 无引用、无标记 | 0.00 | 白 |
| `%%weight:1%%`，无引用 | 0.00 | 白 |
| `%%weight:2%%`，无引用 | 0.25 | 蓝 |
| 无标记，3 条反向链接 | 0.29 | 蓝 |
| 无标记，8 条反向链接 | 0.42 | 紫 |
| `%%weight:2%%`，2 条反向链接 | 0.48 | 紫 |
| `%%weight:3%%`，无引用 | 0.50 | 紫 |
| 无标记，16 条以上反向链接 | 0.60 | 粉 |
| `%%weight:4%%`，无引用 | 0.75 | 粉 |
| `%%weight:4%%`，1 条反向链接 | 0.90 | 红 |
| `%%weight:5%%`，无引用 | 1.00 | 红 |

> 颜色档位默认值定义在 `src/colors.ts` 的 `WEIGHT_PALETTE`，修改色值或调换顺序后重新执行 `npm run build` 即可。

---

## 功能特性

| 功能 | 说明 |
| --- | --- |
| 自动权重 | 按 `resolvedLinks` 汇总反向链接数，使用 `log2` 平滑映射，16 条引用后饱和 |
| 手动 1–5 级权重 | 在正文写标记即可，1 级白、2 级蓝、3 级紫、4 级粉、5 级红；多标记默认取最高级 |
| 输入自动补全 | 在编辑器中输入前缀（默认 `%%`）自动弹出 1–5 级候选并显示对应颜色，回车插入完整标记 |
| 命令面板 | `插入手动权重标记（1–5）`、`刷新图谱节点颜色`、切换自动/手动权重 |
| 可配置语法 | 内置注释型 `%%weight:5%%`、双方括号型 `[[weight:5]]`、自定义前缀/后缀或自定义正则 |
| 忽略区域 | 代码块、行内代码、URL、YAML frontmatter 中的标记不会被误识别 |
| 保留原生颜色 | 悬停高亮、局部图谱中心节点、标签、未解析链接、附件节点不着色 |
| 可恢复 | 卸载插件或关闭开关时，还原每个节点的原生 `getFillColor()` |

---

## 手动权重语法

### 默认语法（注释型，推荐）

在正文中写：

```markdown
%%weight:5%%
```

阅读视图与实时预览中，`%%...%%` 是 Obsidian 注释，**不可见、不占排版**。数字只能是 `1`–`5`，允许数字两侧有空格或制表符：

```markdown
%%weight: 5 %%    ✅ 合法
%%weight:5%%      ✅ 合法
%%weight:0%%      ❌ 忽略
%%weight:6%%      ❌ 忽略
%%weight:5.0%%    ❌ 忽略
%%weight：5%%     ❌ 忽略（全角冒号不是 ASCII 冒号）
```

### 五级权重与对应颜色

| 等级 | 标记 | 单独使用时颜色 | 手动分 |
| --- | --- | --- | --- |
| 1 | `%%weight:1%%` | 白 | 0 |
| 2 | `%%weight:2%%` | 蓝 | 0.25 |
| 3 | `%%weight:3%%` | 紫 | 0.50 |
| 4 | `%%weight:4%%` | 粉 | 0.75 |
| 5 | `%%weight:5%%` | 红 | 1.00 |

### 多标记冲突处理

同一篇笔记出现多个手动标记时，由设置项 **「同一笔记出现多个标记时」** 决定：

| 策略 | 行为 |
| --- | --- |
| 取最高等级（默认） | `%%weight:2%% %%weight:5%%` → 5（红） |
| 取最低等级 | 同上 → 2（蓝） |
| 取最先出现的 | 同上 → 2（蓝） |
| 取最后出现的 | 同上 → 5（红） |

### 其他内置语法

- **双方括号型**：`[[weight:5]]`（在设置 → 语法预设中切换）。
  ⚠️ 注意：`[[weight:5]]` 同时是一条内部链接，Obsidian 会把它解析成一个名为 `weight:5` 的未创建链接节点。若不想污染图谱，请使用默认的 `%%weight:5%%`，或改用自定义正则。
- **自定义**：在设置中自由填写「标记前缀」「标记后缀」（例如前缀 `{{w:`、后缀 `}}`），或直接填写带捕获组的自定义正则（至少 1 个捕获组，返回值按 1–5 解析，其余忽略）。
- 自定义正则无效、缺少捕获组，或前缀后缀同时为空时，插件不会报错崩溃，而是**自动降级**：优先用前缀/后缀生成规则，再退回 `%%weight:5%%`，并在设置页与启动时给出提示。

### 一定不会被识别的位置

- YAML frontmatter（文档开头的 `--- ... ---` 或 `--- ... ...`）
- 围栏代码块（`` ``` ``、`` ~~~ ``，含嵌套在引用/列表中的围栏，以及 ```` ```` ```` 这类更长围栏）
- 行内代码（`` `code` ``, ```` ``code`` ````）
- 裸 URL、`<autolink>`、`obsidian://`、`ftp://`、`mailto:`、`www.` 地址
- Markdown 链接/图片的 URL 目标部分（`[文字](链接)` 中的链接部分；文字部分的标记仍有效）
- 引用式链接定义（`[ref]: url`）

---

## 安装

### 手动安装（开发/测试）

1. 构建插件：

   ```bash
   npm install
   npm run build
   ```

   产物为根目录的 `main.js`（`manifest.json` 与 `styles.css` 已存在）。

2. 在 Obsidian 库目录中创建插件目录：

   ```
   <你的库>/.obsidian/plugins/graph-node-weight/
   ```

3. 将 `main.js`、`manifest.json`、`styles.css` 复制到该目录。

4. 重启 Obsidian，在 **设置 → 第三方插件** 中关闭安全模式并启用 **Graph Node Weight**。

   > 也可以直接把整个项目目录放进 `.obsidian/plugins/` 并改名为 `graph-node-weight`，但请确保已执行 `npm run build` 生成 `main.js`。

### 从 GitHub Release 安装（免构建）

仓库地址：<https://github.com/Su7964/graph-node-weight>

1. 打开 [Releases](https://github.com/Su7964/graph-node-weight/releases/latest)，下载 `main.js`、`manifest.json`、`styles.css`。
2. 在库目录创建 `<你的库>/.obsidian/plugins/graph-node-weight/`，把三个文件放进去。
3. 重启 Obsidian，在 **设置 → 第三方插件** 中关闭安全模式并启用 **Graph Node Weight**。

### 用 BRAT 安装（自动跟随 Release 更新）

1. 安装社区插件 **BRAT**（Beta Reviewers Auto-update Tester）。
2. 在 BRAT 设置中点击 **Add Beta plugin**，输入 `Su7964/graph-node-weight`。
3. 添加后回到第三方插件列表启用 **Graph Node Weight**。

### 社区插件市场（应用内插件页面）

仓库与 Release 已按 Obsidian 社区目录规范准备好（`manifest.json`、`versions.json`、`LICENSE`、Release 资产齐全）。要出现在 Obsidian 应用内的插件市场列表中，还需由仓库所有者用 Obsidian 账号在 <https://community.obsidian.md> 提交一次：

1. 登录 community.obsidian.md 并关联 GitHub 账号 `Su7964`（用于验证仓库归属）。
2. 在个人主页选择添加插件，填入仓库 `Su7964/graph-node-weight`。
3. 等待自动审核通过并发布后，所有用户即可在 **设置 → 第三方插件 → 浏览** 中搜索 **Graph Node Weight** 直接安装。

---

## 设置说明

路径：**设置 → 第三方插件 → Graph Node Weight**

| 设置项 | 默认值 | 范围 | 说明 |
| --- | --- | --- | --- |
| 启用节点颜色调整 | 开 | 开关 | 总开关；关闭后所有节点恢复原生颜色 |
| 启用自动权重 | 开 | 开关 | 是否按反向链接数提升颜色档位 |
| 自动权重强度 | 0.60 | 0–1 | 自动分上限；16 条引用及以上时自动分等于该值。默认 0.60 只能到粉色档，调到 ≥ 0.80 后 16 条以上可到红色档；设为 0 等同于关闭自动权重 |
| 启用手动权重 | 开 | 开关 | 是否读取并应用 1–5 级标记 |
| 同一笔记出现多个标记时 | 取最高等级 | 4 种策略 | 多标记冲突处理 |
| 语法预设 | Obsidian 注释 `%%weight:5%%` | 3 种 | 注释型 / 双方括号 / 自定义 |
| 标记前缀 / 后缀 | `%%weight:` / `%%` | 任意字符串 | 数字等级插入在前缀和后缀之间 |
| 自定义正则 | 空 | 正则 | 非空时优先使用；需含捕获组，返回值按 1–5 解析 |
| 输入自动补全 | 开 | 开关 | 输入前缀时弹出 1–5 级候选 |

设置页顶部还有「兼容性状态」条：显示当前已接入的图谱渲染器数量、已着色节点数量与降级提示。所有设置修改后立即生效并刷新图谱（连续修改会合并写入 `data.json`）。

> 节点大小请在 **设置 → 外观/图谱** 或图谱自身的设置面板里调整；本插件不再接管节点大小，旧版本保存的 `baseSize`、`minSize`、`maxSize`、`manualMultipliers` 字段会被自动忽略。

---

## 命令

| 命令 | 说明 |
| --- | --- |
| `Graph Node Weight: 插入手动权重标记（1–5）` | 在编辑模式（源码/实时预览）下弹出等级选择并插入标记（候选项会显示对应颜色） |
| `Graph Node Weight: 刷新图谱节点颜色` | 清空手动权重缓存、重新统计反向链接并重绘 |
| `Graph Node Weight: 切换自动权重（反向链接）` | 开关自动权重 |
| `Graph Node Weight: 切换手动权重（1–5 级标记）` | 开关手动权重 |

---

## 实现原理与兼容性

- **不要试图通过 CSS 改节点颜色**：Obsidian 的图谱是 WebGL/PIXI 渲染，节点颜色由每个节点的 `getFillColor()` 决定（返回 `{ rgb, a }`，`render()` 将其写入 `circle.tint`）。
- 插件通过检查自然获取打开图谱视图的 `view.renderer`（`graph` 与 `localgraph`），包裹每个节点的 `getFillColor()`：先调用原生方法取得基础颜色和透明度，再把 `rgb` 替换为权重档位色（保留原生 `a`）。同时包裹 `renderer.setData` / `renderer.initGraphics`，在图谱数据重建后立即补上新增节点的 patch。
- **原生颜色优先的场景**：悬停高亮节点、局部图谱中心节点（`type === "focused"`）、标签（`tag`）、未解析链接（`unresolved`）、附件（`attachment`）直接返回原生颜色。普通笔记节点在插件启用时以权重颜色覆盖图谱分组颜色。
- **降级而非崩溃**：任何一步失败（渲染器结构变化、`getFillColor` 不可写、节点被重建）都会被捕获并回退为原生颜色，同时在控制台和设置页给出说明；`onunload` 时逐个恢复原生 `getFillColor`。
- 权重来源：自动权重取自 `app.metadataCache.resolvedLinks`（Obsidian 官方已排除代码块/frontmatter 等区域，且按出现次数累计）；手动权重按需异步读取笔记并解析，读取使用 `vault.cachedRead`，最多 16 个并发；未读取完成时先按自动权重着色，读取完成后自动重绘。
- 事件驱动：`metadataCache.resolved`（防抖重算）、`vault.modify/delete/rename`（清理或迁移缓存）、`layout-change/active-leaf-change` 与 1 秒安全扫描（接入新打开或重建的图谱）。
- 完全使用 TypeScript 编写，无任何第三方运行时依赖。

---

## 开发

```bash
npm install        # 安装依赖
npm run dev        # 监听并生成带 sourcemap 的 main.js
npm run build      # 生成压缩后的 main.js
npm run typecheck  # TypeScript 类型检查
npm test           # Vitest 单元测试
npm run verify     # 校验构建产物与 manifest 一致性
npm run check      # 一条命令跑完 typecheck + test + build + verify
```

### 项目结构

```
main.ts                 插件入口：生命周期、事件、命令
src/settings.ts         设置模型、默认值、校验与语法编译
src/colors.ts           五色色板、反向链接统计与颜色档位公式
src/markdown.ts         忽略区域掩码与手动权重解析
src/manual-cache.ts     手动权重懒读取缓存（并发限制/去重/重建）
src/weights.ts          权重服务：汇总链接、缓存、重命名/删除处理
src/graph-patch.ts      图谱节点 getFillColor patch 与安全降级
src/editor-suggest.ts   输入自动补全与等级选择弹窗
src/settings-tab.ts     设置面板与色板说明
tests/                  Vitest 单元测试
```

### 已发布信息

- 仓库：<https://github.com/Su7964/graph-node-weight>
- 默认分支：`main`
- 首个 Release：`1.0.0`（标签名必须与 `manifest.json` 的 `version` **完全一致，不加 `v` 前缀**；Obsidian 安装插件时按 `releases/download/<version>/main.js` 下载，加 `v` 会导致应用内下载 404）
- Release 资产：`main.js`、`manifest.json`、`styles.css`

后续版本发布流程（已安装 `gh` 并登录时）：

```bash
# 1. 修改 manifest.json / versions.json 的版本号并提交
npm run check

# 2. 打标签（无 v 前缀）并推送
VERSION=$(node -p "require('./manifest.json').version")
git tag "$VERSION" && git push origin "$VERSION"

# 3. 创建 Release 并上传三个资产
gh release create "$VERSION" main.js manifest.json styles.css \
  --title "Graph Node Weight $VERSION" \
  --notes "Graph Node Weight $VERSION"
```

---

## 冲突与注意事项

1. **浅色主题下的白色节点**：白色档（`#FFFFFF`）在深色图谱背景上清晰可见；浅色主题图谱背景接近白色，白色节点对比度很低，建议切到深色主题查看。如需浅色主题，可修改 `src/colors.ts` 中 `WEIGHT_PALETTE[0]` 的色值（例如改为中灰 `#8A8A8A`）后重新构建。
2. **与分组颜色冲突**：插件启用时，普通笔记节点的权重颜色会覆盖 Obsidian 图谱的「分组」颜色；标签、未解析链接与附件不受影响。
3. **与注释/占位符冲突**：`%%...%%` 本身是 Obsidian 注释。若你使用其他插件也会解析 `%%` 注释内容，请改用自定义前缀（例如 `{{w:` / `}}`）或双方括号型。
4. **双方括号型会生成内部链接**：`[[weight:5]]` 会被计入图谱与反向链接，建议只在明确接受该副作用时使用。
5. **与代码/URL 冲突**：不会误识别，无需转义。
6. **语法配置错误的降级顺序**：自定义正则（无效/无捕获组）→ 前缀/后缀自动生成规则 → 默认 `%%weight:N%%`。降级后设置页会显示原因。
7. **手动权重与自动权重叠加**：两者分数相加后封顶 1（红色）；`自动权重强度` 决定仅靠反向链接最多能到哪一档。

---

## 常见问题

**节点颜色没有变化？**
确认总开关已开启（设置页顶部的「兼容性状态」应显示已接管的图谱视图与节点数）；图谱视图在关闭插件前就打开了时，切回图谱或用命令「刷新图谱节点颜色」。大量笔记首次打开图谱时，手动权重会在后台懒读取，稍等片刻后自动重绘。若状态条提示没有可写的 `getFillColor`，说明当前 Obsidian 版本的图谱内部结构不同，请把状态条内容与版本号反馈给我。

**为什么节点大小没变？**
本插件只负责颜色，不再修改节点大小；节点大小仍由 Obsidian 图谱设置里的滑块控制。

**反向链接数和图谱里看到的不一样？**
自动权重使用 `metadataCache.resolvedLinks`，只统计指向库内已有笔记的链接；指向未创建笔记的链接（图谱里的小圆点）不计入。

**孤立节点会怎样？**
反向链接数为 0，自动分为 0 → 白色；有手动标记时按手动分着色。

**重命名/删除笔记会怎样？**
删除时移除该路径缓存并重算；重命名时迁移手动缓存（含文件夹前缀批量迁移），链接统计由 Obsidian 重新解析后刷新。

---

## License

MIT
