let canvas = null;
let ctx = null;

function getCtx() {
    // Si la page n'est pas encore prête, on attend la frame suivante
    if (!document.body) return null;

    if (!canvas) {
        canvas = document.createElement("canvas");
        canvas.style.position = "fixed";
        canvas.style.top = "0";
        canvas.style.left = "0";
        canvas.style.width = "100vw";
        canvas.style.height = "100vh";
        canvas.style.pointerEvents = "none";
        canvas.style.zIndex = "999999";
        document.body.appendChild(canvas);
        ctx = canvas.getContext("2d"); // Le "pinceau" 2D
    }

    // Garde la résolution interne calée sur la fenêtre
    if (canvas.width !== window.innerWidth || canvas.height !== window.innerHeight) {
        canvas.width = window.innerWidth;
        canvas.height = window.innerHeight;
    }

    return ctx;
}

getCtx()


function drawDebug(me, obstacles, heads, dangersTime, bestDir, bestScore) {
    const c = getCtx();
    const w = canvas.width;
    const h = canvas.height;
    const cx = w / 2;
    const cy = h / 2;
    const zoom = window.gsc || 1;
    const cellPx = gridSize * zoom;

    c.clearRect(0, 0, w, h);

    for (let gx = -DEPTH; gx <= DEPTH; gx++) {
        for (let gy = -DEPTH; gy <= DEPTH; gy++) {
            const idx = (gx + DEPTH) * LINE_SIZE + (gy + DEPTH);
            const px = cx + (gx - 0.5) * cellPx;
            const py = cy + (gy - 0.5) * cellPx;



            c.strokeStyle = "rgba(0, 0, 0, 1";
            c.lineWidth = 2;
            c.strokeRect(px, py, cellPx, cellPx);

            if (obstacles[idx]) {
                c.fillStyle = "rgba(255, 0, 0, 0.65";
                c.fillRect(px, py, cellPx, cellPx);
            }

            const t = dangerTime[idx];

            if (t !== Infinity) {
                const urgency = Math.max(0.15, 1 - dangerTime[idx] / DEPTH);
                c.fillStyle = `rgba(255, 165, 0, ${urgency * 0.1})`;
                c.fillRect(px, py, cellPx, cellPx);
            }


            if (bestDir !== null) {
                const targetAng = bestDir * (Math.PI / 4);
                c.strokeStyle = "#006eff";
                c.lineWidth = 5;
                c.beginPath();
                c.moveTo(cx, cy);
                c.lineTo(cx + Math.cos(targetAng) * 140, cy + Math.sin(targetAng) * 140);
                c.stroke();
            }
        }
    }

}





const DEBUG = true;


const GRID_SQ_FACTOR = 50
const DEPTH = 9
const FEAR_RATE = 5
const SECTORS = 16
const BODY_RADIUS_FACTOR = 14.5
const SAFETY_MARGIN = 10


const GRID_SZ_FACTOR = (DEPTH + 1) * GRID_SQ_FACTOR
const LINE_SIZE = DEPTH * 2 + 1;
const TOTAL_CELLS = LINE_SIZE * LINE_SIZE
const centerIdx = LINE_SIZE * DEPTH + DEPTH

console.log(GRID_SZ_FACTOR, "pixels of range")

const DIRS_X = [1, 1, 0, -1, -1, -1, 0, 1];
const DIRS_Y = [0, 1, 1, 1, 0, -1, -1, -1];
const CROSS_X = [0, 1, -1, 0, 0];
const CROSS_Y = [0, 0, 0, 1, -1];

let gridSize = GRID_SQ_FACTOR
let invGridSize = 1 / GRID_SQ_FACTOR
const grid = new Float32Array(TOTAL_CELLS);
const obstacles = new Uint8Array(TOTAL_CELLS);
const dangerTime = new Float32Array(TOTAL_CELLS);
















const visits = new Uint8Array(TOTAL_CELLS);
function bestPath(x, y, dir, depth, time=0) {
    const idx = (x + DEPTH) * LINE_SIZE + y + DEPTH;
    if (obstacles[idx]) return -1000000000 - depth * 10000
    

    if (dangerTime[idx] <= time) return -1000000000 - depth * 10000
        
    
    let gain = visits[idx] ? 0 : grid[idx];
    
    if (depth == 0) return gain;
    
    const visitState = visits[idx];
    visits[idx] = 1;
    
    let bestScore = -Infinity;
    
    for (const i of [(dir + 7) % 8, dir, (dir + 1) % 8]) {
        const nx = x + DIRS_X[i];
        const ny = y + DIRS_Y[i];
        const is_diag = DIRS_X[i] !== 0 && DIRS_Y[i] !== 0
        if (is_diag && (obstacles[idx + DIRS_X[i] * LINE_SIZE] || obstacles[idx + DIRS_Y[i]])) continue;

        const step_cost = is_diag ? 1.414 : 1.0
        const score = bestPath(nx, ny, i, depth-1, time+step_cost)
        if (score > bestScore) bestScore = score;

    }
    visits[idx] = visitState;
    
    return bestScore + gain
}

