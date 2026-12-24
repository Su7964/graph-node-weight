# Graph Node Weight

一个 Obsidian 社区插件：让**关系图谱（Graph View / Local Graph）**的节点大小同时由两类权重决定：

- **自动权重**：每条笔记被其他笔记内部链接（`[[...]]`）引用的次数（反向链接数）。
- **手动权重**：在笔记正文写入 1–5 级权重标记，显式设置该笔记的节点权重。

最终节点大小：

```
最终大小 = clamp(基础大小 × 自动权重系数 × 手动权重系数, 最小节点大小, 最大节点大小)
```

> 没有手动标记的笔记，手动系数为 `1.0`（中性），不会被误当成 1 级。

---

## 功能特性

| 功能 | 说明 |
| --- | --- |
| 自动权重 | 按 `resolvedLinks` 汇总反向链接数，使用 `log2` 平滑映射，区分度明显但不夸张，16 条引用后饱和 |
| 手动 1–5 级权重 | 在正文写标记即可，5 > 4 > 3 > 2 > 1，默认取最高级 |
| 输入自动补全 | 在编辑器中输入前缀（默认 `%%`）自动弹出 1–5 级选择，回车插入完整标记 |
| 命令面板 | `插入手动权重标记（1–5）`、`刷新图谱节点大小`、切换自动/手动权重 |
| 可配置语法 | 内置注释型 `%%weight:5%%`、双方括号型 `[[weight:5]]`、自定义前缀/后缀或自定义正则 |
| 忽略区域 | 代码块、行内代码、URL、YAML frontmatter 中的标记不会被误识别 |
| 归档安全 | 异步懒读取笔记、小并发、合并重绘、按节点缓存大小；删除/重命名/孤立节点/不存在的链接均有处理 |
| 可恢复 | 卸载插件或关闭开关时，还原每个节点的原生 `getSize()` |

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

### 五级权重与默认倍率

| 等级 | 标记 | 默认手动系数 |
| --- | --- | --- |
| 1 | `%%weight:1%%` | ×0.8 |
| 2 | `%%weight:2%%` | ×1.0 |
| 3 | `%%weight:3%%` | ×1.25 |
| 4 | `%%weight:4%%` | ×1.5 |
| 5 | `%%weight:5%%` | ×1.8 |

1–5 级的倍率都可以在设置中逐个修改（范围 0.5–3.0）。

### 自动权重曲线

设某笔记的反向链接数为 `c`，自动权重强度为 `s`（默认 `0.6`，范围 0–1）：

```
自动系数(c) = 1 + s × min(1, log2(1 + c) / log2(17))
```

默认强度下：0 条 → ×1.0；1 条 → ×1.15；4 条 → ×1.30；8 条 → ×1.42；16 条及以上 → ×1.6。

### 多标记冲突处理

同一篇笔记出现多个手动标记时，由设置项 **「同一笔记多个标记」** 决定：

| 策略 | 行为 |
| --- | --- |
| 取最高等级（默认） | `%%weight:2%% %%weight:5%%` → 5 |
| 取最低等级 | 同上 → 2 |
| 取最先出现的 | 同上 → 2 |
| 取最后出现的 | 同上 → 5 |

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

### 从 GitHub Release 安装

在 [Releases](../../releases) 页面下载最新版本的 `main.js`、`manifest.json`、`styles.css`，放入 `.obsidian/plugins/graph-node-weight/` 后启用即可。

### 社区插件市场

尚未提交社区插件市场；如后续提交，目录内已包含 `manifest.json`、`versions.json` 与 `.gitignore`，符合社区插件仓库规范。

---

## 设置说明

路径：**设置 → 第三方插件 → Graph Node Weight**

| 设置项 | 默认值 | 范围 | 说明 |
| --- | --- | --- | --- |
| 启用插件 | 开 | 开关 | 总开关；关闭后所有节点恢复原生大小 |
| 基础节点大小 | 12 | 2–40 | 所有系数为 1 时的节点显示大小 |
| 最小节点大小 | 6 | 2–40 | 最终大小下限 |
| 最大节点大小 | 40 | 4–80 | 最终大小上限 |
| 启用自动权重 | 开 | 开关 | 是否按反向链接数放大节点 |
| 自动权重强度 | 0.6 | 0–1 | 越大高引用节点越大；0 等于关闭自动权重 |
| 启用手动权重 | 开 | 开关 | 是否应用手动 1–5 级系数 |
| 1–5 级倍率 | 0.8 / 1.0 / 1.25 / 1.5 / 1.8 | 0.5–3.0 | 每一级的手动权重系数 |
| 同一笔记多个标记 | 取最高等级 | 4 种策略 | 多标记冲突处理 |
| 语法预设 | Obsidian 注释 `%%weight:5%%` | 3 种 | 注释型 / 双方括号 / 自定义 |
| 标记前缀 / 后缀 | `%%weight:` / `%%` | 任意字符串 | 数字等级插入在前缀和后缀之间 |
| 自定义正则 | 空 | 正则 | 非空时优先使用；需含捕获组，返回值按 1–5 解析 |
| 输入自动补全 | 开 | 开关 | 输入前缀时弹出 1–5 级候选 |

