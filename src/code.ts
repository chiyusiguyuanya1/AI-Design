/**
 * MasterGo 插件沙箱主线程：采集样式库 → 归一化成 design-tokens.json → 交给 UI 输出。
 *
 * 沙箱里没有浏览器 API（没有 fetch / clipboard / Blob），所以这里只负责采集，
 * 复制到剪贴板和下载文件都在 ui.html 里做。
 */

/// <reference types="@mastergo/plugin-typings" />

/**
 * 官方 typings 已经声明了全局 `mg` / `__html__`，这里不再重复 declare。
 * 但采集逻辑要对 typings 里没覆盖到的字段做特性探测（如 lineHeightByPx、
 * 团队库分支、旧版本缺失的方法），所以统一走这个宽松别名，避免为了绕类型
 * 而写一堆 as any。
 */
const api: any = mg;

/* ------------------------------------------------------------------ 类型 */

interface ColorToken {
  name: string;
  path: string[];
  value: string; // #RRGGBB
  alpha: number; // 0..1
  description?: string;
}

interface GradientStop {
  color: string;
  alpha: number;
  position: number; // 0..1
}

interface GradientToken {
  name: string;
  path: string[];
  type: 'linear' | 'radial' | 'angular' | 'diamond';
  angle: number; // 度，0 = 从左到右，90 = 从上到下
  stops: GradientStop[];
  description?: string;
}

interface TypographyToken {
  name: string;
  path: string[];
  fontFamily: string;
  fontStyle: string;
  fontWeight: number | null;
  fontSize: number;
  lineHeight: number | null; // px，取不到就是 null
  letterSpacing: number; // px
  textCase?: string;
  textDecoration?: string;
  description?: string;
}

interface ShadowLayer {
  type: string;
  color: string;
  alpha: number;
  x: number;
  y: number;
  blur: number;
  spread: number;
}

interface ShadowToken {
  name: string;
  path: string[];
  layers: ShadowLayer[];
  description?: string;
}

interface NumericSample {
  value: number;
  count: number;
}

/** 画布上实际用到的颜色（不一定在样式库里） */
interface UsedColor {
  color: string;
  alpha: number;
  count: number;
}

/**
 * 画板尺寸。设计稿的画布宽度和设备的逻辑像素宽度往往不是一回事
 * （设计稿标 22px，平板上 14dp 才是一样大），代码侧要按这个比例换算，
 * 所以必须把设计基准宽度报出来。
 */
interface Artboard {
  width: number;
  height: number;
  count: number;
}

/** 画布上实际用到的文字规格 */
interface UsedText {
  fontSize: number;
  lineHeight: number | null;
  fontWeight: number | null;
  fontFamily: string;
  count: number;
}

interface TokenBundle {
  schema: 'design-tokens/v2';
  source: {
    fileName: string;
    documentId: string;
    scope: string;
    exportedAt: string;
  };
  colors: ColorToken[];
  gradients: GradientToken[];
  typography: TypographyToken[];
  shadows: ShadowToken[];
  radii: NumericSample[];
  spacing: NumericSample[];
  /** 画布实际用量。样式库为空时，这是唯一能反推设计规范的依据 */
  usage: {
    scannedNodes: number;
    /** 顶层画板尺寸，用来确定设计基准宽度（代码侧按它换算字号/间距） */
    artboards: Artboard[];
    colors: UsedColor[];
    typography: UsedText[];
  };
  warnings: string[];
}

/* -------------------------------------------------------------- 工具函数 */

const warnings: string[] = [];

function warn(msg: string) {
  if (warnings.indexOf(msg) === -1) warnings.push(msg);
}

/** MasterGo 的 r/g/b 是 0..1 浮点，转成 #RRGGBB */
function toHex(color: { r: number; g: number; b: number } | undefined): string {
  if (!color) return '#000000';
  const ch = (v: number) => {
    const n = Math.round(Math.max(0, Math.min(1, v)) * 255);
    return (n < 16 ? '0' : '') + n.toString(16);
  };
  return ('#' + ch(color.r) + ch(color.g) + ch(color.b)).toUpperCase();
}

