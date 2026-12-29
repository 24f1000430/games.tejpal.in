// ---------- Rules (no drawing or input, so they can run without a page) ----------

export const COLS = 10;
export const HIDDEN = 2; // rows above the visible board, where pieces appear
export const ROWS = 20 + HIDDEN;
const LOCK_MS = 500;
const MAX_LOCK_RESETS = 15;
const SOFT_DROP_MS = 45;
const SOFT_DROP_DELAY_MS = 140; // after the first row, so a tap moves exactly one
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
    this.locks = 0;
    this.lastLock = null; // what the last lock did, for the animations
    this.spawns = 0;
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
    this.spawns++;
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

  /** Moves down one row, which also gives a fresh lock delay. */
  descend() {
    this.piece.y++;
    if (this.softDrop) this.score++;
    if (this.piece.y > this.lowestY) {
      this.lowestY = this.piece.y;
      this.lockClock = 0;
      this.lockResets = 0;
    }
  }

  setSoftDrop(on) {
    if (this.over || on === this.softDrop) return;
    this.softDrop = on;
    // Start timing afresh. Otherwise time already spent waiting for the next
    // normal row would turn into a burst of fast ones.
    this.fallClock = 0;
    if (!on) return;
    if (!this.grounded) this.descend();
    const delay = Math.min(SOFT_DROP_DELAY_MS, this.fallMs);
    this.fallClock = Math.min(0, SOFT_DROP_MS - delay);
  }

  hardDrop() {
    if (this.over) return;
    const y = this.landingY;
    const distance = y - this.piece.y;
    this.score += 2 * distance;
    this.piece.y = y;
    this.lock(distance);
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
        this.descend();
      }
      if (this.grounded) this.fallClock = 0;
      return;
    }
    this.lockClock += ms;
    if (this.lockClock >= LOCK_MS || this.lockResets >= MAX_LOCK_RESETS) this.lock();
  }

  lock(dropped = 0) {
    const cells = this.cells();
    for (const [x, y] of cells) this.board[y][x] = this.piece.type;
    this.locks++;
    const cleared = this.board.flatMap((row, y) => (row.every(Boolean) ? [y] : []));

    const count = cleared.length;
    this.score += LINE_SCORES[count] * this.level;
    this.lines += count;
    this.lastLock = { type: this.piece.type, cells, dropped, cleared, board: this.board };
    const kept = this.board.filter((row) => !row.every(Boolean));
    this.board = [...Array.from({ length: count }, () => Array(COLS).fill(null)), ...kept];

    if (cells.every(([, y]) => y < HIDDEN)) this.over = true;
    else this.spawn(this.takeNext());
  }
}

// ---------- Page: drawing, input, high score ----------

const STORAGE_KEY = "tetris:highScore";
const REPEAT_DELAY_MS = 150;
const REPEAT_MS = 40;
const WIPE_MS = 170; // cleared rows vanish from the middle outwards...
const FALL_MS = 150; // ...then the rows above fall into place
const TRAIL_MS = 180;
const ENDING_MS = 650;

// Four LCD shades, light to dark.
const LCD = ["#c9d58c", "#9bad62", "#55702f", "#1c2b17"];
// With no colour to tell pieces apart, each has its own block: [fill, mark, mark colour].
const BLOCKS = {
  I: [LCD[2], "bar", LCD[1]],
  J: [LCD[1], "dot", LCD[3]],
  L: [LCD[2], "dot", LCD[0]],
  O: [LCD[0], "dot", LCD[3]],
  S: [LCD[1], "ring", LCD[0]],
  T: [LCD[3], "ring", LCD[1]],
  Z: [LCD[3], "dot", LCD[0]],
};
const LINE_NAMES = ["", "", "Double", "Triple", "Tetris!"];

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
  KeyP: "start",
  Escape: "start",
  Enter: "start",
};
const PAD_ACTIONS = { left: "left", right: "right", down: "down", up: "drop" };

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

const easeOut = (t) => 1 - (1 - t) ** 3;