function rootBestPath(dir) {
    visits.fill(0);
    visits[centerIdx] = 1;
    let bestNext = null;
    let bestScore = -Infinity;
    
    for (const i of [(dir + 7) % 8, dir, (dir + 1) % 8]) {
        const is_diag = DIRS_X[i] !== 0 && DIRS_Y[i] !== 0
        if (is_diag && (obstacles[centerIdx + DIRS_X[i] * LINE_SIZE] || obstacles[centerIdx + DIRS_Y[i]])) continue;

        const step_cost = is_diag ? 1.414 : 1.0
        const score = bestPath(DIRS_X[i], DIRS_Y[i], i, DEPTH-1, step_cost)
        
        if (score > bestScore) {
            bestScore = score;
            bestNext = i;
        }
    }
    
    return [bestNext, bestScore];
}


function markBodyCapsule(x1, y1, x2, y2, radius) {
    const minGx = Math.max(-DEPTH, Math.floor((Math.min(x1, x2) - radius) * invGridSize));
    const maxGx = Math.min(DEPTH, Math.ceil((Math.max(x1, x2) + radius) * invGridSize));
    const minGy = Math.max(-DEPTH, Math.floor((Math.min(y1, y2) - radius) * invGridSize));
    const maxGy = Math.min(DEPTH, Math.ceil((Math.max(y1, y2) + radius) * invGridSize));
    if (minGx > maxGx || minGy > maxGy) return;

    const abx = x2 - x1;
    const aby = y2 - y1;
    const abLenSq = abx * abx + aby * aby;
    const rSq = radius * radius;

    for (let gx = minGx; gx <= maxGx; gx++) {
        const px = gx * gridSize;
        const rowOffset = (gx + DEPTH) * LINE_SIZE + DEPTH;
        for (let gy = minGy; gy <= maxGy; gy++) {
            const py = gy * gridSize;
            let u = 0;
            if (abLenSq > 1e-6) {
                u = ((px - x1) * abx + (py - y1) * aby) / abLenSq;
                if (u < 0) u = 0;
                else if (u > 1) u = 1;
            }
            const dx = px - (x1 + u * abx);
            const dy = py - (y1 + u * aby);
            if (dx * dx + dy * dy <= rSq) {
                obstacles[rowOffset + gy] = 1;
            }
        }
    }
}

function markDangerRay(hx, hy, angle, stepDist, radius) {
    if (stepDist < 1e-4) return;
    const ux = Math.cos(angle);
    const uy = Math.sin(angle);
    const totalLen = stepDist * DEPTH;
    const x2 = hx + ux * totalLen;
    const y2 = hy + uy * totalLen;

    const minGx = Math.max(-DEPTH, Math.floor((Math.min(hx, x2) - radius) * invGridSize));
    const maxGx = Math.min(DEPTH, Math.ceil((Math.max(hx, x2) + radius) * invGridSize));
    const minGy = Math.max(-DEPTH, Math.floor((Math.min(hy, y2) - radius) * invGridSize));
    const maxGy = Math.min(DEPTH, Math.ceil((Math.max(hy, y2) + radius) * invGridSize));
    if (minGx > maxGx || minGy > maxGy) return;

    const rSq = radius * radius;
    const invStep = 1 / stepDist;

    for (let gx = minGx; gx <= maxGx; gx++) {
        const px = gx * gridSize;
        const rowOffset = (gx + DEPTH) * LINE_SIZE + DEPTH;
        for (let gy = minGy; gy <= maxGy; gy++) {
            const idx = rowOffset + gy;
            if (idx === centerIdx) continue;

            const py = gy * gridSize;
            let proj = (px - hx) * ux + (py - hy) * uy;
            if (proj < 0) proj = 0;
            else if (proj > totalLen) proj = totalLen;

            const dx = px - (hx + ux * proj);
            const dy = py - (hy + uy * proj);
            const distSq = dx * dx + dy * dy;

            if (distSq <= rSq) {
                // lead retire le demi-diamètre frontal : le bord touche avant le centre
                const lead = Math.sqrt(rSq - distSq);
                const tArrival = Math.max(0, (proj - lead) * invStep);
                if (tArrival < dangerTime[idx]) {
                    dangerTime[idx] = tArrival;
                }
            }
        }
    }
}


