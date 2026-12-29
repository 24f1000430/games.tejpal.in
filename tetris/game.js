// ---------- Rules (no drawing or input, so they can run without a page) ----------

export const COLS = 10;
export const HIDDEN = 2; // rows above the visible board, where pieces appear
export const ROWS = 20 + HIDDEN;
const LOCK_MS = 500;
const MAX_LOCK_RESETS = 15;
const SOFT_DROP_MS = 45;
const LINE_SCORES = [0, 100, 300, 500, 800];

export const SHAPES = {
  I: ["....", "####", "....", "...."],
  J: ["#..", "###", "..."],
  L: ["..#", "###", "..."],
  O: ["##", "##"],
  S: [".##", "##.", "..."],
  T: [".#.", "###", "..."],
  Z: ["##.", ".##", "..."],
};

// Offsets to try when a clockwise turn is blocked, by starting rotation (x right, y down).
// Turning back uses the same offsets negated.
const KICKS = [
  [[0, 0], [-1, 0], [-1, -1], [0, 2], [-1, 2]],
  [[0, 0], [1, 0], [1, 1], [0, -2], [1, -2]],
  [[0, 0], [1, 0], [1, -1], [0, 2], [1, 2]],
  [[0, 0], [-1, 0], [-1, 1], [0, -2], [-1, -2]],
];
const I_KICKS = [
  [[0, 0], [-2, 0], [1, 0], [-2, 1], [1, -2]],
  [[0, 0], [-1, 0], [2, 0], [-1, -2], [2, 1]],
  [[0, 0], [2, 0], [-1, 0], [2, -1], [-1, 2]],
  [[0, 0], [1, 0], [-2, 0], [1, 2], [-2, -1]],
];

/** Filled cells of a piece as [x, y] inside its box, after `turns` clockwise turns. */
export function shapeCells(type, turns = 0) {
  const size = SHAPES[type].length;
  const cells = [];
  SHAPES[type].forEach((row, y) => [...row].forEach((c, x) => c === "#" && cells.push([x, y])));
  for (let i = 0; i < turns; i++) for (const cell of cells) [cell[0], cell[1]] = [size - 1 - cell[1], cell[0]];
  return cells;
}

export class Game {
  constructor(random = Math.random) {
    this.random = random;
    this.board = Array.from({ length: ROWS }, () => Array(COLS).fill(null));
    this.queue = [];
    this.held = null;
    this.score = 0;
    this.lines = 0;
    this.over = false;
    this.softDrop = false;
    this.clearedRows = []; // rows removed by the last lock, for the flash effect
    this.locks = 0;
    this.spawn(this.takeNext());
  }

  get level() {
    return Math.floor(this.lines / 10) + 1;
  }

  /** Milliseconds per row at the current level. */
  get fallMs() {
    const n = Math.min(this.level, 20) - 1;
    return 1000 * (0.8 - n * 0.007) ** n;
  }

  takeNext() {
    // Each bag holds all seven pieces once, so no piece stays away for long.
    while (this.queue.length < 7) {
      const bag = Object.keys(SHAPES);
      for (let i = bag.length - 1; i > 0; i--) {
        const j = Math.floor(this.random() * (i + 1));
        [bag[i], bag[j]] = [bag[j], bag[i]];
      }
      this.queue.push(...bag);
    }
    return this.queue.shift();
  }

  spawn(type) {
    this.piece = { type, turns: 0, x: type === "O" ? 4 : 3, y: 0 };
    this.fallClock = 0;
    this.lockClock = 0;
    this.lockResets = 0;
    this.canHold = true;
    if (!this.fits(this.piece)) this.over = true;
    else if (!this.grounded) this.piece.y++;
    this.lowestY = this.piece.y;
  }

  cells(piece = this.piece) {
    return shapeCells(piece.type, piece.turns).map(([x, y]) => [x + piece.x, y + piece.y]);
  }

  fits(piece) {
    return this.cells(piece).every(([x, y]) => x >= 0 && x < COLS && y >= 0 && y < ROWS && !this.board[y][x]);
  }