/** 样式名里的 "/" 是命名空间分隔符：`文字/主要/默认` → ['文字','主要','默认'] */
function splitPath(name: string): string[] {
  return String(name || '')
    .split('/')
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * gradientTransform 是 2x3 仿射矩阵，从中反解出渐变方向角。
 * 约定：0° = 从左到右，90° = 从上到下（顺时针）。
 * 拿不到矩阵时退回 90（从上到下），这是设计稿里最常见的方向。
 */
function gradientAngle(transform: number[][] | undefined): number {
  if (!transform || !transform[0] || !transform[1]) return 90;
  const a = transform[0][0];
  const b = transform[1][0];
  if (typeof a !== 'number' || typeof b !== 'number') return 90;
  const deg = (Math.atan2(b, a) * 180) / Math.PI;
  return Math.round(((deg % 360) + 360) % 360);
}

const GRADIENT_TYPE_MAP: { [k: string]: GradientToken['type'] } = {
  GRADIENT_LINEAR: 'linear',
  GRADIENT_RADIAL: 'radial',
  GRADIENT_ANGULAR: 'angular',
  GRADIENT_DIAMOND: 'diamond',
};

/** 字重：MasterGo 的 fontName.style 是 'Regular' / 'Medium' / '常规体' 这类字符串 */
function weightFromStyle(style: string): number | null {
  const s = String(style || '').toLowerCase();
  const table: Array<[string, number]> = [
    ['thin', 100],
    ['extralight', 200],
    ['ultralight', 200],
    ['light', 300],
    ['regular', 400],
    ['normal', 400],
    ['medium', 500],
    ['semibold', 600],
    ['demibold', 600],
    ['extrabold', 800],
    ['ultrabold', 800],
    ['bold', 700],
    ['black', 900],
    ['heavy', 900],
  ];
  // 先匹配长词，避免 'extrabold' 被 'bold' 抢走
  const sorted = table.slice().sort((x, y) => y[0].length - x[0].length);
  for (let i = 0; i < sorted.length; i++) {
    if (s.indexOf(sorted[i][0]) !== -1) return sorted[i][1];
  }
  const zh: { [k: string]: number } = {
    细体: 300,
    常规体: 400,
    中黑体: 500,
    中粗体: 600,
    粗体: 700,
    特粗体: 800,
  };
  const keys = Object.keys(zh);
  for (let i = 0; i < keys.length; i++) {
    if (s.indexOf(keys[i].toLowerCase()) !== -1) return zh[keys[i]];
  }
  return null;
}

/**
 * 行高统一成 px。
 * lineHeight 可能是 {unit:'AUTO'} 或 {unit:'PERCENT', value:150}，直接用会得到错的值，
 * 所以优先读画布实际渲染的 lineHeightByPx。
 */
function lineHeightPx(style: any): number | null {
  if (typeof style.lineHeightByPx === 'number' && style.lineHeightByPx > 0) {
    return round2(style.lineHeightByPx);
  }
  const lh = style.lineHeight;
  if (!lh) return null;
  if (lh.unit === 'PIXELS' && typeof lh.value === 'number') return round2(lh.value);
  if (lh.unit === 'PERCENT' && typeof lh.value === 'number' && typeof style.fontSize === 'number') {
    return round2((style.fontSize * lh.value) / 100);
  }
  if (lh.unit === 'AUTO') {
    warn(`文字样式「${style.name}」用的是自动行高，代码侧会退回 undefined 由系统决定`);
  }
  return null;
}

function letterSpacingPx(style: any): number {
  const ls = style.letterSpacing;
  if (!ls) return 0;
  if (typeof ls === 'number') return round2(ls);
  if (ls.unit === 'PIXELS' && typeof ls.value === 'number') return round2(ls.value);
  if (ls.unit === 'PERCENT' && typeof ls.value === 'number' && typeof style.fontSize === 'number') {
    return round2((style.fontSize * ls.value) / 100);
  }
  return 0;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/* ------------------------------------------------------------ 样式库采集 */

function collectPaintStyles(): { colors: ColorToken[]; gradients: GradientToken[] } {
  const colors: ColorToken[] = [];
  const gradients: GradientToken[] = [];

  let styles: any[] = [];
  try {
    styles = api.getLocalPaintStyles ? api.getLocalPaintStyles() || [] : [];
  } catch (e) {
    warn('读取颜色样式失败：' + String(e));
    return { colors, gradients };
  }

  for (let i = 0; i < styles.length; i++) {
    // 单个样式的数据不合预期时只跳过它，不要让整次采集失败——
    // 设计稿里总有几个奇怪的历史样式，为了它们丢掉全部结果不划算
    try {
      collectOnePaintStyle(styles[i], colors, gradients);
    } catch (e: any) {
      warn(`颜色样式「${(styles[i] && styles[i].name) || i}」解析失败，已跳过：${(e && e.message) || e}`);
    }
  }

  return { colors, gradients };
}

function collectOnePaintStyle(style: any, colors: ColorToken[], gradients: GradientToken[]) {
  if (!style) return;

  const paints: any[] = style.paints || [];
  // 一个样式可能叠了多层填充，只取最上面那层可见的——代码侧没有多层填充的概念
  const visible = paints.filter((p) => p && p.visible !== false);
  if (!visible.length) {
    warn(`颜色样式「${style.name}」没有可见填充，已跳过`);
    return;
  }
  if (visible.length > 1) {
    warn(`颜色样式「${style.name}」有 ${visible.length} 层填充，只导出了最上层`);
  }
  const paint = visible[visible.length - 1];
  const base = {
    name: String(style.name || ''),
    path: splitPath(style.name),
    description: style.description || undefined,
  };

  if (paint.type === 'SOLID') {
    colors.push({
      ...base,
      value: toHex(paint.color),
      alpha: typeof paint.opacity === 'number' ? round2(paint.opacity) : 1,
    });
  } else if (GRADIENT_TYPE_MAP[paint.type]) {
    const rawStops: any[] = paint.gradientStops || [];
    const stops: GradientStop[] = [];
    for (let i = 0; i < rawStops.length; i++) {
      const s = rawStops[i];
      if (!s) continue;
      stops.push({
        color: toHex(s.color),
        alpha: s.color && typeof s.color.a === 'number' ? round2(s.color.a) : 1,
        position: round2(typeof s.position === 'number' ? s.position : 0),
      });
    }
    if (!stops.length) {
      warn(`渐变样式「${style.name}」没有色标，已跳过`);
      return;
    }
    gradients.push({
      ...base,
      type: GRADIENT_TYPE_MAP[paint.type],
      angle: gradientAngle(paint.gradientTransform),
      stops,
    });
  } else if (paint.type === 'IMAGE') {
    warn(`颜色样式「${style.name}」是图片填充，token 管线不处理，请走切图导出`);
  } else {
    warn(`颜色样式「${style.name}」的填充类型 ${paint.type} 暂不支持`);
  }
}

function collectTextStyles(): TypographyToken[] {
  let styles: any[] = [];
  try {
    styles = api.getLocalTextStyles ? api.getLocalTextStyles() || [] : [];
  } catch (e) {
    warn('读取文字样式失败：' + String(e));
    return [];
  }

  const out: TypographyToken[] = [];
  for (let i = 0; i < styles.length; i++) {
    try {
      collectOneTextStyle(styles[i], out);
    } catch (e: any) {
      warn(`文字样式「${(styles[i] && styles[i].name) || i}」解析失败，已跳过：${(e && e.message) || e}`);
    }
  }
  return out;
}

function collectOneTextStyle(s: any, out: TypographyToken[]) {
  if (!s) return;
  if (typeof s.fontSize !== 'number') {
    warn(`文字样式「${s.name}」没有 fontSize，已跳过`);
    return;
  }
  const fontName = s.fontName || {};
  out.push({
    name: String(s.name || ''),
    path: splitPath(s.name),
    fontFamily: String(fontName.family || ''),
    fontStyle: String(fontName.style || ''),
    fontWeight: weightFromStyle(fontName.style),
    fontSize: round2(s.fontSize),
    lineHeight: lineHeightPx(s),
    letterSpacing: letterSpacingPx(s),
    textCase: s.textCase || undefined,
    textDecoration: s.textDecoration || undefined,
    description: s.description || undefined,
  });
}

function collectEffectStyles(): ShadowToken[] {
  let styles: any[] = [];
  try {
    styles = api.getLocalEffectStyles ? api.getLocalEffectStyles() || [] : [];
  } catch (e) {
    warn('读取效果样式失败：' + String(e));
    return [];
  }

  const out: ShadowToken[] = [];
  for (let i = 0; i < styles.length; i++) {
    const s = styles[i];
    const layers: ShadowLayer[] = [];
    const effects: any[] = s.effects || [];
    for (let j = 0; j < effects.length; j++) {
      const e = effects[j];
      if (!e || e.visible === false) continue;
      if (e.type !== 'DROP_SHADOW' && e.type !== 'INNER_SHADOW') {
        warn(`效果样式「${s.name}」含 ${e.type}，RN 不支持模糊类效果，已跳过该层`);
        continue;
      }
      layers.push({
        type: e.type,
        color: toHex(e.color),
        alpha: e.color && typeof e.color.a === 'number' ? round2(e.color.a) : 1,
        x: round2((e.offset && e.offset.x) || 0),
        y: round2((e.offset && e.offset.y) || 0),
        blur: round2(e.radius || 0),
        spread: round2(e.spread || 0),
      });
    }
    if (!layers.length) continue;
    if (layers.length > 1) {
      warn(`效果样式「${s.name}」有多层阴影，RN 只能渲染一层，代码里取第一层`);
    }
    out.push({
      name: String(s.name || ''),
      path: splitPath(s.name),
      layers,
      description: s.description || undefined,
    });
  }
  return out;
}

/* ------------------------------------------------------ 画布实际用量扫描 */

/**
 * `currentPage` 挂在 DocumentNode 上，不是插件 API 根对象上。
 * 早期版本写成 mg.currentPage，拿到 undefined，整个遍历都没跑起来。
 */
function getPage(): any {
  const doc = api.document;
  if (doc && doc.currentPage) return doc.currentPage;
  if (api.currentPage) return api.currentPage; // 万一以后官方补上了根级别名
  return null;
}

/**
 * 扫画布统计「实际用了什么」。
 *
 * 这一步不是可有可无的补充——很多设计稿压根没建样式库（颜色靠散填、文字靠手调），
 * 这时候样式库读出来是空的，只能从画布用量反推设计规范。
 * 出现次数就是判断依据：出现 47 次的色是规范，出现 1 次的多半是谁随手调的。
 */
function scanCanvas(scope: 'selection' | 'page'): {
  radii: NumericSample[];
  spacing: NumericSample[];
  usedColors: UsedColor[];
  usedText: UsedText[];
  artboards: Artboard[];
  scannedNodes: number;
} {
  const empty = {
    radii: [],
    spacing: [],
    usedColors: [],
    usedText: [],
    artboards: [],
    scannedNodes: 0,
  };

  let roots: any[] = [];
  try {
    const page = getPage();
    if (!page) {
      warn('拿不到当前页面（mg.document.currentPage 为空），画布采样跳过');
      return empty;
    }
    if (scope === 'selection' && page.selection && page.selection.length) {
      roots = page.selection.slice();
    } else if (page.children && page.children.length) {
      roots = page.children.slice();
    } else {
      warn('当前页面没有图层');
      return empty;
    }
  } catch (e) {
    warn('遍历画布失败：' + String(e));
    return empty;
  }

  const radiusCount: { [k: string]: number } = {};
  const spacingCount: { [k: string]: number } = {};
  const colorCount: { [k: string]: { color: string; alpha: number; count: number } } = {};
  const textCount: { [k: string]: UsedText } = {};

  const bumpNum = (bag: { [k: string]: number }, v: any) => {
    if (typeof v !== 'number' || !isFinite(v) || v <= 0) return;
    const key = String(round2(v));
    bag[key] = (bag[key] || 0) + 1;
  };

  const bumpColor = (paints: any) => {
    if (!paints || !paints.length) return;
    for (let i = 0; i < paints.length; i++) {
      const p = paints[i];
      if (!p || p.visible === false || p.type !== 'SOLID') continue;
      const hex = toHex(p.color);
      const alpha = typeof p.opacity === 'number' ? round2(p.opacity) : 1;
      const key = hex + '@' + alpha;
      if (!colorCount[key]) colorCount[key] = { color: hex, alpha, count: 0 };
      colorCount[key].count++;
    }
  };

  const bumpText = (node: any) => {
    // 一个文本图层可能有多段样式，textStyles 数组里每段一条
    const segs: any[] = node.textStyles || [];
    for (let i = 0; i < segs.length; i++) {
      const st = segs[i] && segs[i].textStyle;
      if (!st || typeof st.fontSize !== 'number') continue;
      const fontName = st.fontName || {};
      const lh =
        typeof st.lineHeightByPx === 'number' && st.lineHeightByPx > 0
          ? round2(st.lineHeightByPx)
          : null;
      const weight =
        typeof st.fontWeight === 'number' ? st.fontWeight : weightFromStyle(fontName.style);
      const entry: UsedText = {
        fontSize: round2(st.fontSize),
        lineHeight: lh,
        fontWeight: weight,
        fontFamily: String(fontName.family || ''),
        count: 0,
      };
      const key = [entry.fontSize, entry.lineHeight, entry.fontWeight, entry.fontFamily].join('|');
      if (!textCount[key]) textCount[key] = entry;
      textCount[key].count++;
      bumpColor(segs[i].fills);
    }
  };

  let visited = 0;
  const LIMIT = 30000; // 大文件保护，防止插件卡死

  let nodeErrors = 0;

  const walk = (node: any) => {
    if (!node || visited > LIMIT) return;
    visited++;

    // 3000+ 图层里什么类型都有，单个节点读属性抛异常不该中断整棵树的遍历
    try {
      readNode(node);
    } catch (e: any) {
      nodeErrors++;
      if (nodeErrors === 1) {
        warn(`遍历图层时有节点读取失败（如「${node.name || node.id}」：${(e && e.message) || e}），已跳过`);
      }
    }

    const children = node.children;
    if (children && children.length) {
      for (let i = 0; i < children.length; i++) walk(children[i]);
    }
  };

  const readNode = (node: any) => {
    bumpNum(radiusCount, node.cornerRadius);
    // 四角不同时 cornerRadius 是 mixed（symbol），读单角字段
    bumpNum(radiusCount, node.topLeftRadius);
    bumpNum(radiusCount, node.topRightRadius);
    bumpNum(radiusCount, node.bottomLeftRadius);
    bumpNum(radiusCount, node.bottomRightRadius);

    bumpNum(spacingCount, node.itemSpacing);
    bumpNum(spacingCount, node.paddingLeft);
    bumpNum(spacingCount, node.paddingRight);
    bumpNum(spacingCount, node.paddingTop);
    bumpNum(spacingCount, node.paddingBottom);

    bumpColor(node.fills);
    bumpColor(node.strokes);
    if (node.type === 'TEXT') bumpText(node);
  };

  for (let i = 0; i < roots.length; i++) walk(roots[i]);
  if (nodeErrors > 1) {
    warn(`共有 ${nodeErrors} 个图层读取失败，已跳过；统计结果可能略有缺失`);
  }
  if (visited > LIMIT) {
    warn(`图层过多，只采样了前 ${LIMIT} 个节点，统计结果可能不全`);
  }

  // 顶层画板尺寸：按「宽x高」聚合计数，出现最多的那个就是设计基准
  const boardCount: { [k: string]: Artboard } = {};
  for (let i = 0; i < roots.length; i++) {
    const n = roots[i];
    if (!n || typeof n.width !== 'number' || typeof n.height !== 'number') continue;
    if (n.width < 200 || n.height < 200) continue; // 太小的不是画板
    const w = Math.round(n.width);
    const h = Math.round(n.height);
    const key = w + 'x' + h;
    if (!boardCount[key]) boardCount[key] = { width: w, height: h, count: 0 };
    boardCount[key].count++;
  }
  const artboards = Object.keys(boardCount)
    .map((k) => boardCount[k])
    .sort((a, b) => b.count - a.count)
    .slice(0, 8);

  const toSorted = (bag: { [k: string]: number }): NumericSample[] =>
    Object.keys(bag)
      .map((k) => ({ value: Number(k), count: bag[k] }))
      .filter((s) => s.count >= 2) // 只出现一次的多半是随手拉的，不算规范
      .sort((a, b) => b.count - a.count)
      .slice(0, 24)
      .sort((a, b) => a.value - b.value);

  const usedColors = Object.keys(colorCount)
    .map((k) => colorCount[k])
    .sort((a, b) => b.count - a.count)
    .slice(0, 60);

  const usedText = Object.keys(textCount)
    .map((k) => textCount[k])
    .sort((a, b) => b.count - a.count || b.fontSize - a.fontSize)
    .slice(0, 40);

  return {
    radii: toSorted(radiusCount),
    spacing: toSorted(spacingCount),
    usedColors,
    usedText,
    artboards,
    scannedNodes: visited,
  };
}

/* ------------------------------------------------------------------ 主流程 */

function buildBundle(scope: 'selection' | 'page'): TokenBundle {
  warnings.length = 0;

  const paint = collectPaintStyles();
  const typography = collectTextStyles();
  const shadows = collectEffectStyles();
  const canvas = scanCanvas(scope);

  if (!paint.colors.length) {
    warn(
      `样式库里一个「纯色」颜色样式都没有，但画布上实际用了 ${canvas.usedColors.length} 种颜色。` +
        '说明设计稿是散着填色的，没建颜色样式库——下面的「画布用色」就是按出现次数排的实际用量。'
    );
  }
  if (!typography.length) {
    warn(
      `样式库里一个文字样式都没有，但画布上实际用了 ${canvas.usedText.length} 种文字规格。` +
        '同上，参考下面的「画布字号」。'
    );
  }

  let fileName = '';
  let documentId = '';
  try {
    fileName = (api.document && api.document.name) || '';
    documentId = (api.document && api.document.id) || '';
  } catch (e) {
    /* 拿不到就算了，不影响导出 */
  }

  return {
    schema: 'design-tokens/v2',
    source: {
      fileName,
      documentId,
      scope,
      exportedAt: new Date().toISOString(),
    },
    colors: paint.colors,
    gradients: paint.gradients,
    typography,
    shadows,
    radii: canvas.radii,
    spacing: canvas.spacing,
    usage: {
      scannedNodes: canvas.scannedNodes,
      artboards: canvas.artboards,
      colors: canvas.usedColors,
      typography: canvas.usedText,
    },
    warnings: warnings.slice(),
  };
}

function run(scope: 'selection' | 'page') {
  try {
    const bundle = buildBundle(scope);
    api.ui.postMessage({ type: 'tokens', payload: bundle });
  } catch (e: any) {
    // 带上堆栈：main.js 没压缩，行号能直接对到源码，省一轮来回猜
    api.ui.postMessage({
      type: 'error',
      message: (e && e.message) || String(e),
      stack: (e && e.stack) || '',
    });
  }
}

api.showUI(__html__, { width: 460, height: 620 });

api.ui.onmessage = (msg: any) => {
  if (!msg) return;
  switch (msg.type) {
    case 'ready':
    case 'rescan':
      run(msg.scope === 'selection' ? 'selection' : 'page');
      break;
    case 'notify':
      api.notify(msg.message);
      break;
    case 'close':
      api.closePlugin();
      break;
  }
};
