/* Sudoku · Standard Vibeware
   Board model: vals[81] (0 = empty), origin[81] (0 empty, 1 user clue, 2 solver fill).
   Pencil marks are recomputed from scratch after every change; the panel explains them. */

(function () {
"use strict";

/* ---------- geometry ---------- */

const ROWS = [], COLS = [], BOXES = [];
for (let k = 0; k < 9; k++) { ROWS.push([]); COLS.push([]); BOXES.push([]); }
for (let i = 0; i < 81; i++) {
    const r = Math.floor(i / 9), c = i % 9;
    ROWS[r].push(i);
    COLS[c].push(i);
    BOXES[Math.floor(r / 3) * 3 + Math.floor(c / 3)].push(i);
}
const PEERS = [];
for (let i = 0; i < 81; i++) {
    const r = Math.floor(i / 9), c = i % 9, b = Math.floor(r / 3) * 3 + Math.floor(c / 3);
    PEERS.push([...new Set([...ROWS[r], ...COLS[c], ...BOXES[b]])].filter(j => j !== i));
}
const rowOf = i => Math.floor(i / 9);
const colOf = i => i % 9;
const boxOf = i => Math.floor(rowOf(i) / 3) * 3 + Math.floor(colOf(i) / 3);
const coord = i => "r" + (rowOf(i) + 1) + "c" + (colOf(i) + 1);
const UNIT_NAMES = ["row", "column", "box"];
const unitsOf = i => [ROWS[rowOf(i)], COLS[colOf(i)], BOXES[boxOf(i)]];

const STORE_KEY = "sv-sudoku-board";

/* ---------- state ---------- */

let vals = new Array(81).fill(0);
let origin = new Array(81).fill(0);   // 0 empty · 1 user clue · 2 solver
let CAND = [];                        // per empty cell: array of digits still possible
let CAND2 = [];                       // marks that survive the basic singles chain
let VF = [];                          // shadow board after the singles chain
let HS = new Set();                   // i*10+d for naked/hidden singles (accent marks)
let CONFLICT = new Set();             // indices involved in a duplicate
let hoverIdx = null, focusIdx = null;

/* ---------- dom ---------- */

const grid = document.getElementById("grid");
const side = document.querySelector(".side");
const statusEl = document.getElementById("status");
const panel = document.getElementById("panel");
const palette = document.getElementById("palette");
const grip = document.getElementById("grip");
const palInputs = [...document.querySelectorAll("#palGrid input")];
const palClear = document.getElementById("palClear");
const finalizeBtn = document.getElementById("finalizeBtn");
const solveBtn = document.getElementById("solveBtn");
const clearBtn = document.getElementById("clearBtn");
const randomBtn = document.getElementById("randomBtn");

const cellEls = [];
for (let i = 0; i < 81; i++) {
    const el = document.createElement("div");
    el.className = "cell";
    el.dataset.i = i;
    el.setAttribute("role", "gridcell");
    el.tabIndex = i === 0 ? 0 : -1;
    const r = rowOf(i), c = colOf(i);
    if (c % 3 === 2 && c !== 8) el.classList.add("brb");
    if (r % 3 === 2 && r !== 8) el.classList.add("bbb");
    grid.appendChild(el);
    cellEls.push(el);
}

/* ---------- state computation ---------- */

// the board after every naked/hidden single has been resolved (singles only,
// no guessing) — the endpoint of what the marks can show without committing
function basicResolve() {
    const v = [...vals];
    let changed = true;
    while (changed) {
        changed = false;
        const cand = [];
        for (let i = 0; i < 81; i++) {
            if (v[i]) { cand[i] = []; continue; }
            const c = [];
            for (let d = 1; d <= 9; d++) if (!PEERS[i].some(p => v[p] === d)) c.push(d);
            cand[i] = c;
        }
        for (let i = 0; i < 81; i++) if (!v[i] && cand[i].length === 1) { v[i] = cand[i][0]; changed = true; }
        for (let i = 0; i < 81; i++) {
            if (v[i]) continue;
            for (const d of cand[i]) {
                const soleHome = unitsOf(i).some(u => {
                    const homes = u.filter(j => !v[j] && cand[j].includes(d));
                    return homes.length === 1 && homes[0] === i;
                });
                if (soleHome) { v[i] = d; changed = true; break; }
            }
        }
    }
    return v;
}

function computeState() {
    CAND = [];
    CONFLICT = new Set();
    for (let i = 0; i < 81; i++) {
        if (!vals[i]) continue;
        for (const p of PEERS[i]) if (vals[p] === vals[i]) { CONFLICT.add(i); CONFLICT.add(p); }
    }
    for (let i = 0; i < 81; i++) {
        if (vals[i]) { CAND[i] = []; continue; }
        const c = [];
        for (let d = 1; d <= 9; d++) if (!PEERS[i].some(p => vals[p] === d)) c.push(d);
        CAND[i] = c;
    }
    // accent marks: a digit that is this cell's only mark, or has no other home in a unit
    HS = new Set();
    for (let i = 0; i < 81; i++) {
        if (vals[i] || CAND[i].length === 0) continue;
        if (CAND[i].length === 1) { HS.add(i * 10 + CAND[i][0]); continue; }
        for (const d of CAND[i]) {
            const homes = unitsOf(i).filter(u => !u.some(j => j !== i && !vals[j] && CAND[j].includes(d)));
            if (homes.length) HS.add(i * 10 + d);
        }
    }
    // second tier: run the full singles chain on a shadow board; a mark that
    // does not survive the chain is pending resolve
    VF = basicResolve();
    CAND2 = [];
    for (let i = 0; i < 81; i++) {
        if (vals[i] || deducedDigit(i)) { CAND2[i] = []; continue; }
        if (VF[i]) { CAND2[i] = [VF[i]]; continue; }
        const c = [];
        for (let d = 1; d <= 9; d++) if (!PEERS[i].some(p => VF[p] === d)) c.push(d);
        CAND2[i] = c;
    }
}

/* ---------- rendering ---------- */

// The digit this empty cell is forced to by the marks, if any:
// a lone remaining mark, or a mark with no other home in one of the cell's units.
function deducedDigit(i) {
    if (vals[i] || !CAND[i].length) return 0;
    if (CAND[i].length === 1) return CAND[i][0];
    let found = 0;
    for (const d of CAND[i]) {
        if (HS.has(i * 10 + d)) { if (found) return 0; found = d; }
    }
    return found;
}

function render() {
    for (let i = 0; i < 81; i++) {
        const el = cellEls[i], v = vals[i];
        if (v) {
            const cls = origin[i] === 2 ? "auto" : "given";
            el.innerHTML = '<span class="big ' + cls + '">' + v + "</span>";
        } else {
            const ded = deducedDigit(i);
            if (ded) {
                el.innerHTML = '<span class="big deduced">' + ded + "</span>";
            } else {
                let html = "";
                for (const d of CAND[i]) {
                    const sec = !CAND2[i].includes(d);
                    const rr = Math.ceil(d / 3), cc = ((d - 1) % 3) + 1;
                    html += '<span class="mk' + (sec ? " sec" : (HS.has(i * 10 + d) ? " hs" : "")) +
                        '" style="grid-area:' + rr + " / " + cc + '">' + d + "</span>";
                }
                el.innerHTML = html ? '<div class="marks">' + html + "</div>" : "";
            }
        }
        el.classList.toggle("conflict", CONFLICT.has(i));
        el.classList.toggle("solved-cell", origin[i] === 2 && !!v && !CONFLICT.has(i));
        el.setAttribute("aria-label", ariaFor(i));
    }
}

function ariaFor(i) {
    const base = "Row " + (rowOf(i) + 1) + ", column " + (colOf(i) + 1) + ". ";
    const v = vals[i];
    if (v) return base + (origin[i] === 2 ? "Solver filled " : "Clue ") + v + ".";
    const ded = deducedDigit(i);
    if (ded) return base + "Single answer " + ded + ".";
    return base + (CAND[i].length ? "Marks " + CAND[i].join(", ") + "." : "No possible digits.");
}

function updateStatus() {
    const filled = vals.filter(Boolean).length;
    let html = filled + " of 81 filled";
    if (filled === 81 && !CONFLICT.size) html = '<span class="good">Solved.</span>';
    else if (CONFLICT.size) html += ' · <span class="err">' + CONFLICT.size + " cell" +
        (CONFLICT.size > 1 ? "s" : "") + " in conflict</span>";
    statusEl.innerHTML = html;
}

function recompute() {
    computeState();
    render();
    updateStatus();
    refreshInspect();
    save();
}

/* ---------- inspection panel + board highlights ---------- */

function reasonsFor(i, d, board) {
    const parts = [];
    unitsOf(i).forEach((u, k) => {
        const hits = u.filter(j => board[j] === d);
        if (hits.length) parts.push(UNIT_NAMES[k] + " " + (k === 2 ? boxOf(i) + 1 : k === 0 ? rowOf(i) + 1 : colOf(i) + 1) +
            " has " + d + " at " + hits.map(j => coord(j) + (vals[j] ? "" : " (resolved)")).join(", "));
    });
    return parts.join(" · ");
}

function hiddenNotes(i, d) {
    const homes = unitsOf(i).filter(u => !u.some(j => j !== i && !vals[j] && CAND[j].includes(d)));
    if (!homes.length) return "";
    const names = homes.map((u, k) => UNIT_NAMES[k] + " " + (k === 0 ? rowOf(i) + 1 : k === 1 ? colOf(i) + 1 : boxOf(i) + 1));
    return ' <span class="note">only spot in ' + names.join(", ") + "</span>";
}

function renderPanel(i) {
    if (i == null) {
        panel.innerHTML =
            '<p class="intro">Pencil marks list the digits that no row, column, or box rule blocks.</p>' +
            '<p class="intro">Hover or focus an empty cell to see, digit by digit, what blocks the rest.</p>';
        return;
    }
    const v = vals[i];
    const where = "Row " + (rowOf(i) + 1) + ", column " + (colOf(i) + 1);
    if (v) {
        const kind = origin[i] === 2 ? "solver" : "clue";
        let html = '<p class="where">' + where + " holds " + v + " (" + kind + ").</p>";
        html += '<p class="intro">Highlighted: its row, column, box, and every other ' + v + ".</p>";
        if (CONFLICT.has(i)) {
            const others = PEERS[i].filter(p => vals[p] === v).map(coord).join(", ");
            html += '<p class="intro"><strong>Conflict:</strong> ' + others + " repeats " + v + ".</p>";
        }
        panel.innerHTML = html;
        return;
    }
    const ded = deducedDigit(i);
    let html;
    if (ded) html = '<p class="where">' + where + " · resolved: " + ded + "</p>";
    else html = '<p class="where">' + where + " · " + CAND[i].length + " mark" + (CAND[i].length === 1 ? "" : "s") + "</p>";
    for (let d = 1; d <= 9; d++) {
        const fits = CAND2[i].includes(d);
        const pending = !fits && CAND[i].includes(d);
        let why;
        if (fits) {
            why = "fits";
            if (CAND[i].length === 1) why += ' <span class="note">only mark left</span>';
            else why += hiddenNotes(i, d);
        } else if (pending) {
            why = "pending resolve · " + (reasonsFor(i, d, VF) || ("this cell resolves to " + VF[i]));
        } else {
            why = "blocked · " + reasonsFor(i, d, vals);
        }
        html += '<div class="pline ' + (fits ? "fit" : pending ? "sec" : "") + '"><span class="d">' + d + '</span><span class="why">' + why + "</span></div>";
    }
    panel.innerHTML = html;
}

function clearHi() {
    for (const el of cellEls) el.classList.remove("hl", "same");
}

function highlightUnits(i) {
    clearHi();
    for (const u of unitsOf(i)) for (const j of u) cellEls[j].classList.add("hl");
    if (vals[i]) for (const j of PEERS[i]) if (vals[j] === vals[i]) cellEls[j].classList.add("same");
    cellEls[i].classList.add("same");
}

function refreshInspect() {
    const i = hoverIdx != null ? hoverIdx : focusIdx;
    const on = i != null;
    side.classList.toggle("inspecting", on);
    panel.classList.toggle("inspect", on);
    if (i == null) { clearHi(); renderPanel(null); }
    else { renderPanel(i); highlightUnits(i); }
}

/* ---------- cell events ---------- */

for (let i = 0; i < 81; i++) {
    const el = cellEls[i];
    el.addEventListener("pointerenter", () => { hoverIdx = i; refreshInspect(); });
    el.addEventListener("pointerleave", () => { if (hoverIdx === i) hoverIdx = null; refreshInspect(); });
    el.addEventListener("focus", () => {
        focusIdx = i;
        for (const c of cellEls) c.tabIndex = -1;
        el.tabIndex = 0;
        refreshInspect();
    });
    el.addEventListener("blur", () => { if (focusIdx === i) { focusIdx = null; refreshInspect(); } });
    el.addEventListener("click", () => el.focus());
}

/* ---------- keyboard ---------- */

document.addEventListener("keydown", e => {
    // Escape leaves inspection mode so the stamp + buttons come back
    if (e.key === "Escape") {
        const el = document.activeElement;
        if (el && el.classList && el.classList.contains("cell")) { el.blur(); return; }
    }
    const t = e.target;
    if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA")) {
        // arrow navigation inside the stamp palette
        const k = palInputs.indexOf(t);
        if (k >= 0 && e.key.startsWith("Arrow")) {
            const map = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -3, ArrowDown: 3 };
            const n = k + map[e.key];
            if (n >= 0 && n < 9) { palInputs[n].focus(); e.preventDefault(); }
        }
        return;
    }
    const el = document.activeElement;
    const i = el && el.classList && el.classList.contains("cell") ? +el.dataset.i : null;
    if (i == null) return;
    if (/^[1-9]$/.test(e.key)) { setCell(i, +e.key); e.preventDefault(); }
    else if (e.key === "0" || e.key === "Backspace" || e.key === "Delete") { setCell(i, 0); e.preventDefault(); }
    else if (e.key.startsWith("Arrow")) {
        const map = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0] };
        const [dr, dc] = map[e.key];
        const r = Math.min(8, Math.max(0, rowOf(i) + dr));
        const c = Math.min(8, Math.max(0, colOf(i) + dc));
        cellEls[r * 9 + c].focus();
        e.preventDefault();
    }
});

