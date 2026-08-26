/**
 * 把 src/code.ts 打成沙箱可加载的 main.js，并把 src/ui.html 拷到根目录。
 * MasterGo 客户端上传 manifest.json 时按相对路径读取同级的 main.js / ui.html。
 */
const esbuild = require('esbuild');
const fs = require('fs');
const path = require('path');

const root = __dirname;
const watch = process.argv.includes('--watch');

/**
 * 拷 ui.html 时打一个构建标记进去。
 * MasterGo 有时会缓存旧的插件产物，界面上能看到这个时间戳，就不用靠猜判断
 * 「到底加载的是不是我刚构建的版本」。
 */
function buildId() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `build ${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

function copyUi() {
  const id = buildId();
  const src = fs.readFileSync(path.join(root, 'src', 'ui.html'), 'utf8');
  fs.writeFileSync(path.join(root, 'ui.html'), src.replace('__BUILD_ID__', id), 'utf8');
  console.log(`[build] ui.html 已更新（${id}）`);
}

const options = {
  entryPoints: [path.join(root, 'src', 'code.ts')],
  bundle: true,
  outfile: path.join(root, 'main.js'),
  target: 'es2018',
  format: 'iife',
  // 沙箱里没有 process / require，任何 node 内置都不能进包
  platform: 'neutral',
  logLevel: 'info',
};

(async () => {
  if (watch) {
    const ctx = await esbuild.context({
      ...options,
      plugins: [
        {
          name: 'copy-ui',
          setup(build) {
            build.onEnd(copyUi);
          },
        },
      ],
    });
    await ctx.watch();
    console.log('[build] watch 中，改完 src/ 直接在 MasterGo 里重开插件即可');
  } else {
    await esbuild.build(options);
    copyUi();
    console.log('[build] 完成 → main.js + ui.html');
  }
})();