  get grounded() {
    return !this.fits({ ...this.piece, y: this.piece.y + 1 });
  }

  /** Row the piece would land on. */
  get landingY() {
    let y = this.piece.y;
    while (this.fits({ ...this.piece, y: y + 1 })) y++;
    return y;
  }

  place(change) {
    const next = { ...this.piece, ...change };
    if (this.over || !this.fits(next)) return false;
    this.piece = next;
    // Moving a landed piece buys more time, but only so many times.
    if (this.lockClock > 0) {
      this.lockClock = 0;
      this.lockResets++;
    }
    return true;
  }

  move(dx) {
    return this.place({ x: this.piece.x + dx });
  }

  rotate(dir = 1) {
    const { type, turns, x, y } = this.piece;
    if (type === "O") return false;
    const to = (turns + dir + 4) % 4;
    const table = type === "I" ? I_KICKS : KICKS;
    const kicks = dir > 0 ? table[turns] : table[to].map(([kx, ky]) => [-kx, -ky]);
    return kicks.some(([kx, ky]) => this.place({ turns: to, x: x + kx, y: y + ky }));
  }

  hardDrop() {
    if (this.over) return;
    const y = this.landingY;
    this.score += 2 * (y - this.piece.y);
    this.piece.y = y;
    this.lock();
  }

  hold() {
    if (this.over || !this.canHold) return false;
    const type = this.piece.type;
    this.spawn(this.held ?? this.takeNext());
    this.held = type;
    this.canHold = false;
    return true;
  }

  update(ms) {
    if (this.over) return;
    if (!this.grounded) {
      const interval = this.softDrop ? Math.min(SOFT_DROP_MS, this.fallMs) : this.fallMs;
      this.fallClock += ms;
      while (this.fallClock >= interval && !this.grounded) {
        this.fallClock -= interval;
        this.piece.y++;
        if (this.softDrop) this.score++;
      }
      if (this.piece.y > this.lowestY) {
        this.lowestY = this.piece.y;
        this.lockClock = 0;
        this.lockResets = 0;
      }
      if (this.grounded) this.fallClock = 0;
      return;
    }
    this.lockClock += ms;
    if (this.lockClock >= LOCK_MS || this.lockResets >= MAX_LOCK_RESETS) this.lock();
  }

  lock() {
    const cells = this.cells();
    for (const [x, y] of cells) this.board[y][x] = this.piece.type;
    this.locks++;
    this.clearedRows = this.board.flatMap((row, y) => (row.every(Boolean) ? [y] : []));

    const count = this.clearedRows.length;
    this.score += LINE_SCORES[count] * this.level;
    this.lines += count;
    const kept = this.board.filter((row) => !row.every(Boolean));
    this.board = [...Array.from({ length: count }, () => Array(COLS).fill(null)), ...kept];

    if (cells.every(([, y]) => y < HIDDEN)) this.over = true;
    else this.spawn(this.takeNext());
  }
}

// ---------- Page: drawing, input, high score ----------

const COLORS = { I: "#7fd6d0", J: "#6f9bf0", L: "#ff8259", O: "#f0cf65", S: "#8fd16a", T: "#c792ea", Z: "#f2668b" };
const STORAGE_KEY = "tetris:highScore";
const REPEAT_DELAY_MS = 170;
const REPEAT_MS = 45;
const FLASH_MS = 200;

const KEYS = {
  ArrowLeft: "left",
  ArrowRight: "right",
  ArrowDown: "down",
  ArrowUp: "rotate",
  KeyX: "rotate",
  KeyZ: "rotateBack",
  Space: "drop",
  KeyC: "hold",
  ShiftLeft: "hold",
  ShiftRight: "hold",
  KeyP: "pause",
  Escape: "pause",
};

// Storage can be blocked (private modes, strict settings); the game still works without it.
function loadBest() {
  try {
    return Number(localStorage.getItem(STORAGE_KEY)) || 0;
  } catch {
    return 0;
  }
}