function startPage() {
  const el = (id) => document.getElementById(id);
  const board = el("board");
  const overlay = el("overlay");
  const pad = el("pad");
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");

  let game = null;
  let phase = "ready"; // ready, playing, paused, ending, over
  let best = loadBest();
  let beatBest = false;
  let shownScore = 0; // counts up towards the real score
  let lastFrame = 0;
  let phaseStart = 0;
  let repeat = null; // { dx, wait } while left or right is held

  // Animation state, reset for each game.
  let view; // where the falling piece is drawn; it glides towards the real position
  let effect; // the last lock: trail, bump and row clear
  let banner; // short message over the board
  let seenLocks;
  let seenLevel;

  function resetAnimation() {
    view = { spawn: -1, x: 0, y: 0 };
    effect = null;
    banner = null;
    seenLocks = 0;
    seenLevel = 1;
    shownScore = 0;
  }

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

  /** One block, centred on (cx, cy). Scale below 1 is used while a row vanishes. */
  function drawBlock(ctx, type, cx, cy, size, scale = 1) {
    const [fill, mark, markColor] = BLOCKS[type];
    const s = Math.round(size * scale) - 1;
    if (s < 2) return;
    const x = Math.round(cx - s / 2);
    const y = Math.round(cy - s / 2);
    const line = Math.max(1, Math.round(s * 0.09));
    ctx.fillStyle = "#1c2b1733"; // LCD pixels float above their backing and cast a faint shadow
    ctx.fillRect(x + line, y + line, s, s);
    ctx.fillStyle = LCD[3];
    ctx.fillRect(x, y, s, s);
    ctx.fillStyle = fill;
    ctx.fillRect(x + line, y + line, s - 2 * line, s - 2 * line);
    const inner = (part, color) => {
      const inset = Math.round(s * part);
      ctx.fillStyle = color;
      ctx.fillRect(x + inset, y + inset, s - 2 * inset, s - 2 * inset);
    };
    if (mark === "dot") inner(0.34, markColor);
    if (mark === "ring") {
      inner(0.24, markColor);
      inner(0.36, fill);
    }
    if (mark === "bar") {
      ctx.fillStyle = markColor;
      ctx.fillRect(x + 2 * line, y + 2 * line, s - 4 * line, Math.max(1, Math.round(s * 0.18)));
    }
  }

  function drawBoard(now, ms) {
    const ctx = prepare(board);
    const size = Math.floor(board.width / COLS);
    const left = Math.floor((board.width - size * COLS) / 2);
    const top = board.height - size * (ROWS - HIDDEN);
    const middleX = (x) => left + (x + 0.5) * size;
    const middleY = (y) => top + (y - HIDDEN + 0.5) * size;

    ctx.fillStyle = "#9bad6266";
    const dot = Math.max(1, Math.round(size * 0.09));
    for (let y = HIDDEN; y < ROWS; y++)
      for (let x = 0; x < COLS; x++) ctx.fillRect(Math.round(middleX(x) - dot / 2), Math.round(middleY(y) - dot / 2), dot, dot);
    if (!game) return;

    const age = effect ? now - effect.start : Infinity;
    const clearing = effect?.cleared.length && age < WIPE_MS + FALL_MS;

    // A hard drop knocks the whole picture down a little.
    ctx.save();
    if (effect?.dropped > 1 && age < 130) ctx.translate(0, Math.sin((age / 130) * Math.PI) * size * 0.16);

    if (effect?.dropped > 1 && age < TRAIL_MS) {
      const tops = new Map();
      for (const [x, y] of effect.cells) tops.set(x, Math.min(y, tops.get(x) ?? ROWS));
      ctx.globalAlpha = 0.55 * (1 - age / TRAIL_MS);
      for (const [x, y] of tops) {
        const from = middleY(Math.max(y - effect.dropped, HIDDEN)) - size / 2;
        const to = middleY(y) - size / 2;
        const fade = ctx.createLinearGradient(0, from, 0, to);
        fade.addColorStop(0, "#55702f00");
        fade.addColorStop(1, "#55702f");
        ctx.fillStyle = fade;
        ctx.fillRect(left + x * size, from, size, Math.max(0, to - from));
      }
      ctx.globalAlpha = 1;
    }

    if (clearing && age < WIPE_MS) {
      effect.board.forEach((row, y) =>
        row.forEach((type, x) => {
          if (!type) return;
          let scale = 1;
          if (effect.cleared.includes(y)) {
            const delay = (Math.abs(x - 4.5) - 0.5) * 0.14;
            scale = 1 - Math.min(1, Math.max(0, (age / WIPE_MS - delay) / 0.44));
          }
          drawBlock(ctx, type, middleX(x), middleY(y), size, scale);
        }),
      );
    } else {
      const fall = clearing ? 1 - easeOut((age - WIPE_MS) / FALL_MS) : 0;
      game.board.forEach((row, y) =>
        row.forEach((type, x) => type && drawBlock(ctx, type, middleX(x), middleY(y - fall * (effect?.shift[y] ?? 0)), size)),
      );
    }

    if (!game.over) {
      const { piece } = game;
      if (view.spawn !== game.spawns || reducedMotion.matches) view = { spawn: game.spawns, x: piece.x, y: piece.y };
      const glide = 1 - Math.exp(-ms / 28);
      view.x += (piece.x - view.x) * glide;
      view.y += (piece.y - view.y) * glide;

      if (!clearing) {
        ctx.strokeStyle = LCD[2];
        ctx.lineWidth = Math.max(1, Math.round(size * 0.08));
        const inset = Math.round(size * 0.16);
        for (const [x, y] of game.cells({ ...piece, y: game.landingY }))
          ctx.strokeRect(left + x * size + inset, middleY(y) - size / 2 + inset, size - 2 * inset, size - 2 * inset);
      }
      for (const [x, y] of shapeCells(piece.type, piece.turns)) drawBlock(ctx, piece.type, middleX(view.x + x), middleY(view.y + y), size);
    }
    ctx.restore();

    if (phase === "ending" || phase === "over") {
      // The board fills from the bottom when the game ends.
      const filled = phase === "over" ? 1 : Math.min(1, (now - phaseStart) / ENDING_MS);
      const rows = Math.ceil(filled * (ROWS - HIDDEN));
      for (let i = 0; i < rows; i++) for (let x = 0; x < COLS; x++) drawBlock(ctx, "J", middleX(x), middleY(ROWS - 1 - i), size);
    } else if (banner && now < banner.until) {
      const t = 1 - (banner.until - now) / banner.length;
      const y = board.height * (0.34 - (reducedMotion.matches ? 0 : 0.05 * easeOut(t)));
      ctx.font = `${Math.round(size * 1.25)}px Silkscreen, monospace`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.globalAlpha = Math.min(1, (1 - t) * 4);
      ctx.fillStyle = LCD[3];
      ctx.fillRect(0, y - size, board.width, size * 2);
      ctx.fillStyle = LCD[0];
      ctx.fillText(banner.text.toUpperCase(), board.width / 2, y);
      ctx.globalAlpha = 1;
    }
  }

  function drawPieces(canvas, types, slots, dim = false) {
    const ctx = prepare(canvas);
    const size = Math.floor(Math.min(canvas.width / 4.3, canvas.height / slots / 2.7));
    ctx.globalAlpha = dim ? 0.35 : 1;
    types.forEach((type, i) => {
      const cells = shapeCells(type);
      const xs = cells.map(([x]) => x);
      const ys = cells.map(([, y]) => y);
      const midX = (Math.min(...xs) + Math.max(...xs)) / 2;
      const midY = (Math.min(...ys) + Math.max(...ys)) / 2;
      const cx = canvas.width / 2;
      const cy = (canvas.height / slots) * (i + 0.5);
      for (const [x, y] of cells) drawBlock(ctx, type, cx + (x - midX) * size, cy + (y - midY) * size, size);
    });
  }

  function setText(id, value) {
    const text = String(value);
    if (el(id).textContent === text) return;
    el(id).textContent = text;
    el(id).classList.toggle("long", text.length > 6);
  }

  function draw(now = performance.now(), ms = 0) {
    drawBoard(now, ms);
    drawPieces(el("next"), game ? game.queue.slice(0, 3) : [], 3);
    drawPieces(el("hold"), game?.held ? [game.held] : [], 1, !game?.canHold);
    const score = game?.score ?? 0;
    shownScore = reducedMotion.matches || phase !== "playing" ? score : shownScore + Math.ceil((score - shownScore) / 4);
    setText("score", shownScore);
    setText("best", best);
    setText("level", game?.level ?? 1);
    setText("lines", game?.lines ?? 0);
  }

  // --- Game flow ---

  function setPhase(next) {
    phase = next;
    phaseStart = performance.now();
    el("led").classList.toggle("on", next === "playing");
  }

  function showOverlay(title, message, button) {
    el("title").textContent = title;
    el("message").textContent = message;
    el("play").textContent = button;
    overlay.hidden = false;
  }

  function play() {
    if (phase === "playing" || phase === "ending") return;
    if (phase !== "paused") {
      game = new Game();
      beatBest = false;
      resetAnimation();
    }
    setPhase("playing");
    overlay.hidden = true;
    document.activeElement?.blur();
    lastFrame = performance.now();
    requestAnimationFrame(frame);
  }

  function pause() {
    if (phase !== "playing") return;
    setPhase("paused");
    releaseAll();
    showOverlay("Paused", "Your game is waiting.", "Resume");
    el("play").focus({ preventScroll: true });
  }

  function finish() {
    setPhase("over");
    showOverlay("Game over", beatBest ? `New best: ${game.score}` : `You scored ${game.score}.`, "Again");
    // Wait before focusing, so a late press of Space doesn't start a new game by accident.
    setTimeout(() => phase === "over" && el("play").focus({ preventScroll: true }), 700);
  }

  function showBanner(text, now) {
    banner = { text, until: now + 900, length: 900 };
  }

  function trackProgress(now) {
    if (game.locks !== seenLocks) {
      seenLocks = game.locks;
      const { cleared } = game.lastLock;
      if (!reducedMotion.matches) {
        // How many rows each row of the new board had to fall.
        const shift = Array(ROWS).fill(0);
        let to = ROWS - 1;
        for (let from = ROWS - 1; from >= 0; from--) if (!cleared.includes(from)) shift[to] = to-- - from;
        effect = { ...game.lastLock, shift, start: now };
      }
      if (LINE_NAMES[cleared.length]) showBanner(LINE_NAMES[cleared.length], now);
      if (cleared.length) buzz(cleared.length > 3 ? 60 : 25);
    }
    if (game.level !== seenLevel) {
      seenLevel = game.level;
      showBanner(`Level ${seenLevel}`, now);
    }
    if (game.score > best) {
      best = game.score;
      beatBest = true;
      saveBest(best);
    }
  }

  function frame(now) {
    if (phase !== "playing" && phase !== "ending") return;
    const ms = Math.min(Math.max(now - lastFrame, 0), 100);
    lastFrame = now;
    if (phase === "playing") {
      if (repeat) {
        repeat.wait -= ms;
        while (repeat.wait <= 0) {
          game.move(repeat.dx);
          repeat.wait += REPEAT_MS;
        }
      }
      game.update(ms);
      trackProgress(now);
      if (game.over) {
        setPhase("ending");
        releaseAll();
      }
    } else if (now - phaseStart >= (reducedMotion.matches ? 0 : ENDING_MS)) {
      finish();
    }
    draw(now, ms);
    requestAnimationFrame(frame);
  }

  // --- Input: keyboard, D-pad and buttons all end up in press() and release() ---

  /** A small tap you can feel, on phones that support it (iPhones don't). */
  function buzz(ms) {
    if (navigator.userActivation?.hasBeenActive) navigator.vibrate?.(ms);
  }

  function press(action) {
    showPressed(action, true);
    if (action === "start") {
      if (phase === "playing") pause();
      // A short wait after game over, so a stray press doesn't skip the score.
      else if (phase !== "over" || performance.now() - phaseStart > 400) play();
      return;
    }
    if (phase !== "playing" || game.over) return;
    if (action === "left" || action === "right") {
      const dx = action === "left" ? -1 : 1;
      game.move(dx);
      repeat = { dx, wait: REPEAT_DELAY_MS };
    }
    if (action === "down") game.setSoftDrop(true);
    if (action === "rotate") game.rotate(1);
    if (action === "rotateBack") game.rotate(-1);
    if (action === "drop") game.hardDrop();
    if (action === "hold") game.hold();
  }

  function release(action) {
    showPressed(action, false);
    if (action === "left" && repeat?.dx === -1) repeat = null;
    if (action === "right" && repeat?.dx === 1) repeat = null;
    if (action === "down") game?.setSoftDrop(false);
  }

  function releaseAll() {
    repeat = null;
    game?.setSoftDrop(false);
    padDirection = null;
    delete pad.dataset.dir;
    for (const lit of document.querySelectorAll(".shell .on:not(.led)")) lit.classList.remove("on");
  }

  /** Moves the matching button on the device, whichever way the action was triggered. */
  function showPressed(action, down) {
    const direction = Object.keys(PAD_ACTIONS).find((d) => PAD_ACTIONS[d] === action);
    if (direction) {
      pad.querySelector(`.${direction}`).classList.toggle("on", down);
      if (down) pad.dataset.dir = direction;
      else if (pad.dataset.dir === direction) delete pad.dataset.dir;
    } else {
      document.querySelector(`[data-action="${action}"]`)?.classList.toggle("on", down);
    }
  }

  addEventListener("keydown", (event) => {
    const action = KEYS[event.code];
    if (!action || event.ctrlKey || event.metaKey || event.altKey) return;
    // Outside play, keys keep their normal jobs (such as Space on the Play button).
    if (phase !== "playing" && action !== "start") return;
    event.preventDefault();
    if (!event.repeat) press(action);
  });
  addEventListener("keyup", (event) => KEYS[event.code] && release(KEYS[event.code]));

  // D-pad: one touch area. The thumb can slide between directions without lifting.
  let padDirection = null;
  let padPointer = null;

  function directionAt(event) {
    const box = pad.getBoundingClientRect();
    const x = event.clientX - (box.left + box.width / 2);
    const y = event.clientY - (box.top + box.height / 2);
    if (Math.hypot(x, y) < box.width * 0.09) return null;
    // Sideways gets a slightly wider share, since it is used most. A direction already held
    // gets a much wider one, so a thumb that drifts while holding doesn't change direction.
    let share = 1.2;
    if (padDirection === "down") share = 0.45;
    else if (padDirection) share = 2.2;
    if (Math.abs(x) * share >= Math.abs(y)) return x < 0 ? "left" : "right";
    return y < 0 ? "up" : "down";
  }

  function steer(direction) {
    if (direction === padDirection) return;
    if (padDirection) release(PAD_ACTIONS[padDirection]);
    padDirection = direction;
    if (!direction) return;
    buzz(8);
    press(PAD_ACTIONS[direction]);
  }

  pad.addEventListener("pointerdown", (event) => {
    event.preventDefault();
    if (padPointer !== null) return;
    padPointer = event.pointerId;
    pad.setPointerCapture(padPointer);
    steer(directionAt(event));
  });
  pad.addEventListener("pointermove", (event) => {
    if (event.pointerId !== padPointer) return;
    const direction = directionAt(event);
    // Dropping can't be undone, so it needs its own press; sliding onto it does nothing.
    if (direction && direction !== "up") steer(direction);
  });
  for (const type of ["pointerup", "pointercancel"]) {
    pad.addEventListener(type, (event) => {
      if (event.pointerId !== padPointer) return;
      padPointer = null;
      steer(null);
    });
  }

  for (const button of document.querySelectorAll("[data-action]")) {
    const { action } = button.dataset;
    button.addEventListener("pointerdown", (event) => {
      event.preventDefault();
      button.setPointerCapture(event.pointerId);
      buzz(8);
      press(action);
    });
    for (const type of ["pointerup", "pointercancel"]) button.addEventListener(type, () => release(action));
    // Assistive technology activates buttons without a pointer press.
    button.addEventListener("click", (event) => {
      if (event.detail !== 0) return;
      press(action);
      release(action);
    });
  }

  // Safari on iPhone zooms in on two quick taps, even where CSS turns touch gestures off.
  // Cancelling the touch itself stops that. Pointer events, which the controls use, still arrive.
  const device = document.querySelector(".device");
  for (const type of ["touchstart", "touchmove", "touchend"]) {
    device.addEventListener(
      type,
      (event) => {
        // The Play button relies on a normal tap, which cancelling would swallow.
        if (event.cancelable && !event.target.closest("#play")) event.preventDefault();
      },
      { passive: false },
    );
  }
  for (const type of ["gesturestart", "dblclick"]) document.addEventListener(type, (event) => event.preventDefault());

  el("play").addEventListener("click", play);
  document.addEventListener("contextmenu", (event) => event.preventDefault());
  addEventListener("blur", pause);
  document.addEventListener("visibilitychange", () => document.hidden && pause());
  new ResizeObserver(() => draw()).observe(board);
  document.fonts?.ready.then(() => draw());
  resetAnimation();
  draw();
}

if (typeof document !== "undefined") startPage();
