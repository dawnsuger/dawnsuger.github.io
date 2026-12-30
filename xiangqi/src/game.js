/* 中国象棋人机对战 · 界面与对局控制 */
(function () {
  'use strict';

  const E = XiangqiEngine();
  const audio = XiangqiAudio();

  const el = {
    board: document.getElementById('board'),
    canvas: document.getElementById('board-canvas'),
    pieces: document.getElementById('pieces'),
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
    redLabel: document.getElementById('red-label'),
    blackLabel: document.getElementById('black-label'),
    redTime: document.getElementById('red-time'),
    blackTime: document.getElementById('black-time'),
    redThink: document.getElementById('red-think'),
    blackThink: document.getElementById('black-think'),
    redBar: document.querySelector('.red-bar'),
    blackBar: document.querySelector('.black-bar'),
  };

  const GLYPH = {
    r: { K: '帅', A: '仕', B: '相', N: '马', R: '车', C: '炮', P: '兵' },
    b: { K: '将', A: '士', B: '象', N: '马', R: '车', C: '炮', P: '卒' },
  };
  const CN_NUM = ['一', '二', '三', '四', '五', '六', '七', '八', '九'];

  const state = {
    board: E.initialBoard(),
    turn: E.RED,
    playerSide: E.RED,
    level: 'normal',
    selected: -1,
    legalFromSelected: [],
    lastMove: null,
    hint: null,
    history: [],
    positionCounts: {},
    halfmoveClock: 0,
    thinking: false,
    gameOver: false,
    status: null,
    times: { r: 0, b: 0 },
    turnStart: performance.now(),
    aiToken: 0,
  };

  // ---- Worker 调度（从引擎函数源码生成 Blob Worker，兼容 file:// 直接打开） ----
  const WORKER_BODY = [
    'var engine = XiangqiEngine();',
    'self.onmessage = function (e) {',
    '  var d = e.data;',
    '  var result = engine.searchBestMove(d.board, d.side, d.level);',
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
      const result = E.searchBestMove(item.board, item.side, item.level);
      item.callback(result);
    }, 30);
  }

  function getWorker() {
    if (worker) return worker;
    try {
      const source = XiangqiEngine.toString() + '\n' + WORKER_BODY;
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

  function requestSearch(board, side, level, callback) {
    const token = nextToken++;
    const item = { board: board, side: side, level: level, callback: callback };
    pending.set(token, item);
    const w = getWorker();
    if (w) {
      w.postMessage({ token: token, board: board, side: side, level: level });
    } else {
      runOnMainThread(token, item);
    }
    return token;
  }

  function cancelSearch() {
    pending.clear();
    destroyWorker();
    state.aiToken++;
  }

  // ---- 中文记谱 ----
  function fileLabel(col, side) {
    return side === E.RED ? CN_NUM[8 - col] : String(col + 1);
  }

  function stepLabel(steps, side) {
    return side === E.RED ? CN_NUM[steps - 1] : String(steps);
  }

  function formatMove(board, move) {
    const side = E.sideOf(board[move.from]);
    if (!side) return '';
    const type = board[move.from].toUpperCase();
    const name = GLYPH[side][type];
    const fr = Math.floor(move.from / E.W);
    const fc = move.from % E.W;
    const tr = Math.floor(move.to / E.W);
    const tc = move.to % E.W;

    let prefix;
    let sameFile = [];
    if (type !== 'K') {
      for (let r = 0; r < E.H; r++) {
        const p = board[r * E.W + fc];
        if (p && E.sideOf(p) === side && p.toUpperCase() === type) {
          sameFile.push(r);
        }
      }
    }
    if (sameFile.length > 1) {
      sameFile.sort(function (a, b) { return side === E.RED ? a - b : b - a; });
      const pos = sameFile.indexOf(fr);
      const tag = sameFile.length === 2
        ? (pos === 0 ? '前' : '后')
        : (pos === 0 ? '前' : pos === sameFile.length - 1 ? '后' : '中');
      prefix = tag + name;
    } else {
      prefix = name + fileLabel(fc, side);
    }

    if (tr === fr) {
      return prefix + '平' + fileLabel(tc, side);
    }
    const forward = side === E.RED ? -1 : 1;
    const action = (tr - fr) === forward ? '进' : '退';
    const diagonal = type === 'N' || type === 'B' || type === 'A';
    return prefix + action + (diagonal ? fileLabel(tc, side) : stepLabel(Math.abs(tr - fr), side));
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

    const cellW = rect.width / E.W;
    const cellH = rect.height / E.H;
    const X = function (c) { return (c + 0.5) * cellW; };
    const Y = function (r) { return (r + 0.5) * cellH; };
    const minX = X(0), maxX = X(8), minY = Y(0), maxY = Y(9);

    ctx.strokeStyle = '#8a6135';
    ctx.lineWidth = 1.2;

    for (let r = 0; r < E.H; r++) {
      ctx.beginPath();
      ctx.moveTo(minX, Y(r));
      ctx.lineTo(maxX, Y(r));
      ctx.stroke();
    }
    for (let c = 0; c < E.W; c++) {
      const yEnd = (c === 0 || c === 8) ? maxY : Y(4);
      ctx.beginPath();
      ctx.moveTo(X(c), minY);
      ctx.lineTo(X(c), yEnd);
      ctx.stroke();
      if (c !== 0 && c !== 8) {
        ctx.beginPath();
        ctx.moveTo(X(c), Y(5));
        ctx.lineTo(X(c), maxY);
        ctx.stroke();
      }
    }

    // 九宫斜线
    [[3, 0, 5, 2], [5, 0, 3, 2], [3, 7, 5, 9], [5, 7, 3, 9]].forEach(function (p) {
      ctx.beginPath();
      ctx.moveTo(X(p[0]), Y(p[1]));
      ctx.lineTo(X(p[2]), Y(p[3]));
      ctx.stroke();
    });

    // 外框双线
    ctx.lineWidth = 2.2;
    ctx.strokeRect(minX, minY, maxX - minX, maxY - minY);
    ctx.lineWidth = 1;
    ctx.strokeRect(minX - 5, minY - 5, maxX - minX + 10, maxY - minY + 10);

    // 炮位与兵位星标
    const starPoints = [[2, 1], [2, 7], [7, 1], [7, 7]];
    [0, 2, 4, 6, 8].forEach(function (c) {
      starPoints.push([3, c], [6, c]);
    });
    const gap = 5;
    const arm = 7;
    ctx.lineWidth = 1.2;
    starPoints.forEach(function (p) {
      const x = X(p[1]);
      const y = Y(p[0]);
      [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(function (d) {
        if (p[1] === 0 && d[0] === -1) return;
        if (p[1] === 8 && d[0] === 1) return;
        const sx = x + d[0] * gap;
        const sy = y + d[1] * gap;
        ctx.beginPath();
        ctx.moveTo(sx, sy + d[1] * arm);
        ctx.lineTo(sx, sy);
        ctx.lineTo(sx + d[0] * arm, sy);
        ctx.stroke();
      });
    });

    // 楚河汉界
    ctx.fillStyle = '#8a6135bb';
    ctx.font = '600 ' + Math.round(cellH * 0.5) + 'px "KaiTi", "STKaiti", serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const riverY = (Y(4) + Y(5)) / 2;
    ctx.fillText('楚  河', (X(1) + X(3)) / 2, riverY);
    ctx.fillText('汉  界', (X(5) + X(7)) / 2, riverY);
  }

  function setPosition(node, index) {
    const r = Math.floor(index / E.W);
    const c = index % E.W;
    node.style.left = ((c + 0.5) / E.W * 100) + '%';
    node.style.top = ((r + 0.5) / E.H * 100) + '%';
  }

  function makePieceElement(piece, index) {
    const node = document.createElement('div');
    const side = E.sideOf(piece);
    node.className = 'piece ' + (side === E.RED ? 'red' : 'black');
    node.textContent = GLYPH[side][piece.toUpperCase()];
    setPosition(node, index);
    return node;
  }

  function renderPieces(animation) {
    if (animation) {
      const moving = state.pieces[animation.from];
      const captured = state.pieces[animation.to];
      if (captured) {
        captured.classList.add('captured');
        const node = captured;
        setTimeout(function () { node.remove(); }, 260);
      }
      state.pieces[animation.from] = null;
      state.pieces[animation.to] = moving;
      setPosition(moving, animation.to);
      highlightSelected();
      return;
    }
    el.pieces.innerHTML = '';
    state.pieces = new Array(E.SIZE).fill(null);
    for (let i = 0; i < E.SIZE; i++) {
      const piece = state.board[i];
      if (!piece) continue;
      const node = makePieceElement(piece, i);
      state.pieces[i] = node;
      el.pieces.appendChild(node);
    }
    highlightSelected();
  }

  function highlightSelected() {
    for (let i = 0; i < E.SIZE; i++) {
      const node = state.pieces[i];
      if (node) node.classList.toggle('selected', i === state.selected);
    }
  }

  function addMarker(index, cls) {
    const node = document.createElement('div');
    node.className = 'marker ' + cls;
    setPosition(node, index);
    el.markers.appendChild(node);
  }

  function renderMarkers() {
    el.markers.innerHTML = '';
    if (state.lastMove) {
      addMarker(state.lastMove.from, 'last-move');
      addMarker(state.lastMove.to, 'last-move');
    }
    if (state.selected >= 0) {
      state.legalFromSelected.forEach(function (m) {
        addMarker(m.to, state.board[m.to] ? 'legal-capture' : 'legal-dot');
      });
    }
    if (state.hint) {
      addMarker(state.hint.from, 'hint-from');
      addMarker(state.hint.to, 'hint-to');
    }
    if (state.status && state.status.inCheck) {
      const king = E.findKing(state.board, state.turn);
      if (king >= 0) addMarker(king, 'check-ring');
    }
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
    const s = state.status;
    const sideName = function (side) { return side === E.RED ? '红方' : '黑方'; };
    const roleName = function (side) { return side === state.playerSide ? '你' : '电脑'; };

    el.status.className = 'status';
    if (state.gameOver) {
      el.status.classList.add('over');
      if (s.type === 'draw') {
        el.status.textContent = '和棋 · ' + (s.reason === 'repetition' ? '三次重复局面' : '60 回合无吃子');
      } else {
        const how = s.type === 'stalemate' ? '困毙' : '将死';
        el.status.textContent = sideName(s.winner) + '胜 · ' + how;
      }
    } else {
      el.status.classList.add(state.turn === E.RED ? 'turn-red' : 'turn-black');
      if (s.inCheck) {
        el.status.classList.add('check');
        el.status.textContent = '将军！轮到' + sideName(state.turn) + '（' + roleName(state.turn) + '）';
      } else if (state.thinking) {
        el.status.textContent = '电脑思考中…';
      } else {
        el.status.textContent = '轮到' + sideName(state.turn) + '（' + roleName(state.turn) + '）';
      }
    }

    el.redLabel.textContent = roleName(E.RED) + ' · 红方';
    el.blackLabel.textContent = roleName(E.BLACK) + ' · 黑方';
    el.redBar.classList.toggle('active', !state.gameOver && state.turn === E.RED);
    el.blackBar.classList.toggle('active', !state.gameOver && state.turn === E.BLACK);
    el.redThink.hidden = !(state.thinking && state.turn === E.RED);
    el.blackThink.hidden = !(state.thinking && state.turn === E.BLACK);
    el.btnUndo.disabled = state.history.length === 0;
    el.btnHint.disabled = state.thinking || state.gameOver;

    const now = performance.now();
    const rTime = state.times.r + (!state.gameOver && state.turn === E.RED ? now - state.turnStart : 0);
    const bTime = state.times.b + (!state.gameOver && state.turn === E.BLACK ? now - state.turnStart : 0);
    el.redTime.textContent = formatClock(rTime);
    el.blackTime.textContent = formatClock(bTime);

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
      html += '<div class="move-item ' + (h.turnBefore === E.RED ? 'red' : 'black') + latest + '">'
        + '<span class="num">' + round + '.</span><span class="txt">' + h.notation + '</span></div>';
    }
    el.moves.innerHTML = html;
    el.moves.scrollTop = el.moves.scrollHeight;
  }

  function updateStatus() {
    state.status = E.getGameStatus(
      state.board, state.turn, state.positionCounts, state.halfmoveClock
    );
    state.gameOver = state.status.type !== 'playing' && state.status.type !== 'check';
  }

  // ---- 对局流程 ----
  function commitMove(move) {
    const mover = E.sideOf(state.board[move.from]);
    const captured = state.board[move.to];
    const notation = formatMove(state.board, move);
    const now = performance.now();

    state.history.push({
      move: move,
      notation: notation,
      captured: captured,
      turnBefore: state.turn,
      halfmoveBefore: state.halfmoveClock,
      timesBefore: { r: state.times.r, b: state.times.b },
      boardBefore: state.board.slice(),
    });

    state.times[state.turn] += now - state.turnStart;
    state.turnStart = now;
    state.board = E.applyMove(state.board, move);
    state.halfmoveClock = captured ? 0 : state.halfmoveClock + 1;
    const key = E.boardKey(state.board);
    state.positionCounts[key] = (state.positionCounts[key] || 0) + 1;
    state.turn = E.opponent(state.turn);
    state.lastMove = move;
    state.selected = -1;
    state.legalFromSelected = [];
    state.hint = null;
    state.thinking = false;

    if (captured) audio.playCapture();
    else audio.playMove();

    renderPieces({ from: move.from, to: move.to });
    updateStatus();
    if (state.gameOver) {
      audio.playEnd(state.status.winner === state.playerSide);
      if (state.status.type !== 'draw') audio.playCheck();
    } else if (state.status.inCheck) {
      audio.playCheck();
    }
    renderMarkers();
    updateUI();

    if (!state.gameOver && state.turn === E.opponent(state.playerSide)) {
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
      const ms = Math.round(performance.now() - started);
      let move = { from: result.from, to: result.to };
      const legal = E.generateLegalMoves(state.board, state.turn);
      if (!legal.some(function (m) { return m.from === move.from && m.to === move.to; })) {
        move = legal[0];
      }
      if (move && move.from >= 0) {
        setInfo('电脑走 ' + formatMove(state.board, move)
          + ' · 深度 ' + result.depth + ' · ' + result.nodes + ' 节点 · ' + ms + ' ms');
        commitMove(move);
      } else {
        updateUI();
      }
    });
  }

  function handleBoardClick(index) {
    audio.unlock();
    if (state.gameOver || state.thinking) return;

    const target = state.legalFromSelected.find(function (m) { return m.to === index; });
    if (state.selected >= 0 && target) {
      commitMove(target);
      return;
    }

    const piece = state.board[index];
    if (piece && E.sideOf(piece) === state.playerSide) {
      state.selected = index;
      state.legalFromSelected = E.generateLegalMoves(state.board, state.playerSide)
        .filter(function (m) { return m.from === index; });
      state.hint = null;
      highlightSelected();
      renderMarkers();
    } else if (state.selected >= 0) {
      state.selected = -1;
      state.legalFromSelected = [];
      state.hint = null;
      highlightSelected();
      renderMarkers();
    }
  }

  function undo() {
    cancelSearch();
    if (state.history.length === 0) return;
    let steps = 0;
    while (state.history.length > 0) {
      const last = state.history.pop();
      state.board = last.boardBefore;
      state.turn = last.turnBefore;
      state.halfmoveClock = last.halfmoveBefore;
      state.times = last.timesBefore;
      const key = E.boardKey(state.board);
      state.positionCounts[key] = Math.max(0, (state.positionCounts[key] || 0) - 1);
      steps++;
      if (state.turn === state.playerSide) break;
    }
    state.turnStart = performance.now();
    state.lastMove = state.history.length ? state.history[state.history.length - 1].move : null;
    state.selected = -1;
    state.legalFromSelected = [];
    state.hint = null;
    state.thinking = false;
    updateStatus();
    renderPieces(null);
    renderMarkers();
    updateUI();
    setInfo('已悔棋 ' + steps + ' 步');
  }

  function requestHint() {
    if (state.thinking || state.gameOver) return;
    cancelSearch();
    const token = state.aiToken;
    setInfo('正在计算提示…');
    requestSearch(state.board.slice(), state.turn, state.level, function (result) {
      if (token !== state.aiToken || state.gameOver || result.from < 0) return;
      const hint = { from: result.from, to: result.to };
      state.hint = hint;
      setInfo('建议走法：' + formatMove(state.board, result));
      renderMarkers();
      setTimeout(function () {
        if (state.hint === hint) {
          state.hint = null;
          renderMarkers();
        }
      }, 4000);
    });
  }

  function resetGame() {
    cancelSearch();
    state.board = E.initialBoard();
    state.turn = E.RED;
    state.selected = -1;
    state.legalFromSelected = [];
    state.lastMove = null;
    state.hint = null;
    state.history = [];
    state.positionCounts = {};
    state.positionCounts[E.boardKey(state.board)] = 1;
    state.halfmoveClock = 0;
    state.thinking = false;
    state.gameOver = false;
    state.times = { r: 0, b: 0 };
    state.turnStart = performance.now();
    updateStatus();
    renderPieces(null);
    renderMarkers();
    updateUI();
    setInfo('准备就绪，点击棋子开始对弈');
    if (state.turn === E.opponent(state.playerSide)) scheduleAi();
  }

  // ---- 事件绑定 ----
  el.board.addEventListener('click', function (e) {
    const rect = el.board.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const cellW = rect.width / E.W;
    const cellH = rect.height / E.H;
    const col = Math.round(x / cellW - 0.5);
    const row = Math.round(y / cellH - 0.5);
    if (!E.inBoard(row, col)) return;
    if (Math.abs(x - (col + 0.5) * cellW) > cellW * 0.7
      || Math.abs(y - (row + 0.5) * cellH) > cellH * 0.7) return;
    handleBoardClick(row * E.W + col);
  });

  el.level.addEventListener('change', function () {
    state.level = el.level.value;
    setInfo('难度已切换为：' + el.level.options[el.level.selectedIndex].text);
    if (state.thinking && state.turn === E.opponent(state.playerSide)) scheduleAi();
  });

  el.side.addEventListener('change', function () {
    state.playerSide = el.side.value;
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