function saveBest(score) {
  try {
    localStorage.setItem(STORAGE_KEY, String(score));
  } catch {}
}

function startPage() {
  const el = (id) => document.getElementById(id);
  const board = el("board");
  const overlay = el("overlay");
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");

  let game = null;
  let phase = "ready"; // ready, playing, paused, over
  let best = loadBest();
  let beatBest = false;
  let lastFrame = 0;
  let seenLocks = 0;
  let flash = { rows: [], until: 0 };
  let repeat = null; // { dx, wait } while left or right is held

  // --- Drawing ---

  /** Sizes a canvas to its element for sharp pixels, then returns a cleared context. */
  function prepare(canvas) {
    const ratio = devicePixelRatio || 1;
    const width = Math.round(canvas.clientWidth * ratio);
    const height = Math.round(canvas.clientHeight * ratio);
    if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height });
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, width, height);
    return ctx;
  }

  function drawCell(ctx, x, y, size, color) {
    const gap = Math.max(1, size * 0.05);
    ctx.fillStyle = color;
    ctx.fillRect(x + gap, y + gap, size - 2 * gap, size - 2 * gap);
    ctx.fillStyle = "#ffffff40";
    ctx.fillRect(x + gap, y + gap, size - 2 * gap, size * 0.12);
  }

  function drawBoard(now) {
    const ctx = prepare(board);
    const size = board.width / COLS;
    ctx.fillStyle = "#1b2b24";
    for (let x = 1; x < COLS; x++) ctx.fillRect(Math.round(x * size), 0, 1, board.height);
    for (let y = 1; y < ROWS - HIDDEN; y++) ctx.fillRect(0, Math.round(y * size), board.width, 1);
    if (!game) return;

    game.board.forEach((row, y) =>
      row.forEach((type, x) => type && drawCell(ctx, x * size, (y - HIDDEN) * size, size, COLORS[type])),
    );
    if (!game.over) {
      const color = COLORS[game.piece.type];
      ctx.strokeStyle = color;
      ctx.lineWidth = Math.max(1, size * 0.07);
      const inset = size * 0.1;
      for (const [x, y] of game.cells({ ...game.piece, y: game.landingY })) {
        ctx.strokeRect(x * size + inset, (y - HIDDEN) * size + inset, size - 2 * inset, size - 2 * inset);
      }
      for (const [x, y] of game.cells()) drawCell(ctx, x * size, (y - HIDDEN) * size, size, color);
    }
    if (now < flash.until) {
      ctx.fillStyle = `rgb(255 255 255 / ${(0.7 * (flash.until - now)) / FLASH_MS})`;
      for (const y of flash.rows) ctx.fillRect(0, (y - HIDDEN) * size, board.width, size);
    }
  }

  function drawPieces(canvas, types, dim = false) {
    const ctx = prepare(canvas);
    const size = canvas.width / 4.4;
    ctx.globalAlpha = dim ? 0.35 : 1;
    types.forEach((type, i) => {
      const cells = shapeCells(type);
      const xs = cells.map(([x]) => x);
      const ys = cells.map(([, y]) => y);
      const left = (canvas.width - (Math.max(...xs) + 1 + Math.min(...xs)) * size) / 2;
      const middle = (canvas.height / types.length) * (i + 0.5);
      const top = middle - ((Math.max(...ys) + 1 + Math.min(...ys)) * size) / 2;
      for (const [x, y] of cells) drawCell(ctx, left + x * size, top + y * size, size, COLORS[type]);
    });
  }

  function draw(now = performance.now()) {
    drawBoard(now);
    drawPieces(el("hold"), game?.held ? [game.held] : [], !game?.canHold);
    drawPieces(el("next"), game ? game.queue.slice(0, 3) : []);
    const stats = { score: game?.score ?? 0, best, level: game?.level ?? 1, lines: game?.lines ?? 0 };
    for (const [id, value] of Object.entries(stats)) {
      const text = String(value);
      if (el(id).textContent !== text) el(id).textContent = text;
    }
  }

  // --- Game flow ---

  function showOverlay(title, message, button) {
    el("title").textContent = title;
    el("message").textContent = message;
    el("play").textContent = button;
    overlay.hidden = false;
  }

  function play() {
    if (phase !== "paused") {
      game = new Game();
      seenLocks = 0;
      beatBest = false;
      flash.until = 0;
    }
    phase = "playing";
    overlay.hidden = true;
    document.activeElement?.blur();
    lastFrame = performance.now();
    requestAnimationFrame(frame);
  }

  function releaseInputs() {
    repeat = null;
    if (game) game.softDrop = false;
  }

  function pause() {
    if (phase !== "playing") return;
    phase = "paused";
    releaseInputs();
    showOverlay("Paused", "Your game is waiting.", "Resume");
    el("play").focus();
  }

  function finish() {
    phase = "over";
    releaseInputs();
    showOverlay("Game over", beatBest ? `New best: ${game.score}` : `You scored ${game.score}.`, "Play again");
    // Wait before focusing, so a late press of Space doesn't start a new game by accident.
    setTimeout(() => phase === "over" && el("play").focus(), 700);
  }

  function trackProgress(now) {
    if (game.locks !== seenLocks) {
      seenLocks = game.locks;
      if (game.clearedRows.length && !reducedMotion.matches) flash = { rows: game.clearedRows, until: now + FLASH_MS };
    }
    if (game.score > best) {
      best = game.score;
      beatBest = true;
      saveBest(best);
    }
  }

  function frame(now) {
    if (phase !== "playing") return;
    const ms = Math.min(Math.max(now - lastFrame, 0), 100);
    lastFrame = now;
    if (repeat) {
      repeat.wait -= ms;
      while (repeat.wait <= 0) {
        game.move(repeat.dx);
        repeat.wait += REPEAT_MS;
      }
    }
    game.update(ms);
    trackProgress(now);
    draw(now);
    if (game.over) finish();
    else requestAnimationFrame(frame);
  }

  // --- Input, shared by keyboard and touch buttons ---

  function press(action) {
    if (action === "pause") return phase === "paused" ? play() : pause();
    if (phase !== "playing" || game.over) return;
    if (action === "left" || action === "right") {
      const dx = action === "left" ? -1 : 1;
      game.move(dx);
      repeat = { dx, wait: REPEAT_DELAY_MS };
    }
    if (action === "down") game.softDrop = true;
    if (action === "rotate") game.rotate(1);
    if (action === "rotateBack") game.rotate(-1);
    if (action === "drop") game.hardDrop();
    if (action === "hold") game.hold();
  }

  function release(action) {
    if (action === "left" && repeat?.dx === -1) repeat = null;
    if (action === "right" && repeat?.dx === 1) repeat = null;
    if (action === "down" && game) game.softDrop = false;
  }

  addEventListener("keydown", (event) => {
    const action = KEYS[event.code];
    if (!action || event.ctrlKey || event.metaKey || event.altKey) return;
    // Outside play, keys keep their normal jobs (such as Space on the Play button).
    if (phase !== "playing" && action !== "pause") return;
    event.preventDefault();
    if (!event.repeat) press(action);
  });
  addEventListener("keyup", (event) => release(KEYS[event.code]));

  for (const button of document.querySelectorAll("[data-action]")) {
    const { action } = button.dataset;
    button.addEventListener("pointerdown", (event) => {
      event.preventDefault();
      button.setPointerCapture(event.pointerId);
      press(action);
    });
    for (const type of ["pointerup", "pointercancel"]) button.addEventListener(type, () => release(action));
    button.addEventListener("contextmenu", (event) => event.preventDefault());
    // Keyboard or assistive-technology activation has no pointer press.
    button.addEventListener("click", (event) => {
      if (event.detail !== 0) return;
      press(action);
      release(action);
    });
  }

  el("play").addEventListener("click", play);
  addEventListener("blur", pause);
  document.addEventListener("visibilitychange", () => document.hidden && pause());
  new ResizeObserver(() => draw()).observe(board);
  draw();
}

if (typeof document !== "undefined") startPage();