function setCell(i, v) {
    vals[i] = v;
    origin[i] = v ? 1 : 0;
    recompute();
}

/* ---------- stamp palette ---------- */

palInputs.forEach(inp => {
    inp.addEventListener("input", () => {
        const clean = inp.value.replace(/\D/g, "").slice(-1);
        if (inp.value !== clean) inp.value = clean;
    });
});

grip.addEventListener("dragstart", e => {
    e.dataTransfer.setData("text/plain", "sv-stamp");
    e.dataTransfer.effectAllowed = "copy";
    try { e.dataTransfer.setDragImage(palette, palette.offsetWidth / 2, palette.offsetHeight / 2); } catch (err) { /* default image is fine */ }
});

let dropBox = -1;
function setDropBox(b) {
    if (b === dropBox) return;
    if (dropBox >= 0) for (const j of BOXES[dropBox]) cellEls[j].classList.remove("drop-hl");
    dropBox = b;
    if (b >= 0) for (const j of BOXES[b]) cellEls[j].classList.add("drop-hl");
}

grid.addEventListener("dragover", e => {
    const cell = e.target.closest(".cell");
    if (!cell) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
    setDropBox(boxOf(+cell.dataset.i));
});
grid.addEventListener("dragleave", e => {
    if (!grid.contains(e.relatedTarget)) setDropBox(-1);
});
grid.addEventListener("drop", e => {
    const cell = e.target.closest(".cell");
    if (!cell) return;
    e.preventDefault();
    setDropBox(-1);
    stampBox(boxOf(+cell.dataset.i));
});
document.addEventListener("dragend", () => setDropBox(-1));

