# AI-Design

**AI 辅助写 UI：把 MasterGo 设计稿变成一份能直接喂给 AI 的 JSON。**

一个 MasterGo 插件，一键把设计文件里的样式库和画布实际用量导出成结构化的
`design-tokens.json`——这份 JSON 是**给 AI 读的**，不是给人读的。

让 AI 读懂 UI 设计稿、照着写 UI 代码，省掉人工核对设计稿、手抄参数那几步。
配合 Claude Code、Cursor 这类 AI 编程工具使用。

---

## 它解决什么问题

写 UI 代码最耗时间的从来不是敲代码，是**在设计稿和编辑器之间来回切**：

> 点开一个按钮 → 看右侧面板 → 主色是多少 → 抄下来 → 字号多少 → 抄下来 →
> 圆角、行高、间距、阴影、渐变角度…… → 换个组件，重来一遍

改版的时候更糟：设计改了个主色，你得在几十个文件里把写死的 `#2978CE` 找出来挨个换，
还得先读懂每处代码在干嘛。

**现在这一整段人工环节可以交给 AI。**

插件把设计稿里所有值抽出来、归一化成一份 JSON，直接贴给 Claude Code / Cursor
这类 AI 编程工具，让它照着写。AI 不用猜、不用你转述，拿到的就是精确数值：

```
你：按这份 tokens 写一个主按钮组件  [粘贴 JSON]
AI：（直接产出带正确颜色、字号、行高、圆角、渐变的组件代码）
```

省掉的是「人眼读设计稿 + 手抄参数 + 反复核对」这几步。

### 为什么要专门做一份 JSON，不直接让 AI 看设计稿截图

- **截图会读错**：颜色有色差、字号靠目测、行高和字间距根本看不出来
- **JSON 是精确值**：`#2978CE`、`fontSize: 13`、`lineHeight: 20`，没有猜的余地
- **省 token**：一张设计稿截图动辄几千 token，还看不全；这份 JSON 把整个设计系统压缩成几十行
- **可 diff**：设计改了什么，`git diff` 一眼看出来，能让 AI 只改动过的部分

### 顺带也能做传统的 Design Token 同步

样式带名字，名字稳定、值可变：

```
颜色/主色  →  { name: "颜色/主色", value: "#2978CE" }
```

代码侧只认名字，设计改值就能一键刷新全应用，不需要 AI 参与。

### 设计稿没建样式库也能用

很多设计稿并没有样式库（颜色靠散填、文字靠手调），这时候样式库导出来是空的。
所以插件会同时遍历画布，按**出现次数**统计实际用到的颜色和文字规格——
出现 47 次的色值是事实上的规范，出现 1 次的多半是随手调的。

AI 拿到这份用量清单，也能判断哪些该抽成变量。

---

## 构建

```bash
npm install
npm run build      # 产出 main.js + ui.html
npm run watch      # 开发时常驻
```

## 加载到 MasterGo

本地插件开发**只支持 MasterGo 客户端**，网页版不行。

1. 画布上方 →「插件」→「开发插件」→「创建/开发插件」
2. 选「上传 manifest.json」，指到本仓库根目录的 `manifest.json`
3. 上传后插件出现在「插件」菜单里

> ⚠️ **MasterGo 是"上传即快照"模型**：文件在上传那一刻被复制走。
> 改了代码重新 `npm run build`，客户端那边**还是旧的**，重启客户端也没用——
> 必须重新上传 manifest.json。
>
> 为此界面标题旁放了一个构建时间戳（如 `build 08-26 16:01`），
> 打开插件看一眼就知道加载的是不是最新构建。

> `manifest.json` 里的 `id` 是 MasterGo 首次上传时分配的。
> 想让这个仓库变成一个全新的插件，把 `id` 改成 `""` 再上传即可。

## 使用

1. 打开设计文件，运行插件
2. 面板会列出读到的内容，可切换「整页扫描」/「仅选中图层」
3. 点「**复制到剪贴板**」或「**下载 JSON**」
4. 代码侧消费这份 JSON

插件沙箱不能发网络请求（详见下面的「坑」），所以没有「直接写进本地仓库」这种功能，
只能走剪贴板或下载。代码侧读剪贴板的话：

```bash
# Windows
powershell -NoProfile -Command "[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; Get-Clipboard -Raw"
# macOS
pbpaste
# Linux
xclip -selection clipboard -o
```

Windows 上必须显式指定 UTF-8，否则中文样式名会变成问号。

## 喂给 AI

