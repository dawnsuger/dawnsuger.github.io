# 五子棋 · 人机对战

零依赖网页版五子棋小游戏，双击 `index.html` 即可在浏览器中游玩，无需安装依赖或启动服务器。

## 玩法

- 15×15 棋盘，无禁手，横、竖、斜任一方向先连成五子及以上者获胜，棋盘落满则和棋。
- 默认执黑先手，点击交叉点落子；鼠标悬停显示落子预览。
- 可在「对局设置」中切换难度（简单 / 普通 / 困难）、执黑或执白、开关音效。
- 支持悔棋（一次回退到玩家回合）、走法提示、坐标棋谱（如 `H8`）、双方计时、五连高亮。
- AI 在 Blob Web Worker 中运行，不支持 Worker 时自动降级为主线程计算。

## 测试

```bash
node --test tests/engine.test.mjs
```

## 文件

- `index.html` / `style.css`：页面与样式
- `src/engine.js`：自包含的规则与 AI 引擎（棋型评分 + 战术必杀/封堵 + Alpha-Beta 搜索）
- `src/game.js`：界面交互、Worker 调度、棋谱与计时
- `src/audio.js`：Web Audio 合成音效
- `tests/engine.test.mjs`：规则与 AI 单元测试
