/* 五子棋人机对战 · 界面与对局控制 */
(function () {
  'use strict';

  const E = GomokuEngine();
  const audio = GomokuAudio();

  const MARGIN = 5.5; // 棋盘外边距（百分比）
  const SPAN = 89;    // 15 条线覆盖的跨度（百分比）
  const STEP = SPAN / (E.SIZE - 1);
  const COL_LETTERS = 'ABCDEFGHIJKLMNO';

  const el = {
    board: document.getElementById('board'),
    canvas: document.getElementById('board-canvas'),
    stones: document.getElementById('stones'),
    markers: document.getElementById('markers'),
    status: document.getElementById('status'),
    level: document.getElementById('level'),
    side: document.getElementById('side'),
    sound: document.getElementById('sound'),
    btnUndo: document.getElementById('btn-undo'),
    btnHint: document.getElementById('btn-hint'),
    btnRestart: document.getElementById('btn-restart'),
    moves: document.getElementById('moves'),
    moveCount: document.getElementById('move-count'),
    engineInfo: document.getElementById('engine-info'),
    blackLabel: document.getElementById('black-label'),
    whiteLabel: document.getElementById('white-label'),
    blackTime: document.getElementById('black-time'),
    whiteTime: document.getElementById('white-time'),
    blackThink: document.getElementById('black-think'),
    whiteThink: document.getElementById('white-think'),
    blackBar: document.querySelector('.black-bar'),
    whiteBar: document.querySelector('.white-bar'),
  };

  const state = {
    board: E.emptyBoard(),
    turn: E.BLACK,
    playerSide: E.BLACK,
    level: 'normal',
    history: [],
    lastMove: -1,
    winLine: [],
    hint: -1,
    thinking: false,
    gameOver: false,
    result: null,
    times: { 1: 0, 2: 0 },
    turnStart: performance.now(),
    aiToken: 0,
  };

  // ---- Worker 调度（从引擎函数源码生成 Blob Worker，兼容 file:// 直接打开） ----
  const WORKER_BODY = [
    'var engine = GomokuEngine();',
    'self.onmessage = function (e) {',
    '  var d = e.data;',
    '  var result = engine.searchBestMove(d.board, d.player, d.level);',
    '  self.postMessage({ token: d.token, result: result });',
    '};',
  ].join('\n');

  let worker = null;
  let workerUrl = null;
  let nextToken = 1;
  const pending = new Map();

  function destroyWorker() {
    if (worker) {
      worker.terminate();
      worker = null;
    }
    if (workerUrl) {
      URL.revokeObjectURL(workerUrl);
      workerUrl = null;
    }
  }

  function runOnMainThread(token, item) {
    setTimeout(function () {
      if (!pending.has(token)) return;
      pending.delete(token);
      const result = E.searchBestMove(item.board, item.player, item.level);
      item.callback(result);
    }, 30);
  }

  function getWorker() {
    if (worker) return worker;
    try {
      const source = GomokuEngine.toString() + '\n' + WORKER_BODY;
      const blob = new Blob([source], { type: 'text/javascript' });
      workerUrl = URL.createObjectURL(blob);
      worker = new Worker(workerUrl);
      worker.onmessage = function (e) {
        const token = e.data.token;
        const item = pending.get(token);
        if (!item) return;
        pending.delete(token);
        item.callback(e.data.result);
      };
      worker.onerror = function (err) {
        console.warn('Web Worker 不可用，改用主线程计算', err);
        destroyWorker();
        const items = Array.from(pending.entries());
        pending.clear();
        items.forEach(function (entry) { runOnMainThread(entry[0], entry[1]); });
      };
      return worker;
    } catch (err) {
      console.warn('Web Worker 创建失败，改用主线程计算', err);
      destroyWorker();
      return null;
    }
  }

  function requestSearch(board, player, level, callback) {
    const token = nextToken++;
    const item = { board: board, player: player, level: level, callback: callback };
    pending.set(token, item);
    const w = getWorker();
    if (w) w.postMessage({ token: token, board: board, player: player, level: level });
    else runOnMainThread(token, item);
    return token;
  }

  function cancelSearch() {
    pending.clear();
    destroyWorker();
    state.aiToken++;
  }

  function coordOf(index) {
    const r = Math.floor(index / E.SIZE);
    const c = index % E.SIZE;
    return COL_LETTERS[c] + (E.SIZE - r);
  }

  function posPct(index) {
    const r = Math.floor(index / E.SIZE);
    const c = index % E.SIZE;
    return { left: MARGIN + c * STEP, top: MARGIN + r * STEP };
  }

  // ---- 棋盘绘制 ----
  function drawBoard() {
    const rect = el.board.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    el.canvas.width = Math.round(rect.width * dpr);
    el.canvas.height = Math.round(rect.height * dpr);
    const ctx = el.canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, rect.width, rect.height);

    const stepPx = rect.width * STEP / 100;
    const X = function (c) { return rect.width * (MARGIN + c * STEP) / 100; };
    const Y = function (r) { return rect.height * (MARGIN + r * STEP) / 100; };

    ctx.strokeStyle = '#8a6135';
    ctx.lineWidth = 1.2;
    for (let r = 0; r < E.SIZE; r++) {
      ctx.beginPath();
      ctx.moveTo(X(0), Y(r));
      ctx.lineTo(X(E.SIZE - 1), Y(r));
      ctx.stroke();
    }
    for (let c = 0; c < E.SIZE; c++) {
      ctx.beginPath();
      ctx.moveTo(X(c), Y(0));
      ctx.lineTo(X(c), Y(E.SIZE - 1));
      ctx.stroke();
    }

    // 外框加粗
    ctx.lineWidth = 2;
    ctx.strokeRect(X(0), Y(0), X(14) - X(0), Y(14) - Y(0));

    // 星位（天元与四角星）
    ctx.fillStyle = '#7d5529';
    [[3, 3], [3, 11], [11, 3], [11, 11], [7, 7]].forEach(function (p) {
      ctx.beginPath();
      ctx.arc(X(p[1]), Y(p[0]), Math.max(3, stepPx * 0.11), 0, Math.PI * 2);
      ctx.fill();
    });

    // 坐标标注
    ctx.fillStyle = '#8a6135bb';
    ctx.font = '600 ' + Math.round(stepPx * 0.42) + 'px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let c = 0; c < E.SIZE; c++) {
      ctx.fillText(COL_LETTERS[c], X(c), Y(14) + stepPx * 0.68);
    }
    for (let r = 0; r < E.SIZE; r++) {
      ctx.fillText(String(E.SIZE - r), X(0) - stepPx * 0.72, Y(r));
    }
  }

  function setPosition(node, index) {
    const p = posPct(index);
    node.style.left = p.left + '%';
    node.style.top = p.top + '%';
  }

  function makeStone(player, index, extraClass) {
    const node = document.createElement('div');
    node.className = 'stone ' + (player === E.BLACK ? 'black' : 'white') + (extraClass ? ' ' + extraClass : '');
    setPosition(node, index);
    return node;
  }

  const ghost = makeStone(E.BLACK, 0, 'ghost');
  ghost.style.display = 'none';

  function renderStones(newIndex) {
    if (newIndex !== undefined) {
      el.stones.appendChild(makeStone(state.board[newIndex], newIndex));
      return;
    }
    el.stones.innerHTML = '';
    for (let i = 0; i < E.CELLS; i++) {
      if (state.board[i] !== E.EMPTY) {
        el.stones.appendChild(makeStone(state.board[i], i));
      }
    }
    el.stones.appendChild(ghost);
  }

  function addMarker(index, cls) {
    const node = document.createElement('div');
    node.className = 'marker ' + cls;
    setPosition(node, index);
    el.markers.appendChild(node);
  }

  function renderMarkers() {
    el.markers.innerHTML = '';
    if (state.lastMove >= 0 && state.board[state.lastMove] !== E.EMPTY) {
      addMarker(state.lastMove, 'last');
    }
    if (state.hint >= 0 && state.board[state.hint] === E.EMPTY) {
      addMarker(state.hint, 'hint');
      el.markers.appendChild(makeStone(state.turn, state.hint, 'hint-ghost'));
    }
    state.winLine.forEach(function (index) { addMarker(index, 'win'); });
  }

  function updateGhost(index) {
    if (state.gameOver || state.thinking || index < 0 || state.board[index] !== E.EMPTY) {
      ghost.style.display = 'none';
      return;
    }
    ghost.className = 'stone ' + (state.turn === E.BLACK ? 'black' : 'white') + ' ghost';
    setPosition(ghost, index);
    ghost.style.display = '';
  }

  function formatClock(ms) {
    const total = Math.floor(ms / 1000);
    const mm = String(Math.floor(total / 60)).padStart(2, '0');
    const ss = String(total % 60).padStart(2, '0');
    return mm + ':' + ss;
  }

  function setInfo(text) {
    el.engineInfo.textContent = text;
  }

  function updateUI() {
    const sideName = function (player) { return player === E.BLACK ? '黑方' : '白方'; };
    const roleName = function (player) { return player === state.playerSide ? '你' : '电脑'; };

    el.status.className = 'status';
    if (state.gameOver) {
      el.status.classList.add('over');
      if (state.result.player === 0) {
        el.status.textContent = '和棋 · 棋盘已满';
      } else {
        el.status.textContent = sideName(state.result.player) + '胜 · 五子连珠';
      }
    } else {
      el.status.classList.add(state.turn === E.BLACK ? 'turn-black' : 'turn-white');
      el.status.textContent = state.thinking
        ? '电脑思考中…'
        : '轮到' + sideName(state.turn) + '（' + roleName(state.turn) + '）';
    }

    el.blackLabel.textContent = roleName(E.BLACK) + ' · 黑方';
    el.whiteLabel.textContent = roleName(E.WHITE) + ' · 白方';
    el.blackBar.classList.toggle('active', !state.gameOver && state.turn === E.BLACK);
    el.whiteBar.classList.toggle('active', !state.gameOver && state.turn === E.WHITE);
    el.blackThink.hidden = !(state.thinking && state.turn === E.BLACK);
    el.whiteThink.hidden = !(state.thinking && state.turn === E.WHITE);
    el.btnUndo.disabled = state.history.length === 0;
    el.btnHint.disabled = state.thinking || state.gameOver;

    const now = performance.now();
    const bTime = state.times[E.BLACK] + (!state.gameOver && state.turn === E.BLACK ? now - state.turnStart : 0);
    const wTime = state.times[E.WHITE] + (!state.gameOver && state.turn === E.WHITE ? now - state.turnStart : 0);
    el.blackTime.textContent = formatClock(bTime);
    el.whiteTime.textContent = formatClock(wTime);

    if (el.moves.dataset.count === String(state.history.length)) return;
    el.moves.dataset.count = String(state.history.length);
    el.moveCount.textContent = state.history.length + ' 步';
    if (state.history.length === 0) {
      el.moves.innerHTML = '<div class="moves-empty">尚未落子</div>';
      return;
    }
    let html = '';
    for (let i = 0; i < state.history.length; i++) {
      const h = state.history[i];
      const round = Math.floor(i / 2) + 1;
      const latest = i === state.history.length - 1 ? ' latest' : '';
      html += '<div class="move-item ' + (h.player === E.BLACK ? 'black' : 'white') + latest + '">'
        + '<span class="num">' + round + '.</span><span class="txt">' + h.notation + '</span></div>';
    }
    el.moves.innerHTML = html;
    el.moves.scrollTop = el.moves.scrollHeight;
  }

  function updateStatus() {
    state.result = E.winnerOf(state.board);
    state.gameOver = state.result !== null;
    state.winLine = state.gameOver && state.result.player !== 0 ? state.result.line : [];
  }

  // ---- 对局流程 ----
  function commitMove(index) {
    const player = state.turn;
    const notation = coordOf(index);
    const now = performance.now();

    state.history.push({
      index: index,
      player: player,
      notation: notation,
      boardBefore: state.board.slice(),
      timesBefore: { 1: state.times[E.BLACK], 2: state.times[E.WHITE] },
    });
    state.times[player] += now - state.turnStart;
    state.turnStart = now;
    state.board[index] = player;
    state.turn = E.other(player);
    state.lastMove = index;
    state.hint = -1;
    state.thinking = false;
    ghost.style.display = 'none';

    audio.playMove();
    renderStones(index);
    updateStatus();
    if (state.gameOver) {
      audio.playEnd(state.result.player === state.playerSide);
    }
    renderMarkers();
    updateUI();

    if (!state.gameOver && state.turn !== state.playerSide) {
      scheduleAi();
    }
  }

  function scheduleAi() {
    cancelSearch();
    state.thinking = true;
    const token = state.aiToken;
    const started = performance.now();
    setInfo('电脑正在思考…');
    updateUI();

    requestSearch(state.board.slice(), state.turn, state.level, function (result) {
      if (token !== state.aiToken || state.gameOver) return;
      state.thinking = false;
      if (result.idx < 0 || state.board[result.idx] !== E.EMPTY) {
        const fallback = E.candidatePoints(state.board)[0];
        if (fallback !== undefined) commitMove(fallback);
        else updateUI();
        return;
      }
      const ms = Math.round(performance.now() - started);
      setInfo('电脑落子 ' + coordOf(result.idx)
        + ' · 深度 ' + result.depth + ' · ' + result.nodes + ' 节点 · ' + ms + ' ms');
      commitMove(result.idx);
    });
  }

  function pointerToIndex(e) {
    const rect = el.board.getBoundingClientRect();
    const xPct = (e.clientX - rect.left) / rect.width * 100;
    const yPct = (e.clientY - rect.top) / rect.height * 100;
    const c = Math.round((xPct - MARGIN) / STEP);
    const r = Math.round((yPct - MARGIN) / STEP);
    if (!E.inBoard(r, c)) return -1;
    if (Math.abs(xPct - (MARGIN + c * STEP)) > STEP * 0.55
      || Math.abs(yPct - (MARGIN + r * STEP)) > STEP * 0.55) return -1;
    return E.idx(r, c);
  }

  el.board.addEventListener('click', function (e) {
    audio.unlock();
    if (state.gameOver || state.thinking) return;
    const index = pointerToIndex(e);
    if (index >= 0 && state.board[index] === E.EMPTY) commitMove(index);
  });

  el.board.addEventListener('mousemove', function (e) {
    updateGhost(pointerToIndex(e));
  });
  el.board.addEventListener('mouseleave', function () {
    ghost.style.display = 'none';
  });

  function undo() {
    cancelSearch();
    if (state.history.length === 0) return;
    let steps = 0;
    while (state.history.length > 0) {
      const last = state.history.pop();
      state.board = last.boardBefore;
      state.turn = last.player;
      state.times = last.timesBefore;
      steps++;
      if (state.turn === state.playerSide) break;
    }
    state.turnStart = performance.now();
    state.lastMove = state.history.length ? state.history[state.history.length - 1].index : -1;
    state.hint = -1;
    state.thinking = false;
    updateStatus();
    renderStones();
    renderMarkers();
    updateUI();
    ghost.style.display = 'none';
    setInfo('已悔棋 ' + steps + ' 步');
  }

  function requestHint() {
    if (state.thinking || state.gameOver) return;
    cancelSearch();
    const token = state.aiToken;
    setInfo('正在计算提示…');
    requestSearch(state.board.slice(), state.turn, state.level, function (result) {
      if (token !== state.aiToken || state.gameOver || result.idx < 0) return;
      state.hint = result.idx;
      setInfo('建议落子：' + coordOf(result.idx));
      renderMarkers();
      const hintRef = result.idx;
      setTimeout(function () {
        if (state.hint === hintRef) {
          state.hint = -1;
          renderMarkers();
        }
      }, 4000);
    });
  }

  function resetGame() {
    cancelSearch();
    state.board = E.emptyBoard();
    state.turn = E.BLACK;
    state.lastMove = -1;
    state.winLine = [];
    state.hint = -1;
    state.history = [];
    state.thinking = false;
    state.gameOver = false;
    state.result = null;
    state.times = { 1: 0, 2: 0 };
    state.turnStart = performance.now();
    ghost.style.display = 'none';
    updateStatus();
    renderStones();
    renderMarkers();
    updateUI();
    setInfo('准备就绪，点击棋盘交叉点落子');
    if (state.turn !== state.playerSide) scheduleAi();
  }

  el.level.addEventListener('change', function () {
    state.level = el.level.value;
    setInfo('难度已切换为：' + el.level.options[el.level.selectedIndex].text);
    if (state.thinking && state.turn !== state.playerSide) scheduleAi();
  });

  el.side.addEventListener('change', function () {
    state.playerSide = Number(el.side.value);
    resetGame();
  });

  el.sound.addEventListener('change', function () {
    audio.setEnabled(el.sound.checked);
    if (el.sound.checked) audio.unlock();
  });

  el.btnUndo.addEventListener('click', undo);
  el.btnHint.addEventListener('click', requestHint);
  el.btnRestart.addEventListener('click', resetGame);

  if (typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(drawBoard).observe(el.board);
  } else {
    window.addEventListener('resize', drawBoard);
  }
  setInterval(updateUI, 250);

  resetGame();
  drawBoard();
})();