window.bestAngle = () => {
    grid.fill(0);
    obstacles.fill(0);
    dangerTime.fill(Infinity);

    if (!window.slither) return null;
    const me = window.slither;
    const {xx: x, yy: y, sc, sp, ang} = me;

    gridSize = GRID_SQ_FACTOR * sc;
    invGridSize = 1 / gridSize;

    const reach = GRID_SZ_FACTOR * sc;
    const head_reach = sc * 1200

    const trap_reach = 900 * sc

    const myRadius = sc * BODY_RADIUS_FACTOR;
    const minSegDistSq = (0.4 * gridSize) ** 2;

    const bodies = [];
    const heads = [];
    const radar = new Array(SECTORS).fill(trap_reach);
    const allSnakes = window.slithers || window.snakes || [];



    for (const s of allSnakes) {
        if (!s || s === me || s.id === me.id) continue;
        const {xx: sx, yy: sy} = s;
        const enemyRadius = (s.sc || 1) * BODY_RADIUS_FACTOR;
        const hitRadius = enemyRadius + myRadius + 0.5 * gridSize + SAFETY_MARGIN;
        if (Math.abs(sx - x) < head_reach && Math.abs(sy - y) < head_reach) {
            heads.push({x: sx, y: sy, ang: s.ang, sp: s.sp, hitRadius});
            bodies.push(sx);
            bodies.push(sy);
        }

        const {pts} = s;
        for (let i = 0; i < pts.length-1; i++) {
            const p1 = pts[i];
            const p2 = pts[i+1]
            if (!p1 || p1.dying) continue;

            const {xx: px1, yy: py1} = p1;
            const dx1 = px1 - x;
            const dy1 = py1 - y;
            const {xx: px2, yy: py2} = p2;
            const dx2 = px2 - x;
            const dy2 = py2 - y;
            if ((Math.abs(dx1) < reach && Math.abs(dy1) < reach) || (Math.abs(dx2) < reach && Math.abs(dy2) < reach)) {
                markBodyCapsule(dx1, dy1, dx2, dy2, hitRadius)
            }

            const dist = Math.hypot(dx1, dy1)
            if (dist < trap_reach) {
                const ang = (Math.atan2(dy1, dx1) + 2 * Math.PI) % (2 * Math.PI);
                const sector = Math.floor((ang / (2 * Math.PI)) * SECTORS);
                if (dist < radar[sector]) {
                    radar[sector] = dist;
                }          
            }
        }
    }



    const food = []
    if (window.foods) {
        for (const f of window.foods) {
            if (!f) continue;
            const {xx: fx, yy: fy} = f;
            if (Math.abs(fx - x) < reach && Math.abs(fy - y) < reach) {
                food.push(fx, fy, f.sz);
            }
        }
    }


    // ========================================     CREATE GRID     ===========================================================
    // ========================================     -----------     ===========================================================

    const map_sz = window.grd;
    const margin = 500 * sc
    const marginZone = map_sz - margin
    const deathZone = map_sz - margin * 0.2

    // limits
    for (let gx = -DEPTH; gx <= DEPTH; gx++) {
        const dx = x + gx * gridSize - map_sz;
        const rowIdxOffset = (gx + DEPTH) * LINE_SIZE
        for (let gy = -DEPTH; gy <= DEPTH; gy++) {
            const dy = y + gy * gridSize - map_sz;
            const dist = Math.hypot(dx, dy);
            const idx = rowIdxOffset + gy + DEPTH

            if (dist > deathZone) obstacles[idx] = 1;
            else if (dist > marginZone) grid[idx] += 0.5 * (marginZone - dist) * invGridSize;

            for (const h of heads) {
                const dist = Math.hypot(
                h.x - (x + gx * gridSize), h.y - (y + gy * gridSize)
                )
                grid[idx] -= FEAR_RATE * 10 * ((gridSize / Math.max(dist, 1.0)) ** 2)
            }
        }
    }

    obstacles[centerIdx] = 0;

    // food
    for (let i = 0; i < food.length; i += 3) {
        const gx = Math.round((food[i] - x) * invGridSize);
        const gy = Math.round((food[i + 1] - y) * invGridSize);
        
        if (gx >= -DEPTH && gx <= DEPTH && gy >= -DEPTH && gy <= DEPTH) {
            grid[(gx + DEPTH) * LINE_SIZE + (gy + DEPTH)] += food[i + 2];
        }
    }

    // danger
    for (const h of heads) {
        const stepDist = (h.sp / sp) * gridSize
        const angle = h.ang;

        const angles = [angle - 0.4, angle, angle + 0.4];

        for (const ha of angles) {
            markDangerRay(h.x - x, h.y - y, ha, stepDist, h.hitRadius);
        }
    }



    // search

    const [bestDir, score] = rootBestPath((Math.round(ang / (Math.PI / 4)) + 8) % 8)

    if (bestDir === null) console.log("Aucune issue");

    if (DEBUG) drawDebug(me, obstacles, heads, dangerTime, bestDir, score);



    return bestDir * (Math.PI / 4);

}