/*
 * 五子棋规则与 AI 引擎（零依赖、自包含）
 * 15×15 棋盘，一维数组长度 225：idx = row * 15 + col
 * 0 = 空，1 = 黑棋，2 = 白棋；黑棋先手，无禁手，横/竖/斜任一方向连成五子及以上即胜
 * 该工厂函数会被 toString() 注入 Web Worker，内部不得引用外部变量或 DOM
 */
function GomokuEngine() {
  'use strict';

  const SIZE = 15;
  const CELLS = SIZE * SIZE;
  const EMPTY = 0;
  const BLACK = 1;
  const WHITE = 2;
  const INF = 100000000;
  const WIN = 10000000;
  const WIN_THRESHOLD = 4000000;

  const DIRS = [[1, 0], [0, 1], [1, 1], [1, -1]];
  const NEIGHBORS = [];
  for (let dr = -2; dr <= 2; dr++) {
    for (let dc = -2; dc <= 2; dc++) {
      if (dr || dc) NEIGHBORS.push([dr, dc]);
    }
  }

  const LEVELS = {
    easy: { depth: 1, candidates: 8, randomness: 24000, timeLimit: 200 },
    normal: { depth: 2, candidates: 8, randomness: 0, timeLimit: 700 },
    hard: { depth: 4, candidates: 7, randomness: 0, timeLimit: 1400 },
  };

  function emptyBoard() {
    return new Array(CELLS).fill(EMPTY);
  }

  function other(player) {
    return player === BLACK ? WHITE : BLACK;
  }

  function idx(r, c) {
    return r * SIZE + c;
  }

  function inBoard(r, c) {
    return r >= 0 && r < SIZE && c >= 0 && c < SIZE;
  }

  function isEmpty(board) {
    for (let i = 0; i < CELLS; i++) {
      if (board[i] !== EMPTY) return false;
    }
    return true;
  }

  // 检查刚落下的棋子是否形成五连，返回连成五子的坐标列表
  function winningLineAt(board, index) {
    const player = board[index];
    if (!player) return null;
    const r = Math.floor(index / SIZE);
    const c = index % SIZE;
    for (let d = 0; d < 4; d++) {
      const dr = DIRS[d][0];
      const dc = DIRS[d][1];
      const line = [index];
      for (let step = 1; step < CELLS; step++) {
        const nr = r + dr * step;
        const nc = c + dc * step;
        if (!inBoard(nr, nc) || board[idx(nr, nc)] !== player) break;
        line.push(idx(nr, nc));
      }
      for (let step = 1; step < CELLS; step++) {
        const nr = r - dr * step;
        const nc = c - dc * step;
        if (!inBoard(nr, nc) || board[idx(nr, nc)] !== player) break;
        line.unshift(idx(nr, nc));
      }
      if (line.length >= 5) return line;
    }
    return null;
  }

  function winnerOf(board) {
    for (let i = 0; i < CELLS; i++) {
      if (board[i] === EMPTY) continue;
      const line = winningLineAt(board, i);
      if (line) return { player: board[i], line: line };
    }
    for (let i = 0; i < CELLS; i++) {
      if (board[i] === EMPTY) return null;
    }
    return { player: 0, line: [] }; // 和棋
  }

  function applyMove(board, index, player) {
    const next = board.slice();
    next[index] = player;
    return next;
  }

  // 以 (r,c) 为中心、沿方向 (dr,dc) 取 9 格窗口：X=己方，O=对方，.=空，#=界外
  function makeWindow(board, r, c, dr, dc, player) {
    let s = '';
    for (let k = -4; k <= 4; k++) {
      if (k === 0) {
        s += 'X';
        continue;
      }
      const nr = r + k * dr;
      const nc = c + k * dc;
      if (!inBoard(nr, nc)) {
        s += '#';
      } else {
        const v = board[idx(nr, nc)];
        s += v === EMPTY ? '.' : v === player ? 'X' : 'O';
      }
    }
    return s;
  }

  // 统计单个方向上所有包含中心点的 5 格窗口，给活四、冲四、活三、活二等棋型打分
  function scoreWindow(s) {
    let score = 0;
    for (let start = 0; start <= 4; start++) {
      let x = 0;
      let blocked = false;
      for (let k = 0; k < 5; k++) {
        const ch = s[start + k];
        if (ch === 'X') x++;
        else if (ch !== '.') { blocked = true; break; }
      }
      if (blocked) continue;
      const leftOpen = start > 0 && s[start - 1] === '.';
      const rightOpen = start + 5 < s.length && s[start + 5] === '.';
      if (x === 5) score += 5000000;
      else if (x === 4) score += (leftOpen && rightOpen) ? 400000 : 30000;
      else if (x === 3) score += (leftOpen && rightOpen) ? 9000 : 1000;
      else if (x === 2) score += (leftOpen && rightOpen) ? 400 : 40;
    }
    return score;
  }

  function pointScore(board, index, player) {
    const r = Math.floor(index / SIZE);
    const c = index % SIZE;
    let score = 0;
    for (let d = 0; d < 4; d++) {
      score += scoreWindow(makeWindow(board, r, c, DIRS[d][0], DIRS[d][1], player));
    }
    return score;
  }

  // 已有棋子周围两格内的空位为候选点
  function candidatePoints(board) {
    if (isEmpty(board)) return [idx(7, 7)];
    const seen = new Uint8Array(CELLS);
    const points = [];
    for (let i = 0; i < CELLS; i++) {
      if (board[i] === EMPTY) continue;
      const r = Math.floor(i / SIZE);
      const c = i % SIZE;
      for (let n = 0; n < NEIGHBORS.length; n++) {
        const nr = r + NEIGHBORS[n][0];
        const nc = c + NEIGHBORS[n][1];
        if (!inBoard(nr, nc)) continue;
        const q = idx(nr, nc);
        if (board[q] !== EMPTY || seen[q]) continue;
        seen[q] = 1;
        points.push(q);
      }
    }
    return points;
  }

  function topCandidates(board, player, limit) {
    const opp = other(player);
    const points = candidatePoints(board);
    const scored = new Array(points.length);
    for (let i = 0; i < points.length; i++) {
      const p = points[i];
      const atk = pointScore(board, p, player);
      const def = pointScore(board, p, opp);
      scored[i] = { idx: p, atk: atk, def: def, score: atk + def * 0.95 };
    }
    scored.sort(function (a, b) { return b.score - a.score; });

    // 战术优先：己方可成五则必胜，否则对方可成五则必须封堵
    for (let i = 0; i < scored.length; i++) {
      if (scored[i].atk >= WIN_THRESHOLD) return [scored[i]];
    }
    for (let i = 0; i < scored.length; i++) {
      if (scored[i].def >= WIN_THRESHOLD) {
        return scored.filter(function (s) { return s.def >= WIN_THRESHOLD; }).slice(0, limit);
      }
    }
    return scored.slice(0, limit);
  }

  // 叶节点评估：比较双方最强威胁（从 player 视角）
  function evaluateBoard(board, player) {
    const opp = other(player);
    const points = candidatePoints(board);
    let attack = 0;
    let defense = 0;
    for (let i = 0; i < points.length; i++) {
      const p = points[i];
      const a = pointScore(board, p, player);
      const d = pointScore(board, p, opp);
      if (a > attack) attack = a;
      if (d > defense) defense = d;
    }
    return attack - defense * 1.05;
  }

  function negamax(board, depth, alpha, beta, player, lastIdx, deadline, counter, cfg, ply) {
    counter.n++;
    if (lastIdx >= 0 && board[lastIdx] !== EMPTY && winningLineAt(board, lastIdx)) {
      return -(WIN - ply); // 上一手（对手）已成五
    }
    if (depth <= 0 || ((counter.n & 255) === 0 && Date.now() > deadline)) {
      return evaluateBoard(board, player);
    }
    const moves = topCandidates(board, player, cfg.candidates);
    if (moves.length === 0) return 0;

    let best = -INF;
    for (let i = 0; i < moves.length; i++) {
      const m = moves[i];
      board[m.idx] = player;
      const score = -negamax(board, depth - 1, -beta, -alpha, other(player), m.idx, deadline, counter, cfg, ply + 1);
      board[m.idx] = EMPTY;
      if (score > best) best = score;
      if (best > alpha) alpha = best;
      if (alpha >= beta) break;
    }
    return best;
  }

  function searchBestMove(board, player, level, timeLimitOverride) {
    const work = board.slice();
    const cfg = LEVELS[level] || LEVELS.normal;
    if (isEmpty(work)) return { idx: idx(7, 7), score: 0, depth: 0, nodes: 0 };

    const deadline = Date.now() + (timeLimitOverride || cfg.timeLimit);
    const rootMoves = topCandidates(work, player, cfg.candidates);
    if (rootMoves.length === 0) return { idx: -1, score: 0, depth: 0, nodes: 0 };

    // 立即成五或封堵对方成五，无需继续搜索
    if (rootMoves[0].atk >= WIN_THRESHOLD) {
      return { idx: rootMoves[0].idx, score: WIN, depth: 1, nodes: 1 };
    }
    if (rootMoves[0].def >= WIN_THRESHOLD) {
      return { idx: rootMoves[0].idx, score: -WIN, depth: 1, nodes: 1 };
    }

    const counter = { n: 0 };
    let best = rootMoves[0].idx;
    let bestScore = -INF;
    let completedDepth = 0;

    for (let depth = 1; depth <= cfg.depth; depth++) {
      if (depth > 1 && Date.now() > deadline) break;
      let alpha = -INF;
      const scored = [];
      let iterBest = rootMoves[0].idx;
      let iterScore = -INF;

      for (let i = 0; i < rootMoves.length; i++) {
        const m = rootMoves[i];
        work[m.idx] = player;
        const score = -negamax(work, depth - 1, -INF, -alpha, other(player), m.idx, deadline, counter, cfg, 1);
        work[m.idx] = EMPTY;
        scored.push({ idx: m.idx, score: score });
        if (score > iterScore) { iterScore = score; iterBest = m.idx; }
        if (score > alpha) alpha = score;
        if ((counter.n & 255) === 0 && Date.now() > deadline) break;
      }
      if (Date.now() > deadline && completedDepth > 0) break;

      best = iterBest;
      bestScore = iterScore;
      completedDepth = depth;

      if (cfg.randomness > 0 && depth === cfg.depth) {
        const pool = scored.filter(function (s) { return s.score >= iterScore - cfg.randomness; }).slice(0, 5);
        if (pool.length > 1) best = pool[Math.floor(Math.random() * pool.length)].idx;
      }

      rootMoves.sort(function (a, b) { return (a.idx === best ? -1 : b.idx === best ? 1 : b.score - a.score); });
      if (Date.now() > deadline) break;
    }

    return { idx: best, score: bestScore, depth: completedDepth, nodes: counter.n };
  }

  return {
    SIZE, CELLS, EMPTY, BLACK, WHITE, LEVELS,
    emptyBoard,
    other,
    idx,
    inBoard,
    isEmpty,
    winningLineAt,
    winnerOf,
    applyMove,
    makeWindow,
    scoreWindow,
    pointScore,
    candidatePoints,
    topCandidates,
    evaluateBoard,
    searchBestMove,
  };
}

if (typeof window !== 'undefined') window.GomokuEngine = GomokuEngine;