function stampBox(b) {
    for (let k = 0; k < 9; k++) {
        const j = BOXES[b][k];
        const v = +palInputs[k].value || 0;
        vals[j] = v;
        origin[j] = v ? 1 : 0;
    }
    recompute();
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
        for (const j of BOXES[b]) {
            cellEls[j].classList.add("pulse");
            cellEls[j].addEventListener("animationend", () => cellEls[j].classList.remove("pulse"), { once: true });
        }
    }
}

palClear.addEventListener("click", () => palInputs.forEach(inp => (inp.value = "")));

/* ---------- solver ---------- */

function backtrack(v) {
    let best = -1, bestC = null;
    for (let i = 0; i < 81; i++) {
        if (v[i]) continue;
        const c = [];
        for (let d = 1; d <= 9; d++) if (!PEERS[i].some(p => v[p] === d)) c.push(d);
        if (!c.length) return null;
        if (!bestC || c.length < bestC.length) { best = i; bestC = c; if (c.length === 1) break; }
    }
    if (best < 0) return v;
    for (const d of bestC) {
        v[best] = d;
        const r = backtrack(v);
        if (r) return r;
    }
    v[best] = 0;
    return null;
}

/* write every cell whose marks force a single answer into the board;
   marks then recompute, so repeated clicks keep resolving new singles */