把导出的 JSON 存成文件（比如 `design/design-tokens.json`）放进项目里，
然后在 AI 编程工具里直接指过去。几种常见用法：

**建主题文件**
```
读 design/design-tokens.json，生成一份 theme 文件。
颜色、字号、圆角、间距各建一个导出对象，key 用样式名转的 camelCase。
```

**照着写组件**
```
按 design/design-tokens.json 里的 token 写一个主按钮组件，
用 gradients 里的「渐变/按钮」做背景，文字用 typography 里的「文字/按钮」。
颜色和字号只准引用 token，不许写死数值。
```

**改版时只改动过的部分**
```
git diff design/design-tokens.json，把变更的 token 同步到代码里。
```

**盘点硬编码**
```
对照 design-tokens.json，找出代码里写死的、其实能换成 token 的色值和字号。
```

小技巧：`usage.colors` 和 `usage.typography` 是按出现次数排序的，
让 AI「只关注出现 5 次以上的」就能过滤掉设计稿里的噪音。

---

## 输出格式

```jsonc
{
  "schema": "design-tokens/v2",
  "source": { "fileName": "…", "documentId": "…", "scope": "page", "exportedAt": "…" },

  // ── 样式库（有名字，可稳定同步）─────────────────────────
  "colors": [
    { "name": "颜色/主色", "path": ["颜色","主色"], "value": "#2978CE", "alpha": 1 }
  ],
  "gradients": [
    { "name": "渐变/按钮", "path": ["渐变","按钮"], "type": "linear", "angle": 90,
      "stops": [{ "color": "#559BEA", "alpha": 1, "position": 0 }] }
  ],
  "typography": [
    { "name": "文字/正文", "path": ["文字","正文"], "fontFamily": "PingFang SC",
      "fontStyle": "Regular", "fontWeight": 400, "fontSize": 13,
      "lineHeight": 20, "letterSpacing": 0 }
  ],
  "shadows": [
    { "name": "阴影/卡片", "path": ["阴影","卡片"],
      "layers": [{ "type": "DROP_SHADOW", "color": "#000000", "alpha": 0.25,
                   "x": 0, "y": 2, "blur": 8, "spread": 0 }] }
  ],

  // ── 画布采样（没有名字，按出现次数排序）──────────────────
  "radii":   [{ "value": 8,  "count": 42 }],
  "spacing": [{ "value": 12, "count": 31 }],
  "usage": {
    "scannedNodes": 3113,
    "artboards":  [{ "width": 1920, "height": 1080, "count": 6 }],
    "colors":     [{ "color": "#2978CE", "alpha": 1, "count": 47 }],
    "typography": [{ "fontSize": 22, "lineHeight": 30, "fontWeight": 400,
                     "fontFamily": "PingFang SC", "count": 63 }]
  },

  "warnings": ["…"]
}
```

几个约定：

- **`name` 里的 `/` 是命名空间分隔符**，`path` 是拆好的数组。代码侧通常用它生成 key
  （`文字/正文` → `textBody`）。
- **`angle`：0° = 从左到右，90° = 从上到下**（顺时针）。从 `gradientTransform`
  仿射矩阵反解，取不到时默认 90。
- **`lineHeight` 统一是 px**。MasterGo 原始值可能是 `{unit:'AUTO'}` 或百分比，
  插件优先读画布实际渲染值 `lineHeightByPx`，取不到才按字号换算，还取不到就是 `null`。
- **`alpha` 是 0~1**，颜色本身始终是不带透明度的 `#RRGGBB`。
- **`artboards`** 是顶层画板尺寸。设计画布宽度和设备逻辑宽度不一致时，
  字号会和真机观感对不上——这里把尺寸报出来，怎么处理由使用方决定，插件不做换算。
- **`radii` / `spacing`** 只保留出现 ≥2 次的值，只出现一次的多半不是规范。

## 读什么、不读什么

| 类别 | 来源 | 说明 |
|---|---|---|
| 颜色 | `mg.getLocalPaintStyles()` | 纯色填充。多层填充只取最上层并给出提示 |
| 渐变 | 同上 | 线性渐变原样导出；径向/角度渐变按线性近似，会提示 |
| 文字 | `mg.getLocalTextStyles()` | 字号、行高、字间距、字重 |
| 阴影 | `mg.getLocalEffectStyles()` | 投影 / 内阴影 |
| 画布用量 | 遍历页面节点树 | 实际用到的填充/描边色、文字分段样式、圆角、间距、画板尺寸 |