所有设置修改后立即生效并刷新图谱（连续修改会合并写入 `data.json`）。设置页底部「兼容性状态」会显示当前已接入的图谱渲染器数量、已 patch 的节点数量与降级提示。

---

## 命令

| 命令 | 说明 |
| --- | --- |
| `Graph Node Weight: 插入手动权重标记（1–5）` | 在编辑模式（源码/实时预览）下弹出等级选择并插入标记 |
| `Graph Node Weight: 刷新图谱节点大小` | 清空手动权重缓存、重新统计反向链接并重绘 |
| `Graph Node Weight: 切换自动权重（反向链接）` | 开关自动权重 |
| `Graph Node Weight: 切换手动权重（1–5 级标记）` | 开关手动权重 |

---

## 实现原理与兼容性

- **不要试图通过 CSS 改节点大小**：Obsidian 的图谱是 WebGL 渲染，节点半径由渲染器内部计算。
- 插件通过检查自然获取打开图谱视图的 `view.renderer`（`graph` 与 `localgraph`），包裹每个节点的 `getSize()`，返回 `clamp(base × auto × manual, min, max)`，并包裹 `renderer.setData` / `renderer.initGraphics` 以在图谱数据刷新后补上新增节点的 patch。
- **降级而非崩溃**：任何一步失败（渲染器结构变化、`getSize` 不可写、节点被重建）都会被捕获并回退为原生大小，同时在控制台给出说明；`onunload` 时逐个恢复原生 `getSize`。
- 权重来源：自动权重取自 `app.metadataCache.resolvedLinks`（Obsidian 官方已排除代码块/frontmatter 等区域，且按出现次数累计）；手动权重按需异步读取笔记并解析，读取使用 `vault.cachedRead`，最多 16 个并发，节点大小按版本号缓存，未命中时先返回原生大小待重绘。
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
src/sizing.ts           反向链接统计与节点大小公式
src/markdown.ts         忽略区域掩码与手动权重解析
src/manual-cache.ts     手动权重懒读取缓存（并发限制/去重/重建）
src/weights.ts          权重服务：汇总链接、缓存、重命名/删除处理
src/graph-patch.ts      图谱节点 getSize patch 与安全降级
src/editor-suggest.ts   输入自动补全与等级选择弹窗
src/settings-tab.ts     设置面板
tests/                  Vitest 单元测试
```

### 提交到 GitHub 与发布 Release

> 以下步骤需先确认本机已安装并登录 `gh`（`gh auth status`），未登录时请先运行 `gh auth login`。仓库中不会保存任何 Token。

```bash
# 1. 创建公开仓库并推送（在项目根目录执行）
gh repo create graph-node-weight --public --source=. --remote=origin --push

# 2. 打标签并发布 Release（版本号取自 manifest.json）
npm run check
VERSION=$(node -p "require('./manifest.json').version")
git tag "v$VERSION" && git push origin "v$VERSION"
gh release create "v$VERSION" main.js manifest.json styles.css \
  --title "Graph Node Weight v$VERSION" \
  --notes "Graph Node Weight v$VERSION"
```

Release 资产为：`main.js`、`manifest.json`、`styles.css`。

---

## 冲突处理提示

1. **与注释/占位符冲突**：`%%...%%` 本身是 Obsidian 注释。若你使用其他插件也会解析 `%%` 注释内容，请改用自定义前缀（例如 `{{w:` / `}}`）或双方括号型。
2. **双方括号型会生成内部链接**：`[[weight:5]]` 会被计入图谱与反向链接，建议只在明确接受该副作用时使用。
3. **与代码/URL 冲突**：不会误识别，无需转义。
4. **语法配置错误的降级顺序**：自定义正则（无效/无捕获组）→ 前缀/后缀自动生成规则 → 默认 `%%weight:N%%`。降级后设置页会显示原因。
5. **手动标记与自动权重叠加**：两者为乘法关系，可用 `最大节点大小` 限制上限，避免“高引用 + 5 级权重”过大。

---

## 常见问题

**节点没有变化？**
确认总开关已开启；图谱视图在关闭插件前就打开了时，切回图谱或用命令「刷新图谱节点大小」。大量笔记首次打开图谱时，手动权重会在后台懒读取，稍等片刻后自动重绘。

**反向链接数和图谱里看到的不一样？**
自动权重使用 `metadataCache.resolvedLinks`，只统计指向库内已有笔记的链接；指向未创建笔记的链接（图谱里的小圆点）不计入。

**孤立节点会怎样？**
反向链接数为 0，自动系数 ×1.0；有手动标记时仍按手动系数生效。

**重命名/删除笔记会怎样？**
删除时移除该路径缓存并重算；重命名时迁移手动缓存（含文件夹前缀批量迁移），链接统计由 Obsidian 重新解析后刷新。

---

## License

MIT
