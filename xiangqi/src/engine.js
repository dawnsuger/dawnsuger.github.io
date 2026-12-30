/*
 * 中国象棋规则与 AI 引擎（零依赖、自包含）
 * 棋盘为 90 长度一维数组：idx = row * 9 + col，row 0 在上方（黑方），row 9 在下方（红方）
 * 大写字母代表红方，小写字母代表黑方：K/A/B/N/R/C/P = 帅仕相马车炮兵
 * 该工厂函数会被 toString() 注入 Web Worker，因此内部不得引用外部变量或 DOM
 */
function XiangqiEngine() {
  'use strict';

  const W = 9;
  const H = 10;
  const SIZE = W * H;
  const RED = 'r';
  const BLACK = 'b';
  const INF = 100000000;
  const MATE = 100000;

  const INITIAL_ROWS = [
    'rnbakabnr',
    '.........',
    '.c.....c.',
    'p.p.p.p.p',
    '.........',
    '.........',
    'P.P.P.P.P',
    '.C.....C.',
    '.........',
    'RNBAKABNR',
  ];

  const VALUE = { K: 100000, A: 220, B: 220, N: 420, R: 900, C: 460, P: 100 };
  const TYPES = ['', 'K', 'A', 'B', 'N', 'R', 'C', 'P', 'k', 'a', 'b', 'n', 'r', 'c', 'p'];
  const TYPE_INDEX = {
    '': 0,
    K: 1, A: 2, B: 3, N: 4, R: 5, C: 6, P: 7,
    k: 8, a: 9, b: 10, n: 11, r: 12, c: 13, p: 14,
  };

  const LEVELS = {
    easy: { maxDepth: 2, timeLimit: 350, randomness: 140, quiescence: false },
    normal: { maxDepth: 3, timeLimit: 1000, randomness: 0, quiescence: true },
    hard: { maxDepth: 4, timeLimit: 1800, randomness: 0, quiescence: true },
  };

  const ORTHO = [[-1, 0], [1, 0], [0, -1], [0, 1]];
  const DIAG = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
  const ELEPHANT = [[-2, -2], [-2, 2], [2, -2], [2, 2]];
  const HORSE = [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]];

  // 固定种子的 Zobrist 表（避免不同运行环境结果不可复现）
  const Z1 = new Int32Array(SIZE * TYPES.length);
  const Z2 = new Int32Array(SIZE * TYPES.length);
  let seed = 0x9e3779b9;
  function nextRand() {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return seed | 0;
  }
  for (let i = 0; i < Z1.length; i++) {
    Z1[i] = nextRand();
    Z2[i] = nextRand();
  }
  for (let i = 0; i < SIZE; i++) {
    Z1[i * TYPES.length] = 0;
    Z2[i * TYPES.length] = 0;
  }

  function initialBoard() {
    return INITIAL_ROWS.join('').split('').map(function (ch) { return ch === '.' ? '' : ch; });
  }

  function opponent(side) {
    return side === RED ? BLACK : RED;
  }

  function sideOf(piece) {
    if (!piece) return '';
    return piece === piece.toUpperCase() ? RED : BLACK;
  }

  function inBoard(r, c) {
    return r >= 0 && r < H && c >= 0 && c < W;
  }

  function inPalace(r, c, side) {
    if (c < 3 || c > 5) return false;
    return side === RED ? r >= 7 && r <= 9 : r >= 0 && r <= 2;
  }

  function ownHalf(r, side) {
    return side === RED ? r >= 5 : r <= 4;
  }

  function crossedRiver(r, side) {
    return side === RED ? r <= 4 : r >= 5;
  }

  function makeMove(board, move) {
    const captured = board[move.to];
    board[move.to] = board[move.from];
    board[move.from] = '';
    return captured;
  }

  function unmakeMove(board, move, captured) {
    board[move.from] = board[move.to];
    board[move.to] = captured;
  }

  function applyMove(board, move) {
    const next = board.slice();
    makeMove(next, move);
    return next;
  }

  function findKing(board, side) {
    const target = side === RED ? 'K' : 'k';
    for (let i = 0; i < SIZE; i++) {
      if (board[i] === target) return i;
    }
    return -1;
  }

  function kingsFace(board) {
    const kr = findKing(board, RED);
    const br = findKing(board, BLACK);
    if (kr < 0 || br < 0) return true;
    const col = kr % W;
    if (col !== br % W) return false;
    const top = Math.floor(Math.min(kr, br) / W);
    const bottom = Math.floor(Math.max(kr, br) / W);
    for (let r = top + 1; r < bottom; r++) {
      if (board[r * W + col]) return false;
    }
    return true;
  }

  function generatePseudoMoves(board, side) {
    const moves = [];
    const enemy = opponent(side);

    for (let from = 0; from < SIZE; from++) {
      const piece = board[from];
      if (!piece || sideOf(piece) !== side) continue;
      const type = piece.toUpperCase();
      const r = Math.floor(from / W);
      const c = from % W;

      function push(nr, nc) {
        if (!inBoard(nr, nc)) return;
        const to = nr * W + nc;
        const target = board[to];
        if (!target || sideOf(target) === enemy) {
          moves.push({ from, to });
        }
      }

      if (type === 'K') {
        for (let i = 0; i < 4; i++) {
          const nr = r + ORTHO[i][0];
          const nc = c + ORTHO[i][1];
          if (inPalace(nr, nc, side)) push(nr, nc);
        }
        // 将帅照面时可直吃对方将帅
        for (let i = 0; i < 4; i++) {
          let nr = r + ORTHO[i][0];
          let nc = c + ORTHO[i][1];
          while (inBoard(nr, nc) && !board[nr * W + nc]) {
            nr += ORTHO[i][0];
            nc += ORTHO[i][1];
          }
          if (inBoard(nr, nc) && board[nr * W + nc] === (side === RED ? 'k' : 'K')) {
            push(nr, nc);
          }
        }
      } else if (type === 'A') {
        for (let i = 0; i < 4; i++) {
          const nr = r + DIAG[i][0];
          const nc = c + DIAG[i][1];
          if (inPalace(nr, nc, side)) push(nr, nc);
        }
      } else if (type === 'B') {
        for (let i = 0; i < 4; i++) {
          const nr = r + ELEPHANT[i][0];
          const nc = c + ELEPHANT[i][1];
          if (!inBoard(nr, nc) || !ownHalf(nr, side)) continue;
          const eyeR = r + ELEPHANT[i][0] / 2;
          const eyeC = c + ELEPHANT[i][1] / 2;
          if (board[eyeR * W + eyeC]) continue;
          push(nr, nc);
        }
      } else if (type === 'N') {
        for (let i = 0; i < 8; i++) {
          const dr = HORSE[i][0];
          const dc = HORSE[i][1];
          const nr = r + dr;
          const nc = c + dc;
          if (!inBoard(nr, nc)) continue;
          const legR = Math.abs(dr) === 2 ? r + (dr > 0 ? 1 : -1) : r;
          const legC = Math.abs(dc) === 2 ? c + (dc > 0 ? 1 : -1) : c;
          if (board[legR * W + legC]) continue;
          push(nr, nc);
        }
      } else if (type === 'R' || type === 'C') {
        for (let i = 0; i < 4; i++) {
          const dr = ORTHO[i][0];
          const dc = ORTHO[i][1];
          let nr = r + dr;
          let nc = c + dc;
          let screen = false;
          while (inBoard(nr, nc)) {
            const to = nr * W + nc;
            const target = board[to];
            if (!screen) {
              if (!target) {
                moves.push({ from, to });
              } else if (type === 'C') {
                screen = true;
              } else {
                if (sideOf(target) === enemy) moves.push({ from, to });
                break;
              }
            } else if (target) {
              if (sideOf(target) === enemy) moves.push({ from, to });
              break;
            }
            nr += dr;
            nc += dc;
          }
        }
      } else if (type === 'P') {
        const forward = side === RED ? -1 : 1;
        push(r + forward, c);
        if (crossedRiver(r, side)) {
          push(r, c - 1);
          push(r, c + 1);
        }
      }
    }
    return moves;
  }

  // 直接判定 side 的将/帅是否正被对方攻击，避免每次生成双方全部走法
  function isInCheck(board, side) {
    const king = findKing(board, side);
    if (king < 0) return true;
    const r = Math.floor(king / W);
    const c = king % W;
    const enemy = opponent(side);
    const enemyRook = side === RED ? 'r' : 'R';
    const enemyCannon = side === RED ? 'c' : 'C';
    const enemyHorse = side === RED ? 'n' : 'N';
    const enemyPawn = side === RED ? 'p' : 'P';
    const enemyKing = side === RED ? 'k' : 'K';

    // 车、炮与飞将（沿直线）
    for (let i = 0; i < 4; i++) {
      const dr = ORTHO[i][0];
      const dc = ORTHO[i][1];
      let nr = r + dr;
      let nc = c + dc;
      let screens = 0;
      while (inBoard(nr, nc)) {
        const piece = board[nr * W + nc];
        if (piece) {
          if (screens === 0) {
            if (piece === enemyRook || piece === enemyKing) return true;
            screens = 1;
          } else {
            if (piece === enemyCannon) return true;
            break;
          }
        }
        nr += dr;
        nc += dc;
      }
    }

    // 马：检查 8 个可能落马点及对应马腿
    for (let i = 0; i < 8; i++) {
      const hr = r + HORSE[i][0];
      const hc = c + HORSE[i][1];
      if (!inBoard(hr, hc) || board[hr * W + hc] !== enemyHorse) continue;
      const dr = -HORSE[i][0];
      const dc = -HORSE[i][1];
      const legR = Math.abs(dr) === 2 ? hr + (dr > 0 ? 1 : -1) : hr;
      const legC = Math.abs(dc) === 2 ? hc + (dc > 0 ? 1 : -1) : hc;
      if (!board[legR * W + legC]) return true;
    }

    // 兵/卒：前方一步，过河后可横走一步
    const forwardFrom = side === RED ? r - 1 : r + 1;
    if (inBoard(forwardFrom, c) && board[forwardFrom * W + c] === enemyPawn) return true;
    if (inBoard(r, c - 1) && board[r * W + c - 1] === enemyPawn) return true;
    if (inBoard(r, c + 1) && board[r * W + c + 1] === enemyPawn) return true;

    return false;
  }

  function generateLegalMoves(board, side) {
    const pseudo = generatePseudoMoves(board, side);
    const legal = [];
    for (let i = 0; i < pseudo.length; i++) {
      const move = pseudo[i];
      const captured = makeMove(board, move);
      if (!kingsFace(board) && !isInCheck(board, side)) legal.push(move);
      unmakeMove(board, move, captured);
    }
    return legal;
  }

  function boardKey(board) {
    return board.map(function (p) { return p || '.'; }).join('');
  }

  function boardHash(board) {
    let h1 = 0;
    let h2 = 0;
    for (let i = 0; i < SIZE; i++) {
      const piece = board[i];
      if (!piece) continue;
      const k = i * TYPES.length + TYPE_INDEX[piece];
      h1 ^= Z1[k];
      h2 ^= Z2[k];
    }
    return h1 + ':' + h2;
  }

  // 局面评估：返回「当前行棋方」视角的分数，便于 Negamax 使用
  function evaluate(board, side) {
    let score = 0;
    for (let i = 0; i < SIZE; i++) {
      const piece = board[i];
      if (!piece) continue;
      const red = sideOf(piece) === RED;
      const type = piece.toUpperCase();
      const r = Math.floor(i / W);
      const c = i % W;
      const rr = red ? r : H - 1 - r; // 0 = 对方底线，9 = 己方底线
      const center = 4 - Math.abs(c - 4); // 0..4
      let pos = 0;

      switch (type) {
        case 'P': {
          const advanced = 9 - rr;
          pos = advanced * 8 + (rr <= 4 ? 55 : 0) + center * 4;
          break;
        }
        case 'N':
          pos = center * 12 + (9 - rr) * 3;
          break;
        case 'C':
          pos = center * 7 + (9 - rr) * 2;
          break;
        case 'R':
          pos = (9 - rr) * 3 + (rr <= 4 ? 18 : 0);
          break;
        case 'A':
          pos = center * 6;
          break;
        case 'B':
          pos = center * 5;
          break;
        case 'K':
          pos = rr >= 8 ? 6 : -12;
          break;
      }

      const value = VALUE[type] + pos;
      score += red ? value : -value;
    }
    return side === RED ? score : -score;
  }

  function orderMoves(board, moves, preferred) {
    for (let i = 0; i < moves.length; i++) {
      const m = moves[i];
      const victim = board[m.to];
      let s = victim ? VALUE[victim.toUpperCase()] * 10 - VALUE[board[m.from].toUpperCase()] : 0;
      if (preferred && m.from === preferred.from && m.to === preferred.to) s += 100000;
      m._order = s;
    }
    moves.sort(function (a, b) { return b._order - a._order; });
    return moves;
  }

  function quiescence(board, alpha, beta, side, deadline, qply, counter) {
    counter.n++;
    if (qply >= 6 || ((counter.n & 1023) === 0 && Date.now() > deadline)) {
      return evaluate(board, side);
    }
    const stand = evaluate(board, side);
    if (stand >= beta) return beta;
    if (stand > alpha) alpha = stand;

    const captures = [];
    const moves = generatePseudoMoves(board, side);
    for (let i = 0; i < moves.length; i++) {
      if (board[moves[i].to]) captures.push(moves[i]);
    }
    orderMoves(board, captures, null);

    for (let i = 0; i < captures.length; i++) {
      const m = captures[i];
      const captured = makeMove(board, m);
      if (!kingsFace(board) && !isInCheck(board, side)) {
        const score = -quiescence(board, -beta, -alpha, opponent(side), deadline, qply + 1, counter);
        unmakeMove(board, m, captured);
        if (score >= beta) return beta;
        if (score > alpha) alpha = score;
      } else {
        unmakeMove(board, m, captured);
      }
    }
    return alpha;
  }

  function negamax(board, depth, alpha, beta, side, deadline, tt, useQ, ply, counter) {
    counter.n++;
    if ((counter.n & 1023) === 0 && Date.now() > deadline) return evaluate(board, side);

    const checked = isInCheck(board, side);
    if (checked && ply < 10) depth++; // 将军延伸
    if (depth <= 0) {
      return useQ ? quiescence(board, alpha, beta, side, deadline, 0, counter) : evaluate(board, side);
    }

    const key = boardHash(board) + side;
    const entry = tt.get(key);
    let preferred = null;
    if (entry) {
      preferred = entry.best;
      if (entry.depth >= depth) {
        if (entry.flag === 0) return entry.score;
        if (entry.flag === -1 && entry.score <= alpha) return alpha;
        if (entry.flag === 1 && entry.score >= beta) return beta;
      }
    }

    const moves = generateLegalMoves(board, side);
    if (moves.length === 0) return -MATE + ply; // 将死与困毙均判负
    orderMoves(board, moves, preferred);

    const origAlpha = alpha;
    let best = -INF;
    let bestMove = moves[0];
    for (let i = 0; i < moves.length; i++) {
      const m = moves[i];
      const captured = makeMove(board, m);
      const score = -negamax(board, depth - 1, -beta, -alpha, opponent(side), deadline, tt, useQ, ply + 1, counter);
      unmakeMove(board, m, captured);
      if (score > best) {
        best = score;
        bestMove = m;
      }
      if (best > alpha) alpha = best;
      if (alpha >= beta) break;
    }

    tt.set(key, {
      depth,
      score: best,
      best: bestMove,
      flag: best <= origAlpha ? -1 : best >= beta ? 1 : 0,
    });
    return best;
  }

  function searchBestMove(board, side, level, timeLimitOverride) {
    const cfg = LEVELS[level] || LEVELS.normal;
    const work = board.slice();
    const rootMoves = generateLegalMoves(work, side);
    if (rootMoves.length === 0) {
      return { from: -1, to: -1, score: -MATE, depth: 0, nodes: 0 };
    }
    orderMoves(work, rootMoves, null);

    const deadline = Date.now() + (timeLimitOverride || cfg.timeLimit);
    const tt = new Map();
    const counter = { n: 0 };
    let best = rootMoves[0];
    let bestScore = -INF;
    let completedDepth = 0;

    for (let depth = 1; depth <= cfg.maxDepth; depth++) {
      if (depth > 1 && Date.now() > deadline) break;
      let alpha = -INF;
      const beta = INF;
      const scored = [];
      let iterationBest = rootMoves[0];
      let iterationScore = -INF;
      let aborted = false;

      for (let i = 0; i < rootMoves.length; i++) {
        const m = rootMoves[i];
        const captured = makeMove(work, m);
        const score = -negamax(work, depth - 1, -beta, -alpha, opponent(side), deadline, tt, cfg.quiescence, 1, counter);
        unmakeMove(work, m, captured);
        scored.push({ move: m, score });
        if (score > iterationScore) {
          iterationScore = score;
          iterationBest = m;
        }
        if (score > alpha) alpha = score;
        if ((counter.n & 1023) === 0 && Date.now() > deadline) {
          aborted = true;
          break;
        }
      }

      if (aborted && completedDepth > 0) break;
      best = iterationBest;
      bestScore = iterationScore;
      completedDepth = depth;

      // 简单难度从接近最优的着法中随机挑选，降低棋力
      if (cfg.randomness > 0 && depth === cfg.maxDepth) {
        const candidates = scored.filter(function (s) { return s.score >= iterationScore - cfg.randomness; });
        if (candidates.length > 1) {
          const pick = candidates[Math.floor(Math.random() * candidates.length)];
          best = pick.move;
          bestScore = pick.score;
        }
      }

      // 把本轮最佳着法排到前面，提升下一轮剪枝效率
      rootMoves.sort(function (a, b) {
        if (a === best) return -1;
        if (b === best) return 1;
        return (b._order || 0) - (a._order || 0);
      });
      if (Date.now() > deadline) break;
    }

    return {
      from: best.from,
      to: best.to,
      score: bestScore,
      depth: completedDepth,
      nodes: counter.n,
    };
  }

  function getGameStatus(board, sideToMove, positionCounts, halfmoveClock) {
    const legal = generateLegalMoves(board, sideToMove);
    if (legal.length === 0) {
      return isInCheck(board, sideToMove)
        ? { type: 'checkmate', winner: opponent(sideToMove), inCheck: true }
        : { type: 'stalemate', winner: opponent(sideToMove), inCheck: false }; // 困毙判负
    }
    if (positionCounts && positionCounts[boardKey(board)] >= 3) {
      return { type: 'draw', winner: '', inCheck: false, reason: 'repetition' };
    }
    if (halfmoveClock >= 120) {
      return { type: 'draw', winner: '', inCheck: false, reason: 'fifty' };
    }
    return {
      type: isInCheck(board, sideToMove) ? 'check' : 'playing',
      winner: '',
      inCheck: isInCheck(board, sideToMove),
    };
  }

  return {
    W, H, SIZE, RED, BLACK, VALUE, LEVELS,
    initialBoard,
    opponent,
    sideOf,
    inBoard,
    inPalace,
    ownHalf,
    crossedRiver,
    makeMove,
    unmakeMove,
    applyMove,
    findKing,
    kingsFace,
    generatePseudoMoves,
    generateLegalMoves,
    isInCheck,
    boardKey,
    boardHash,
    evaluate,
    searchBestMove,
    getGameStatus,
  };
}

if (typeof window !== 'undefined') window.XiangqiEngine = XiangqiEngine;
