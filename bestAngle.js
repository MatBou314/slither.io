
const GRID_SQ_FACTOR = 50
const DEPTH = 12
const FEAR_RATE = 5
const SECTORS = 16


const GRID_SZ_FACTOR = (DEPTH + 1) * GRID_SQ_FACTOR
const LINE_SIZE = DEPTH * 2 + 1;
const TOTAL_CELLS = LINE_SIZE * LINE_SIZE
const centerIdx = LINE_SIZE * DEPTH + DEPTH


console.log(GRID_SZ_FACTOR, "pixels of range")

const DIRS_X = [1, 1, 0, -1, -1, -1, 0, 1];
const DIRS_Y = [0, 1, 1, 1, 0, -1, -1, -1];
const CROSS_X = [0, 1, -1, 0, 0];
const CROSS_Y = [0, 0, 0, 1, -1];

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

    if (bestScore === -Infinity) console.log("Aucune issue")
    
    return bestNext;
}


function markObstacles(x1, y1, x2, y2, radius) {
    const minGx = Math.max(-DEPTH, Math.floor((Math.min(x1, x2) - radius) * invGridSize));
    const maxGx = Math.min(DEPTH, Math.ceil((Math.max(x1, x2) + radius) * invGridSize));
    const minGy = Math.max(-DEPTH, Math.floor((Math.min(y1, y2) - radius) * invGridSize));
    const maxGy = Math.min(DEPTH, Math.ceil((Math.max(y1, y2) + radius) * invGridSize));
}

window.bestAngle = () => {
    grid.fill(0);
    obstacles.fill(0);
    dangerTime.fill(Infinity);

    if (!window.slither) return null;
    const me = window.slither;
    const {xx: x, yy: y, sc, sp, ang} = me;

    const gridSize = GRID_SQ_FACTOR * sc;
    const invGridSize = 1 / gridSize;

    const reach = GRID_SZ_FACTOR * sc;
    const head_reach = sc * 1200

    const trap_reach = 900 * sc

    const bodies = [];
    const heads = [];
    const radar = new Array(SECTORS).fill(trap_reach);
    const allSnakes = window.slithers || window.snakes || [];

    for (const s of allSnakes) {
        if (!s || s === me || s.id === me.id) continue;
        const {xx: sx, yy: sy} = s
        if (Math.abs(sx - x) < head_reach && Math.abs(sy - y) < head_reach) {
            heads.push({x: sx, y: sy, ang: s.ang, sp: s.sp});
            bodies.push(sx)
            bodies.push(sy)
        }
        const {pts} = s;
        for (let i = 0; i < pts.length; i++) {
            const pt = pts[i];
            if (!pt || pt.dying) continue;

            const {xx: px, yy: py} = pt;
            const dx = px - x;
            const dy = py - y;
            if (Math.abs(dx) < reach && Math.abs(dy) < reach) {
                bodies.push(px)
                bodies.push(py)
            }

            const dist = Math.hypot(dx, dy)
            if (dist < trap_reach) {
                const ang = (Math.atan2(dy, dx) + 2 * Math.PI) % (2 * Math.PI);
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

    // bodies
    for (let i = 0; i < bodies.length; i += 2) {
        const gx = Math.round((bodies[i] - x) * invGridSize);
        const gy = Math.round((bodies[i + 1] - y) * invGridSize);

        if (gx >= -DEPTH && gx <= DEPTH && gy >= -DEPTH && gy <= DEPTH) {
            obstacles[(gx + DEPTH) * LINE_SIZE + (gy + DEPTH)] = 1;
        }

        for (let d = 0; d < 8; d++) {
            const nx = gx + DIRS_X[d];
            const ny = gy + DIRS_Y[d];
            if (nx >= -DEPTH && nx <= DEPTH && ny >= -DEPTH && ny <= DEPTH) {
                obstacles[(nx + DEPTH) * LINE_SIZE + (ny + DEPTH)] = 1;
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
            const cosA = Math.cos(ha) * stepDist;
            const sinA = Math.sin(ha) * stepDist;
            for (let t = 1; t <= DEPTH; t++) {
                const fx = h.x + cosA * t;
                const fy = h.y + sinA * t;
                const gx = Math.round((fx - x) * invGridSize);
                const gy = Math.round((fy - y) * invGridSize);

                for (let c = 0; c < 5; c++) {
                    const nx = gx + CROSS_X[c];
                    const ny = gy + CROSS_Y[c];
                    if (nx >= -DEPTH && nx <= DEPTH && ny >= -DEPTH && ny <= DEPTH) {
                        const idx = (nx + DEPTH) * LINE_SIZE + (ny + DEPTH);
                        if (idx !== centerIdx && t < dangerTime[idx]) {
                            dangerTime[idx] = t;
                        }
                    }
                }
            }
        }
    }


    // search

    const bestDir = rootBestPath((Math.round(ang / (Math.PI / 4)) + 8) % 8)

    if (bestDir === null) console.log("Aucune issue")



    return bestDir * (Math.PI / 4);

}