finalizeBtn.addEventListener("click", () => {
    const done = [];
    for (let i = 0; i < 81; i++) {
        const d = deducedDigit(i);
        if (d) { vals[i] = d; origin[i] = 2; done.push(i); }
    }
    if (!done.length) {
        statusEl.innerHTML = 'Nothing is resolved yet: every empty cell still has multiple marks.';
        return;
    }
    recompute();
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
        for (const j of done) {
            cellEls[j].classList.add("pulse");
            cellEls[j].addEventListener("animationend", () => cellEls[j].classList.remove("pulse"), { once: true });
        }
    }
    statusEl.innerHTML = '<span class="good">Finalized ' + done.length + '.</span> ' + statusEl.innerHTML;
});

solveBtn.addEventListener("click", () => {
    if (CONFLICT.size) {
        statusEl.innerHTML = '<span class="err">Fix the red digits first: they repeat in a row, column, or box.</span>';
        return;
    }
    const v = [...vals];
    const r = backtrack(v);
    if (!r) {
        statusEl.innerHTML = '<span class="err">No solution exists for this position.</span>';
        return;
    }
    for (let i = 0; i < 81; i++) if (!vals[i]) { vals[i] = r[i]; origin[i] = 2; }
    recompute();
});

/* ---------- clear (two-step) + example ---------- */