**不处理**：图片填充、切图资源、图层位置和布局。
位置/布局属于「设计稿转代码」的范畴，不是 token 管线该干的事。

## 容错

设计文件动辄几千个图层，总有几个读不了（历史遗留样式、宿主 getter 在特殊节点类型上抛异常）。
插件按**单个样式 / 单个图层**粒度兜异常：坏的跳过并记一条 warning，好的照常导出。
不会因为一个坏节点丢掉整次采集结果。

采集真的整体失败时，界面会展示完整错误堆栈（构建产物没压缩，行号能对到源码）。

---

## 对设计侧的要求

插件能导出多少，取决于设计稿建了多少。要让这条链路真正跑起来：

1. **给样式起名字**：颜色、文字建成"样式"，别直接填色。
   用 `/` 分层命名（`颜色/文字/主要`），别用 `1` `2` `矩形 3` 这种默认名——
   那样导出到代码里就是 `_1`、`_2`，谁都不知道是什么。
2. **行高填具体数值**，别用「自动」。自动行高在不同字体下渲染不同，代码侧拿不到确定值。
3. **全项目画板同宽**，且开工前确认过和目标设备的逻辑分辨率一致。
   对齐了，设计稿标多少代码写多少，全程不用换算。
4. **圆角/间距收敛到有限档位**（如 `4 / 8 / 12 / 16 / 24`），值越集中统计出的规范越可信。

前两条不满足的话，这个插件基本用不上——开发还是得手抄。

设计稿已经画完、没建样式怎么办：`usage` 字段里有按出现次数排序的实际用量清单，
照着补建样式即可，不用重画。

---

## MasterGo 插件开发的几个坑

踩过的，记下来省得别人再踩：

**1. 通信不用 `pluginMessage` 包装（和 Figma 不一样）**

```js
// UI → 沙箱
parent.postMessage(data, '*');            // ✅ 裸对象
parent.postMessage({pluginMessage: data}, '*');  // ❌ Figma 写法，沙箱侧 data.type 恒为 undefined

// 沙箱 → UI
window.onmessage = e => { const msg = e.data; };            // ✅
window.onmessage = e => { const msg = e.data.pluginMessage; }; // ❌
```

包错了不会报错，消息静默丢失，界面永远停在加载状态。

**2. `currentPage` 挂在 `mg.document` 上，不在 `mg` 上**

```js
mg.document.currentPage.children   // ✅
mg.currentPage.children            // ❌ undefined，遍历直接空转
```

**3. 沙箱里没有浏览器 API**

没有 `fetch`、`Blob`、`navigator.clipboard`、`localStorage`。这些只能在 UI iframe 里用。
而 iframe 的 origin 是 `null`，只能请求 `Access-Control-Allow-Origin: *` 的 **https** 接口——
本地 http 服务走不通。所以数据回流只能靠剪贴板或下载。

iframe 里 `navigator.clipboard` 也经常被拒，要准备 `document.execCommand('copy')` 兜底。

**4. `lineHeight` 别直接用**

可能是 `{unit:'AUTO'}` 或 `{unit:'PERCENT', value:150}`。优先读 `lineHeightByPx`
（画布上以 px 为单位的实际行高）。

**5. 上传即快照**

见上面「加载到 MasterGo」那节。

**6. 类型支持**

```bash
npm i -D @mastergo/plugin-typings
```

`tsconfig.json` 的 `compilerOptions.typeRoots` 要加 `./node_modules/@mastergo`。
注意 typings 已经声明了全局 `mg` 和 `__html__`，别再 `declare` 一遍，会报重复声明。

---

## 工程结构

```
manifest.json      插件声明（name / id / api / main / ui）
build.js           esbuild 打包 src/code.ts → main.js，拷贝 ui.html 并注入构建时间戳
src/code.ts        沙箱主线程：读样式库 + 遍历画布 → 归一化 → postMessage 给 UI
src/ui.html        iframe：预览面板 + 复制/下载（浏览器 API 只能在这一侧用）
main.js / ui.html  构建产物，已在 .gitignore 里
```

## 参考

- [MasterGo 开发者平台](https://developers.mastergo.com/)
- [API Reference](https://developers.mastergo.com/apis/)
- [@mastergo/plugin-typings](https://github.com/mastergo-design/plugin-typings)

---

<sub>
关键词：AI 读 UI · AI 写 UI · AI 辅助写 UI · 设计稿转代码 · Design to Code · D2C ·
MasterGo 插件 · Design Token 同步 · 设计令牌 · UI 自动化 ·
AI coding assistant · Claude Code · Cursor
</sub>