let clearArmUntil = 0, clearTimer = null;
clearBtn.addEventListener("click", () => {
    if (Date.now() < clearArmUntil) {
        vals.fill(0); origin.fill(0);
        clearArmUntil = 0;
        clearBtn.textContent = "Clear board";
        clearBtn.classList.remove("warn");
        recompute();
    } else {
        clearArmUntil = Date.now() + 3500;
        clearBtn.textContent = "Really clear everything?";
        clearBtn.classList.add("warn");
        clearTimeout(clearTimer);
        clearTimer = setTimeout(() => {
            clearArmUntil = 0;
            clearBtn.textContent = "Clear board";
            clearBtn.classList.remove("warn");
        }, 3600);
    }
});

/* ---------- random puzzle generation ---------- */

function shuffled(arr) {
    const a = [...arr];
    for (let k = a.length - 1; k > 0; k--) {
        const j = Math.floor(Math.random() * (k + 1));
        [a[k], a[j]] = [a[j], a[k]];
    }
    return a;
}

// a complete valid grid: the classic shift pattern, then row/band/column/stack
// shuffles and a digit remapping — all preserve validity
function randomSolvedGrid() {
    const g = new Array(81);
    for (let r = 0; r < 9; r++)
        for (let c = 0; c < 9; c++)
            g[r * 9 + c] = ((3 * (r % 3) + Math.floor(r / 3) + c) % 9) + 1;
    const rowOrder = shuffled([0, 1, 2]).flatMap(b => shuffled([0, 1, 2]).map(r => b * 3 + r));
    const colOrder = shuffled([0, 1, 2]).flatMap(b => shuffled([0, 1, 2]).map(c => b * 3 + c));
    const remap = shuffled([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    const out = new Array(81);
    for (let r = 0; r < 9; r++)
        for (let c = 0; c < 9; c++)
            out[r * 9 + c] = remap[g[rowOrder[r] * 9 + colOrder[c]] - 1];
    return out;
}

// counts solutions up to `cap` (MRV backtracking with early exit)
function countSolutions(v, cap) {
    let count = 0;
    (function bt() {
        let best = -1, bestC = null;
        for (let i = 0; i < 81; i++) {
            if (v[i]) continue;
            const c = [];
            for (let d = 1; d <= 9; d++) if (!PEERS[i].some(p => v[p] === d)) c.push(d);
            if (!c.length) return;
            if (!bestC || c.length < bestC.length) { best = i; bestC = c; if (c.length === 1) break; }
        }
        if (best < 0) { count++; return; }
        for (const d of bestC) {
            v[best] = d;
            bt();
            v[best] = 0;
            if (count >= cap) return;
        }
    })();
    return count;
}

// remove digits in random order, keeping each removal only while the
// solution stays unique; lands around 36-41 clues
function generatePuzzle() {
    const puzzle = randomSolvedGrid();
    const target = 36 + Math.floor(Math.random() * 6);
    let clues = 81;
    for (const i of shuffled([...Array(81).keys()])) {
        if (clues <= target) break;
        const saved = puzzle[i];
        puzzle[i] = 0;
        if (countSolutions([...puzzle], 2) === 1) clues--;
        else puzzle[i] = saved;
    }
    return { puzzle, clues };
}

randomBtn.addEventListener("click", () => {
    const { puzzle, clues } = generatePuzzle();
    for (let i = 0; i < 81; i++) { vals[i] = puzzle[i]; origin[i] = puzzle[i] ? 1 : 0; }
    recompute();
    statusEl.innerHTML = '<span class="good">New puzzle · ' + clues + " clues.</span> " + statusEl.innerHTML;
});

/* ---------- persistence ---------- */

function save() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify({ v: vals, o: origin })); } catch (err) { /* storage unavailable */ }
}
function load() {
    try {
        const d = JSON.parse(localStorage.getItem(STORE_KEY));
        if (d && Array.isArray(d.v) && d.v.length === 81 && Array.isArray(d.o) && d.o.length === 81) {
            vals = d.v.map(n => (+n || 0));
            origin = d.o.map((n, idx) => (vals[idx] ? (n === 2 ? 2 : 1) : 0));
            return true;
        }
    } catch (err) { /* corrupted or unavailable storage */ }
    return false;
}

/* ---------- init ---------- */

if (!load()) renderPanel(null);
recompute();
if (!vals.some(Boolean)) renderPanel(null);

})();
