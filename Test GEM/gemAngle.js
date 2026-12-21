(function () {
    "use strict";

    // =========================================================================
    // PARAMÈTRES (ajustables facilement)
    // =========================================================================
    const BODY_RAD_FACTOR = 15.0;   // Rayon approx. d'un segment = 15 * sc
    const HEAD_RAD_FACTOR = 15.5;
    const BASE_NORMAL_SP = 5.79;    // Vitesse normale typique Slither.io
    const STEP_TIMES = [0.06, 0.07, 0.08, 0.09, 0.10, 0.11, 0.13, 0.15, 0.17, 0.19]; // ~1.15s

    // Grille topologique anti-piège (29x29 = 841 cellules, ultra rapide)
    const TRAP_HALF = 14;
    const TRAP_SIDE = TRAP_HALF * 2 + 1;
    const TRAP_TOTAL = TRAP_SIDE * TRAP_SIDE;
    const TRAP_CENTER_IDX = TRAP_HALF * TRAP_SIDE + TRAP_HALF;

    // Buckets spatiaux pour collision O(1) et nourriture
    const SEG_BINS = 16;
    const FOOD_BINS = 16;
    const CLUSTER_BINS = 14;

    // Angles relatifs testés (en degrés) : précis devant + demi-tour possible
    const REL_ANGLES_DEG = [
        -180, -140, -105, -80, -60, -44, -30, -19, -9,
        0,
        9, 19, 30, 44, 60, 80, 105, 140, 180
    ];
    const REL_ANGLES_RAD = REL_ANGLES_DEG.map(d => (d * Math.PI) / 180);

    // 12 rayons locaux autour de l'arrivée d'une trajectoire
    const LOCAL_RAYS = 12;
    const LOCAL_RAY_COS = new Float32Array(LOCAL_RAYS);
    const LOCAL_RAY_SIN = new Float32Array(LOCAL_RAYS);
    for (let i = 0; i < LOCAL_RAYS; i++) {
        const a = (i * Math.PI * 2) / LOCAL_RAYS;
        LOCAL_RAY_COS[i] = Math.cos(a);
        LOCAL_RAY_SIN[i] = Math.sin(a);
    }

    // 24 rayons globaux pour repérer les couloirs de fuite
    const GLOBAL_RAYS = 24;
    const GLOBAL_RAY_COS = new Float32Array(GLOBAL_RAYS);
    const GLOBAL_RAY_SIN = new Float32Array(GLOBAL_RAYS);
    for (let i = 0; i < GLOBAL_RAYS; i++) {
        const a = (i * Math.PI * 2) / GLOBAL_RAYS;
        GLOBAL_RAY_COS[i] = Math.cos(a);
        GLOBAL_RAY_SIN[i] = Math.sin(a);
    }

    // =========================================================================
    // MÉMOIRE RÉUTILISABLE (évite les pauses du Garbage Collector)
    // =========================================================================
    const trapBlocked = new Uint8Array(TRAP_TOTAL);
    const trapFutureBlocked = new Uint8Array(TRAP_TOTAL);
    const openToWorld = new Uint8Array(TRAP_TOTAL);
    const cellClear = new Int16Array(TRAP_TOTAL);
    const bfsQueue = new Int16Array(TRAP_TOTAL);
    const miniSeen = new Uint32Array(TRAP_TOTAL);
    let miniSeenGen = 1;

    const segBuckets = Array.from({ length: SEG_BINS * SEG_BINS }, () => []);
    const foodBuckets = Array.from({ length: FOOD_BINS * FOOD_BINS }, () => []);
    const clusterSum = new Float32Array(CLUSTER_BINS * CLUSTER_BINS);
    const clusterWx = new Float32Array(CLUSTER_BINS * CLUSTER_BINS);
    const clusterWy = new Float32Array(CLUSTER_BINS * CLUSTER_BINS);
    const clusterCnt = new Int16Array(CLUSTER_BINS * CLUSTER_BINS);

    let foodStamp = new Uint32Array(2048);
    let foodStampGen = 1;

    // État persistant entre ticks
    let prevMe = null;
    let pxPerSecPerSp = 122;   // Auto-calibré en direct
    let baseSp = BASE_NORMAL_SP;
    let lastAngle = null;
    let lastBoost = false;
    const enemyHist = new Map();

    // =========================================================================
    // UTILITAIRES MATHÉMATIQUES
    // =========================================================================
    function wrapAngle(a) {
        a = (a + Math.PI) % (Math.PI * 2);
        if (a < 0) a += Math.PI * 2;
        return a - Math.PI;
    }

    function clamp(v, lo, hi) {
        return v < lo ? lo : v > hi ? hi : v;
    }

    function estimateMaxOmega(sc) {
        return clamp(3.7 / (0.65 + 0.45 * sc), 1.2, 4.0);
    }

    function pointToSegDistSq(px, py, ax, ay, ux, uy, lenSq) {
        const vx = px - ax;
        const vy = py - ay;
        if (lenSq < 1e-6) return vx * vx + vy * vy;
        let t = (vx * ux + vy * uy) / lenSq;
        if (t < 0) t = 0;
        else if (t > 1) t = 1;
        const dx = ax + ux * t - px;
        const dy = ay + uy * t - py;
        return dx * dx + dy * dy;
    }

    function rayCircleInsideDist(ox, oy, dx, dy, cx, cy, R, maxDist) {
        const mx = ox - cx;
        const my = oy - cy;
        const c = mx * mx + my * my - R * R;
        if (c >= 0) return 0;
        const b = mx * dx + my * dy;
        const disc = b * b - c;
        if (disc <= 0) return maxDist;
        const t = -b + Math.sqrt(disc);
        return t < maxDist ? (t > 0 ? t : 0) : maxDist;
    }

    function rayCapsuleDist(ox, oy, dx, dy, seg, r, maxDist) {
        if (pointToSegDistSq(ox, oy, seg.ax, seg.ay, seg.ux, seg.uy, seg.lenSq) <= r * r) {
            return 0;
        }
        let best = maxDist;
        const r2 = r * r;

        // Disque A
        let mx = ox - seg.ax;
        let my = oy - seg.ay;
        let b = mx * dx + my * dy;
        let c = mx * mx + my * my - r2;
        if (b < 0) {
            const disc = b * b - c;
            if (disc >= 0) {
                const t = -b - Math.sqrt(disc);
                if (t >= 0 && t < best) best = t;
            }
        }

        // Disque B (si le segment a une longueur)
        if (seg.len > 1e-4) {
            mx = ox - seg.bx;
            my = oy - seg.by;
            b = mx * dx + my * dy;
            c = mx * mx + my * my - r2;
            if (b < 0) {
                const disc = b * b - c;
                if (disc >= 0) {
                    const t = -b - Math.sqrt(disc);
                    if (t >= 0 && t < best) best = t;
                }
            }

            // Côtés parallèles du segment décalés de ±r*n
            const dDotN = dx * seg.nx + dy * seg.ny;
            if (Math.abs(dDotN) > 1e-7) {
                const oDotN = (ox - seg.ax) * seg.nx + (oy - seg.ay) * seg.ny;
                for (let side = -1; side <= 1; side += 2) {
                    const t = (side * r - oDotN) / dDotN;
                    if (t >= 0 && t < best) {
                        const px = ox + dx * t - seg.ax;
                        const py = oy + dy * t - seg.ay;
                        const proj = px * seg.uxn + py * seg.uyn;
                        if (proj >= 0 && proj <= seg.len) {
                            best = t;
                        }
                    }
                }
            }
        }
        return best;
    }

    function castRay(ox, oy, dx, dy, maxDist, segments, hasBorder, mapSz, wallRad) {
        let best = maxDist;
        if (hasBorder) {
            best = rayCircleInsideDist(ox, oy, dx, dy, mapSz, mapSz, wallRad, best);
            if (best <= 0) return 0;
        }
        const ex = ox + dx * best;
        const ey = oy + dy * best;
        const rMinX = ox < ex ? ox : ex;
        const rMaxX = ox > ex ? ox : ex;
        const rMinY = oy < ey ? oy : ey;
        const rMaxY = oy > ey ? oy : ey;

        for (let i = 0; i < segments.length; i++) {
            const seg = segments[i];
            const r = seg.rHard;
            if (seg.maxX + r < rMinX || seg.minX - r > rMaxX ||
                seg.maxY + r < rMinY || seg.minY - r > rMaxY) {
                continue;
            }
            const d = rayCapsuleDist(ox, oy, dx, dy, seg, r, best);
            if (d < best) {
                best = d;
                if (best <= 0) return 0;
            }
        }
        return best;
    }

    function addSegment(segments, ax, ay, bx, by, rHard, rSoft, originX, originY, reach, invSegCellSz) {
        const minX = ax < bx ? ax : bx;
        const maxX = ax > bx ? ax : bx;
        const minY = ay < by ? ay : by;
        const maxY = ay > by ? ay : by;

        if (maxX + rSoft < originX || minX - rSoft > originX + 2 * reach ||
            maxY + rSoft < originY || minY - rSoft > originY + 2 * reach) {
            return;
        }

        const ux = bx - ax;
        const uy = by - ay;
        const lenSq = ux * ux + uy * uy;
        const len = Math.sqrt(lenSq);
        const uxn = len > 1e-4 ? ux / len : 1;
        const uyn = len > 1e-4 ? uy / len : 0;

        const seg = {
            ax, ay, bx, by,
            ux, uy, lenSq, len,
            uxn, uyn,
            nx: -uyn, ny: uxn,
            minX, maxX, minY, maxY,
            rHard, rSoft
        };
        const segIdx = segments.length;
        segments.push(seg);

        const bx0 = clamp(Math.floor((minX - rSoft - originX) * invSegCellSz), 0, SEG_BINS - 1);
        const bx1 = clamp(Math.floor((maxX + rSoft - originX) * invSegCellSz), 0, SEG_BINS - 1);
        const by0 = clamp(Math.floor((minY - rSoft - originY) * invSegCellSz), 0, SEG_BINS - 1);
        const by1 = clamp(Math.floor((maxY + rSoft - originY) * invSegCellSz), 0, SEG_BINS - 1);
        for (let gx = bx0; gx <= bx1; gx++) {
            const row = gx * SEG_BINS;
            for (let gy = by0; gy <= by1; gy++) {
                segBuckets[row + gy].push(segIdx);
            }
        }
    }

    function miniPocketArea(startIdx, blocked, maxCount) {
        if (blocked[startIdx]) return 0;
        miniSeenGen++;
        if (miniSeenGen > 0xFFFFFF00) {
            miniSeen.fill(0);
            miniSeenGen = 1;
        }
        let head = 0;
        let tail = 0;
        bfsQueue[tail++] = startIdx;
        miniSeen[startIdx] = miniSeenGen;

        while (head < tail && tail < maxCount) {
            const idx = bfsQueue[head++];
            const gx = Math.floor(idx / TRAP_SIDE);
            const gy = idx - gx * TRAP_SIDE;

            if (gx > 0) {
                const ni = idx - TRAP_SIDE;
                if (!blocked[ni] && miniSeen[ni] !== miniSeenGen) {
                    miniSeen[ni] = miniSeenGen;
                    bfsQueue[tail++] = ni;
                }
            }
            if (gx < TRAP_SIDE - 1) {
                const ni = idx + TRAP_SIDE;
                if (!blocked[ni] && miniSeen[ni] !== miniSeenGen) {
                    miniSeen[ni] = miniSeenGen;
                    bfsQueue[tail++] = ni;
                }
            }
            if (gy > 0) {
                const ni = idx - 1;
                if (!blocked[ni] && miniSeen[ni] !== miniSeenGen) {
                    miniSeen[ni] = miniSeenGen;
                    bfsQueue[tail++] = ni;
                }
            }
            if (gy < TRAP_SIDE - 1) {
                const ni = idx + 1;
                if (!blocked[ni] && miniSeen[ni] !== miniSeenGen) {
                    miniSeen[ni] = miniSeenGen;
                    bfsQueue[tail++] = ni;
                }
            }
        }
        return tail;
    }

    function stampSegOnTrap(target, ax, ay, bx, by, radius, meX, meY, cellSz, invCellSz) {
        const ux = bx - ax;
        const uy = by - ay;
        const lenSq = ux * ux + uy * uy;
        const pad = radius + cellSz * 0.12;
        const padSq = pad * pad;

        const minX = (ax < bx ? ax : bx) - pad;
        const maxX = (ax > bx ? ax : bx) + pad;
        const minY = (ay < by ? ay : by) - pad;
        const maxY = (ay > by ? ay : by) + pad;

        const gx0 = clamp(Math.floor((minX - meX) * invCellSz + TRAP_HALF), 0, TRAP_SIDE - 1);
        const gx1 = clamp(Math.ceil((maxX - meX) * invCellSz + TRAP_HALF), 0, TRAP_SIDE - 1);
        const gy0 = clamp(Math.floor((minY - meY) * invCellSz + TRAP_HALF), 0, TRAP_SIDE - 1);
        const gy1 = clamp(Math.ceil((maxY - meY) * invCellSz + TRAP_HALF), 0, TRAP_SIDE - 1);

        for (let gx = gx0; gx <= gx1; gx++) {
            const wx = meX + (gx - TRAP_HALF) * cellSz;
            const row = gx * TRAP_SIDE;
            for (let gy = gy0; gy <= gy1; gy++) {
                if (target[row + gy]) continue;
                const wy = meY + (gy - TRAP_HALF) * cellSz;
                if (pointToSegDistSq(wx, wy, ax, ay, ux, uy, lenSq) <= padSq) {
                    target[row + gy] = 1;
                }
            }
        }
    }

    function resetState() {
        prevMe = null;
        lastAngle = null;
        lastBoost = false;
        enemyHist.clear();
    }

    // =========================================================================
    // BOUCLE PRINCIPALE DE DÉCISION
    // =========================================================================
    function step() {
        const me = window.slither;
        if (!me || me.dead === true ||
            !Number.isFinite(me.xx) || !Number.isFinite(me.yy) || !Number.isFinite(me.ang)) {
            resetState();
            return { alive: false };
        }

        const now = performance.now();
        const x = me.xx;
        const y = me.yy;
        const ang = me.ang;
        const sc = (Number.isFinite(me.sc) && me.sc > 0) ? me.sc : 0.7;
        const unit = Math.max(sc, 0.5);
        const rawSp = (Number.isFinite(me.sp) && me.sp > 0.2) ? me.sp : baseSp;
        const myLen = Array.isArray(me.pts) ? me.pts.length : 0;

        // ---------------------------------------------------------------------
        // 1. Calibration dynamique de la vitesse réelle (px/sec par unité sp)
        // ---------------------------------------------------------------------
        const myId = (me.id !== undefined && me.id !== null) ? me.id : "__self__";
        if (prevMe && prevMe.id === myId) {
            const dtSec = (now - prevMe.t) / 1000;
            if (dtSec >= 0.014 && dtSec <= 0.25) {
                const moved = Math.hypot(x - prevMe.x, y - prevMe.y);
                if (moved < 600 * Math.max(unit, 1)) {
                    const instSpeed = moved / dtSec;
                    if (prevMe.sp > 2.0 && instSpeed > 50) {
                        const obsK = clamp(instSpeed / prevMe.sp, 45, 250);
                        pxPerSecPerSp = pxPerSecPerSp * 0.85 + obsK * 0.15;
                    }
                }
                if (!lastBoost && rawSp > 3.0 && rawSp < 8.5) {
                    baseSp = baseSp * 0.96 + rawSp * 0.04;
                }
            } else if (dtSec > 0.5) {
                enemyHist.clear();
            }
        } else {
            lastAngle = ang;
            lastBoost = false;
            enemyHist.clear();
        }
        prevMe = { id: myId, x, y, ang, sp: rawSp, t: now };

        const normalPxSpeed = Math.max(300, baseSp * pxPerSecPerSp);
        const boostSpEst = Math.max(baseSp * 2.25, 13.5);
        const boostPxSpeed = boostSpEst * pxPerSecPerSp;
        const myMaxOmega = estimateMaxOmega(sc);
        const myRad = BODY_RAD_FACTOR * sc;

        // Portée adaptée à la fois à la vitesse et à la taille
        const reach = Math.max(980 * unit, normalPxSpeed * 1.55);
        const originX = x - reach;
        const originY = y - reach;
        const segCellSz = (2 * reach) / SEG_BINS;
        const invSegCellSz = 1 / segCellSz;
        const foodCellSz = (2 * reach) / FOOD_BINS;
        const invFoodCellSz = 1 / foodCellSz;
        const clusterCellSz = (2 * reach) / CLUSTER_BINS;
        const invClusterCellSz = 1 / clusterCellSz;

        // Bordure de carte
        const mapSz = window.grd;
        const hasBorder = Number.isFinite(mapSz) && mapSz > 100;
        const wallRad = hasBorder ? mapSz - Math.max(28, 30 * unit) : Infinity;
        const borderSoftWidth = Math.max(460, 380 * unit);

        // Réinitialisation des buckets
        for (let i = 0; i < segBuckets.length; i++) segBuckets[i].length = 0;
        for (let i = 0; i < foodBuckets.length; i++) foodBuckets[i].length = 0;
        clusterSum.fill(0);
        clusterWx.fill(0);
        clusterWy.fill(0);
        clusterCnt.fill(0);

        // ---------------------------------------------------------------------
        // 2. Extraction des ennemis (corps simplifiés en segments + cinématique)
        // ---------------------------------------------------------------------
        const segments = [];
        const heads = [];
        const headReach = Math.max(1250 * unit, boostPxSpeed * 0.85);
        const allSnakes = window.slithers || window.snakes || [];
        const seenEnemyKeys = new Set();

        for (let si = 0; si < allSnakes.length; si++) {
            const s = allSnakes[si];
            if (!s || s === me) continue;
            const hasIds = (me.id !== undefined && me.id !== null && s.id !== undefined && s.id !== null);
            if (hasIds && s.id === me.id) continue;
            if (!Number.isFinite(s.xx) || !Number.isFinite(s.yy)) continue;

            const sx = s.xx;
            const sy = s.yy;
            const ssc = (Number.isFinite(s.sc) && s.sc > 0) ? s.sc : 0.7;
            const ssp = (Number.isFinite(s.sp) && s.sp >= 0) ? s.sp : baseSp;
            const eRad = BODY_RAD_FACTOR * ssc;
            const eHeadRad = HEAD_RAD_FACTOR * ssc;
            const rHard = myRad + eRad + Math.max(10, 12 * unit);
            const rSoft = rHard + Math.max(28, 32 * unit);

            const pts = Array.isArray(s.pts) ? s.pts : null;

            // Suivi de la tête et estimation de son taux de virage (omega)
            const hdx = sx - x;
            const hdy = sy - y;
            if (Math.abs(hdx) < headReach && Math.abs(hdy) < headReach) {
                let sang = s.ang;
                if (!Number.isFinite(sang) && pts && pts.length > 0) {
                    const pLast = pts[pts.length - 1];
                    const pFirst = pts[0];
                    const ref = (pLast && Number.isFinite(pLast.xx)) ? pLast : pFirst;
                    if (ref && Number.isFinite(ref.xx) && Number.isFinite(ref.yy)) {
                        sang = Math.atan2(sy - ref.yy, sx - ref.xx);
                    } else {
                        sang = 0;
                    }
                } else if (!Number.isFinite(sang)) {
                    sang = 0;
                }

                let omega = 0;
                const eKey = (s.id !== undefined && s.id !== null) ? s.id : null;
                if (eKey !== null) {
                    seenEnemyKeys.add(eKey);
                    const prevE = enemyHist.get(eKey);
                    if (prevE) {
                        const dtE = (now - prevE.t) / 1000;
                        if (dtE >= 0.014 && dtE <= 0.25) {
                            const instOm = clamp(wrapAngle(sang - prevE.ang) / dtE, -4.5, 4.5);
                            omega = prevE.omega * 0.6 + instOm * 0.4;
                        } else {
                            omega = prevE.omega * 0.5;
                        }
                    }
                    enemyHist.set(eKey, { x: sx, y: sy, ang: sang, sp: ssp, t: now, omega });
                }

                const isBoosting = ssp > baseSp * 1.45 && ssp > 8.8;
                const speedPx = Math.max(80, ssp * pxPerSecPerSp);
                const maxOmega = Math.min(4.6, estimateMaxOmega(ssc) * 1.12);

                heads.push({
                    x: sx, y: sy,
                    ang: sang, sp: ssp, sc: ssc,
                    headRad: eHeadRad,
                    rHard, rSoft,
                    speedPx,
                    boostSpeedPx: Math.max(speedPx, boostPxSpeed),
                    boosting: isBoosting,
                    omega,
                    maxOmega
                });

                // Capsule courte à la position de la tête (filet de sécurité)
                addSegment(segments, sx, sy, sx, sy, myRad + eHeadRad + Math.max(10, 12 * unit), rSoft, originX, originY, reach, invSegCellSz);
            }

            // Segments du corps avec simplification polyline (évite les gaps)
            if (pts && pts.length > 0) {
                const minSegLen = Math.max(14, 20 * unit);
                const maxJump = 180 * Math.max(ssc, 1);
                const maxJumpSq = maxJump * maxJump;
                const minSegLenSq = minSegLen * minSegLen;

                let anchorX = 0, anchorY = 0;
                let lastX = 0, lastY = 0;
                let hasAnchor = false;
                let firstValidX = 0, firstValidY = 0, hasFirst = false;

                for (let pi = 0; pi < pts.length; pi++) {
                    const pt = pts[pi];
                    if (!pt || pt.dying || !Number.isFinite(pt.xx) || !Number.isFinite(pt.yy)) {
                        if (hasAnchor && (lastX !== anchorX || lastY !== anchorY)) {
                            addSegment(segments, anchorX, anchorY, lastX, lastY, rHard, rSoft, originX, originY, reach, invSegCellSz);
                        }
                        hasAnchor = false;
                        continue;
                    }
                    const px = pt.xx;
                    const py = pt.yy;

                    if (!hasFirst) {
                        firstValidX = px;
                        firstValidY = py;
                        hasFirst = true;
                    }

                    if (!hasAnchor) {
                        anchorX = px;
                        anchorY = py;
                        lastX = px;
                        lastY = py;
                        hasAnchor = true;
                        continue;
                    }

                    const jx = px - lastX;
                    const jy = py - lastY;
                    if (jx * jx + jy * jy > maxJumpSq) {
                        if (lastX !== anchorX || lastY !== anchorY) {
                            addSegment(segments, anchorX, anchorY, lastX, lastY, rHard, rSoft, originX, originY, reach, invSegCellSz);
                        }
                        anchorX = px;
                        anchorY = py;
                        lastX = px;
                        lastY = py;
                        continue;
                    }

                    lastX = px;
                    lastY = py;

                    const ax = px - anchorX;
                    const ay = py - anchorY;
                    if (ax * ax + ay * ay >= minSegLenSq) {
                        addSegment(segments, anchorX, anchorY, px, py, rHard, rSoft, originX, originY, reach, invSegCellSz);
                        anchorX = px;
                        anchorY = py;
                    }
                }

                if (hasAnchor) {
                    addSegment(segments, anchorX, anchorY, lastX, lastY, rHard, rSoft, originX, originY, reach, invSegCellSz);
                }

                // Relie la tête à l'extrémité la plus proche de pts
                if (hasFirst && hasAnchor) {
                    const dFirst = (sx - firstValidX) ** 2 + (sy - firstValidY) ** 2;
                    const dLast = (sx - lastX) ** 2 + (sy - lastY) ** 2;
                    const cx = dFirst < dLast ? firstValidX : lastX;
                    const cy = dFirst < dLast ? firstValidY : lastY;
                    if ((dFirst < dLast ? dFirst : dLast) < maxJumpSq) {
                        addSegment(segments, sx, sy, cx, cy, rHard, rSoft, originX, originY, reach, invSegCellSz);
                    }
                }
            }
        }

        // Nettoyage de l'historique des ennemis disparus
        if (enemyHist.size > 60) {
            for (const [k, v] of enemyHist.entries()) {
                if (!seenEnemyKeys.has(k) && now - v.t > 900) {
                    enemyHist.delete(k);
                }
            }
        }

        // ---------------------------------------------------------------------
        // 3. Extraction et clustering de la nourriture (détection de carcasses)
        // ---------------------------------------------------------------------
        const foods = [];
        const rawFoods = window.foods;
        if (rawFoods && rawFoods.length > 0) {
            for (let fi = 0; fi < rawFoods.length; fi++) {
                const f = rawFoods[fi];
                if (!f || f.eaten || !Number.isFinite(f.xx) || !Number.isFinite(f.yy)) continue;
                const fx = f.xx;
                const fy = f.yy;
                if (fx < originX || fx > originX + 2 * reach || fy < originY || fy > originY + 2 * reach) {
                    continue;
                }
                if (hasBorder && Math.hypot(fx - mapSz, fy - mapSz) > wallRad - 15) continue;

                const sz = (Number.isFinite(f.sz) && f.sz > 0) ? f.sz : 1;
                const idx = foods.length;
                foods.push({ x: fx, y: fy, sz });

                const fbx = clamp(Math.floor((fx - originX) * invFoodCellSz), 0, FOOD_BINS - 1);
                const fby = clamp(Math.floor((fy - originY) * invFoodCellSz), 0, FOOD_BINS - 1);
                foodBuckets[fbx * FOOD_BINS + fby].push(idx);

                const cbx = clamp(Math.floor((fx - originX) * invClusterCellSz), 0, CLUSTER_BINS - 1);
                const cby = clamp(Math.floor((fy - originY) * invClusterCellSz), 0, CLUSTER_BINS - 1);
                const cIdx = cbx * CLUSTER_BINS + cby;
                clusterSum[cIdx] += sz;
                clusterWx[cIdx] += fx * sz;
                clusterWy[cIdx] += fy * sz;
                clusterCnt[cIdx]++;

                if (foods.length >= 900) break;
            }
        }

        if (foodStamp.length < foods.length) {
            foodStamp = new Uint32Array(Math.max(foods.length * 2, 2048));
            foodStampGen = 1;
        }

        // Sélection des meilleurs amas (clusters / carcasses)
        const clusters = [];
        const minTurnRadius = normalPxSpeed / Math.max(myMaxOmega, 0.5);
        for (let ci = 0; ci < clusterSum.length; ci++) {
            const sum = clusterSum[ci];
            if (sum < 2) continue;
            const cx = clusterWx[ci] / sum;
            const cy = clusterWy[ci] / sum;
            const dMe = Math.hypot(cx - x, cy - y);

            // Pénalité si un ennemi est nettement mieux placé pour manger l'amas
            let compFactor = 1.0;
            for (let hi = 0; hi < heads.length; hi++) {
                const h = heads[hi];
                const dE = Math.hypot(cx - h.x, cy - h.y);
                if (dE < dMe * 0.78) {
                    const angToFood = Math.atan2(cy - h.y, cx - h.x);
                    const rel = Math.abs(wrapAngle(angToFood - h.ang));
                    if (rel < 1.1) {
                        compFactor = h.boosting ? 0.15 : 0.35;
                        break;
                    }
                }
            }

            // Évite de tourner en rond autour d'un point dans l'angle mort latéral
            const relToMe = Math.abs(wrapAngle(Math.atan2(cy - y, cx - x) - ang));
            const blindSpotPenalty = (dMe < minTurnRadius * 1.15 && relToMe > 1.25) ? 0.35 : 1.0;

            const isCarcass = sum >= 25 || (clusterCnt[ci] >= 4 && sum >= 16);
            const rank = (sum * (isCarcass ? 2.0 : 1.0) * compFactor * blindSpotPenalty) / (dMe + 220 * unit);

            clusters.push({
                x: cx, y: cy,
                sum,
                isCarcass,
                compFactor,
                dist: dMe,
                rank
            });
        }
        clusters.sort((a, b) => b.rank - a.rank);
        const topClusters = clusters.slice(0, 6);

        // ---------------------------------------------------------------------
        // 4. Grille topologique anti-piège + champ de dégagement (clearance)
        // ---------------------------------------------------------------------
        const trapCellSz = Math.max(48 * unit, normalPxSpeed * 0.085);
        const invTrapCellSz = 1 / trapCellSz;
        trapBlocked.fill(0);

        if (hasBorder) {
            const wSq = wallRad * wallRad;
            for (let gx = 0; gx < TRAP_SIDE; gx++) {
                const wx = x + (gx - TRAP_HALF) * trapCellSz - mapSz;
                const row = gx * TRAP_SIDE;
                for (let gy = 0; gy < TRAP_SIDE; gy++) {
                    const wy = y + (gy - TRAP_HALF) * trapCellSz - mapSz;
                    if (wx * wx + wy * wy > wSq) {
                        trapBlocked[row + gy] = 1;
                    }
                }
            }
        }

        for (let si = 0; si < segments.length; si++) {
            const seg = segments[si];
            stampSegOnTrap(trapBlocked, seg.ax, seg.ay, seg.bx, seg.by, seg.rHard, x, y, trapCellSz, invTrapCellSz);
        }
        trapBlocked[TRAP_CENTER_IDX] = 0;

        // Copie future incluant l'avancée des têtes ennemies sur +0.45s (détecte les pinches)
        trapFutureBlocked.set(trapBlocked);
        for (let hi = 0; hi < heads.length; hi++) {
            const h = heads[hi];
            const dMe = Math.hypot(h.x - x, h.y - y);
            if (dMe > trapCellSz * TRAP_HALF || dMe < h.rHard + 25 * unit) continue;
            const proj = (h.boosting ? h.speedPx : h.speedPx * 1.15) * 0.45;
            const fx = h.x + Math.cos(h.ang) * proj;
            const fy = h.y + Math.sin(h.ang) * proj;
            stampSegOnTrap(trapFutureBlocked, h.x, h.y, fx, fy, h.rHard, x, y, trapCellSz, invTrapCellSz);
        }
        trapFutureBlocked[TRAP_CENTER_IDX] = 0;

        // BFS inverse depuis les bords ouverts -> repère les zones non fermées
        openToWorld.fill(0);
        let qHead = 0, qTail = 0;
        for (let g = 0; g < TRAP_SIDE; g++) {
            const top = g;
            const bot = (TRAP_SIDE - 1) * TRAP_SIDE + g;
            const left = g * TRAP_SIDE;
            const right = g * TRAP_SIDE + (TRAP_SIDE - 1);
            const borderCells = [top, bot, left, right];
            for (let k = 0; k < 4; k++) {
                const bi = borderCells[k];
                if (!trapFutureBlocked[bi] && !openToWorld[bi]) {
                    openToWorld[bi] = 1;
                    bfsQueue[qTail++] = bi;
                }
            }
        }
        while (qHead < qTail) {
            const idx = bfsQueue[qHead++];
            const gx = Math.floor(idx / TRAP_SIDE);
            const gy = idx - gx * TRAP_SIDE;
            if (gx > 0 && !trapFutureBlocked[idx - TRAP_SIDE] && !openToWorld[idx - TRAP_SIDE]) {
                openToWorld[idx - TRAP_SIDE] = 1;
                bfsQueue[qTail++] = idx - TRAP_SIDE;
            }
            if (gx < TRAP_SIDE - 1 && !trapFutureBlocked[idx + TRAP_SIDE] && !openToWorld[idx + TRAP_SIDE]) {
                openToWorld[idx + TRAP_SIDE] = 1;
                bfsQueue[qTail++] = idx + TRAP_SIDE;
            }
            if (gy > 0 && !trapFutureBlocked[idx - 1] && !openToWorld[idx - 1]) {
                openToWorld[idx - 1] = 1;
                bfsQueue[qTail++] = idx - 1;
            }
            if (gy < TRAP_SIDE - 1 && !trapFutureBlocked[idx + 1] && !openToWorld[idx + 1]) {
                openToWorld[idx + 1] = 1;
                bfsQueue[qTail++] = idx + 1;
            }
        }

        // BFS multi-source de dégagement (distance aux murs/serpents)
        cellClear.fill(-1);
        qHead = 0;
        qTail = 0;
        for (let idx = 0; idx < TRAP_TOTAL; idx++) {
            if (trapBlocked[idx]) {
                cellClear[idx] = 0;
                bfsQueue[qTail++] = idx;
            }
        }
        while (qHead < qTail) {
            const idx = bfsQueue[qHead++];
            const dNext = cellClear[idx] + 1;
            if (dNext > 7) continue;
            const gx = Math.floor(idx / TRAP_SIDE);
            const gy = idx - gx * TRAP_SIDE;
            if (gx > 0 && cellClear[idx - TRAP_SIDE] === -1) {
                cellClear[idx - TRAP_SIDE] = dNext;
                bfsQueue[qTail++] = idx - TRAP_SIDE;
            }
            if (gx < TRAP_SIDE - 1 && cellClear[idx + TRAP_SIDE] === -1) {
                cellClear[idx + TRAP_SIDE] = dNext;
                bfsQueue[qTail++] = idx + TRAP_SIDE;
            }
            if (gy > 0 && cellClear[idx - 1] === -1) {
                cellClear[idx - 1] = dNext;
                bfsQueue[qTail++] = idx - 1;
            }
            if (gy < TRAP_SIDE - 1 && cellClear[idx + 1] === -1) {
                cellClear[idx + 1] = dNext;
                bfsQueue[qTail++] = idx + 1;
            }
        }
        for (let idx = 0; idx < TRAP_TOTAL; idx++) {
            if (cellClear[idx] === -1) cellClear[idx] = 7;
        }

        // ---------------------------------------------------------------------
        // 5. Raycast global 360° pour identifier les meilleurs couloirs libres
        // ---------------------------------------------------------------------
        const globalRayMax = Math.min(reach * 0.9, Math.max(780 * unit, normalPxSpeed * 1.15));
        const globalRayDists = new Float32Array(GLOBAL_RAYS);
        let bestRayIdx = 0;
        let secondRayIdx = 0;
        let bestRayScore = -1;
        let secondRayScore = -1;

        for (let i = 0; i < GLOBAL_RAYS; i++) {
            globalRayDists[i] = castRay(x, y, GLOBAL_RAY_COS[i], GLOBAL_RAY_SIN[i], globalRayMax, segments, hasBorder, mapSz, wallRad);
        }
        for (let i = 0; i < GLOBAL_RAYS; i++) {
            const dL = globalRayDists[(i + GLOBAL_RAYS - 1) % GLOBAL_RAYS];
            const dC = globalRayDists[i];
            const dR = globalRayDists[(i + 1) % GLOBAL_RAYS];
            const smoothD = dC * 0.5 + (dL + dR) * 0.25;
            if (smoothD > bestRayScore) {
                secondRayScore = bestRayScore;
                secondRayIdx = bestRayIdx;
                bestRayScore = smoothD;
                bestRayIdx = i;
            } else if (smoothD > secondRayScore && Math.abs(i - bestRayIdx) >= 3) {
                secondRayScore = smoothD;
                secondRayIdx = i;
            }
        }

        // ---------------------------------------------------------------------
        // 6. Construction des trajectoires candidates
        // ---------------------------------------------------------------------
        const candAngles = [];
        const addCand = (a) => {
            const wa = wrapAngle(a);
            for (let i = 0; i < candAngles.length; i++) {
                if (Math.abs(wrapAngle(candAngles[i] - wa)) < 0.04) return;
            }
            candAngles.push(wa);
        };

        for (let i = 0; i < REL_ANGLES_RAD.length; i++) {
            addCand(ang + REL_ANGLES_RAD[i]);
        }
        for (let i = 0; i < Math.min(topClusters.length, 4); i++) {
            addCand(Math.atan2(topClusters[i].y - y, topClusters[i].x - x));
        }
        addCand((bestRayIdx * Math.PI * 2) / GLOBAL_RAYS);
        addCand((secondRayIdx * Math.PI * 2) / GLOBAL_RAYS);
        if (hasBorder) {
            const dCenter = Math.hypot(x - mapSz, y - mapSz);
            if (dCenter > mapSz * 0.55) {
                addCand(Math.atan2(mapSz - y, mapSz - x));
            }
        }
        if (lastAngle !== null) addCand(lastAngle);

        // ---------------------------------------------------------------------
        // 7. Fonction d'évaluation MPC d'une trajectoire
        // ---------------------------------------------------------------------
        const eatRadBase = Math.max(22, 32 * unit);
        const localRayMax = Math.min(reach * 0.65, Math.max(520 * unit, normalPxSpeed * 0.78));
        const pocketCache = new Map();

        function evaluateCandidate(targetAng, useBoost) {
            let px = x;
            let py = y;
            let pang = ang;
            let t = 0;
            let score = 0;
            let foodGain = 0;
            let cutoffBonus = 0;
            let survivedAll = true;

            foodStampGen++;
            if (foodStampGen > 0xFFFFFF00) {
                foodStamp.fill(0);
                foodStampGen = 1;
            }

            const boostSteps = useBoost ? 6 : 0; // Burst 0.49s puis relâche

            for (let stepIdx = 0; stepIdx < STEP_TIMES.length; stepIdx++) {
                const dt = STEP_TIMES[stepIdx];
                const isBoostStep = stepIdx < boostSteps;
                const spd = isBoostStep ? boostPxSpeed : normalPxSpeed;
                const turnRate = isBoostStep ? myMaxOmega * 0.88 : myMaxOmega;

                const dAng = wrapAngle(targetAng - pang);
                const maxTurn = turnRate * dt;
                pang += clamp(dAng, -maxTurn, maxTurn);

                // Intégration en 2 sous-pas pour ne jamais traverser un corps fin
                let crashed = false;
                let lethalHead = false;
                for (let sub = 0; sub < 2; sub++) {
                    const sdt = dt * 0.5;
                    px += Math.cos(pang) * spd * sdt;
                    py += Math.sin(pang) * spd * sdt;
                    t += sdt;

                    // Bordure de carte
                    if (hasBorder) {
                        const dC = Math.hypot(px - mapSz, py - mapSz);
                        if (dC >= wallRad) {
                            score = -1e9 + t * 1e6;
                            crashed = true;
                            survivedAll = false;
                            break;
                        }
                        const pen = dC - (wallRad - borderSoftWidth);
                        if (pen > 0) {
                            const r = pen / borderSoftWidth;
                            score -= r * r * 1400 * sdt * 6;
                        }
                    }

                    // Collision corps (O(1) spatial hash)
                    const sbx = Math.floor((px - originX) * invSegCellSz);
                    const sby = Math.floor((py - originY) * invSegCellSz);
                    if (sbx >= 0 && sbx < SEG_BINS && sby >= 0 && sby < SEG_BINS) {
                        const bucket = segBuckets[sbx * SEG_BINS + sby];
                        let worstSoftRatio = 0;
                        for (let bi = 0; bi < bucket.length; bi++) {
                            const seg = segments[bucket[bi]];
                            const d2 = pointToSegDistSq(px, py, seg.ax, seg.ay, seg.ux, seg.uy, seg.lenSq);
                            if (d2 <= seg.rHard * seg.rHard) {
                                score = -1e9 + t * 1e6;
                                crashed = true;
                                survivedAll = false;
                                break;
                            }
                            if (d2 < seg.rSoft * seg.rSoft) {
                                const d = Math.sqrt(d2);
                                const m = 1 - (d - seg.rHard) / Math.max(seg.rSoft - seg.rHard, 1);
                                if (m > worstSoftRatio) worstSoftRatio = m;
                            }
                        }
                        if (crashed) break;
                        if (worstSoftRatio > 0) {
                            score -= worstSoftRatio * worstSoftRatio * (1300 / (0.35 + t)) * sdt * 8;
                        }
                    }
                }
                if (crashed) break;

                // Danger dynamique des têtes ennemies (asymétrique)
                for (let hi = 0; hi < heads.length; hi++) {
                    const h = heads[hi];
                    const dxE = px - h.x;
                    const dyE = py - h.y;
                    const dE = Math.hypot(dxE, dyE);

                    if (dE > h.boostSpeedPx * t + h.rSoft + 120 * unit) continue;

                    const relAng = Math.abs(wrapAngle(Math.atan2(dyE, dxE) - h.ang));
                    const turnDelay = Math.max(0, relAng - 0.14) / h.maxOmega;
                    const travelDist = Math.max(0, dE - h.headRad);
                    const tEnemyCur = turnDelay + travelDist / Math.max(h.speedPx, 1);
                    const tEnemyBoost = turnDelay + travelDist / Math.max(h.boostSpeedPx, 1);

                    // Contact immédiat nez-à-nez
                    if (dE < h.headRad + myRad + 20 * unit && t < 0.42) {
                        score = -5e8 + t * 5e5;
                        lethalHead = true;
                        survivedAll = false;
                        break;
                    }

                    // Ennemi déjà en train de booster droit vers nous
                    if (h.boosting && tEnemyCur <= t + 0.22 && relAng < 1.45) {
                        score = -5e8 + t * 5e5;
                        lethalHead = true;
                        survivedAll = false;
                        break;
                    }

                    // Cône avant naturel de l'ennemi
                    if (tEnemyCur <= t + 0.14 && relAng < 1.05) {
                        score = -5e8 + t * 5e5;
                        lethalHead = true;
                        survivedAll = false;
                        break;
                    }

                    // Ennemi pouvant tourner pour couper notre route
                    if (tEnemyCur <= t + 0.12) {
                        const closeness = 1 / (0.25 + t);
                        score -= 2200 * closeness;
                    }

                    // Menace d'un boost surprise d'un ennemi proche orienté vers nous
                    if (!h.boosting && dE < 540 * unit && relAng < 1.15 && tEnemyBoost <= t + 0.08) {
                        const factor = (1 - dE / (540 * unit)) * (1.2 - relAng / 1.15);
                        score -= 1600 * factor / (0.3 + t);
                    }

                    // Opportunité de cut-off très sûr en boost
                    if (useBoost && !h.boosting && myLen >= 35 && stepIdx >= 2 && stepIdx <= 6 &&
                        relAng < 0.65 && dE > h.rHard + 55 * unit && tEnemyBoost > t + 0.24 && tEnemyCur < t + 0.7) {
                        cutoffBonus = Math.max(cutoffBonus, 170);
                    }
                }
                if (lethalHead) break;

                // Récolte de nourriture le long du chemin (non doublée)
                const fbx0 = clamp(Math.floor((px - originX - eatRadBase * 1.6) * invFoodCellSz), 0, FOOD_BINS - 1);
                const fbx1 = clamp(Math.floor((px - originX + eatRadBase * 1.6) * invFoodCellSz), 0, FOOD_BINS - 1);
                const fby0 = clamp(Math.floor((py - originY - eatRadBase * 1.6) * invFoodCellSz), 0, FOOD_BINS - 1);
                const fby1 = clamp(Math.floor((py - originY + eatRadBase * 1.6) * invFoodCellSz), 0, FOOD_BINS - 1);
                const discount = Math.exp(-t * 1.05);

                for (let gx = fbx0; gx <= fbx1; gx++) {
                    const row = gx * FOOD_BINS;
                    for (let gy = fby0; gy <= fby1; gy++) {
                        const fb = foodBuckets[row + gy];
                        for (let k = 0; k < fb.length; k++) {
                            const fi = fb[k];
                            if (foodStamp[fi] === foodStampGen) continue;
                            const f = foods[fi];
                            const eatR = eatRadBase + f.sz * 1.2;
                            const dfx = f.x - px;
                            const dfy = f.y - py;
                            if (dfx * dfx + dfy * dfy <= eatR * eatR) {
                                foodStamp[fi] = foodStampGen;
                                foodGain += (f.sz * 19 + 5) * discount;
                            }
                        }
                    }
                }
            }

            if (survivedAll) {
                score += foodGain;

                // Anti-piège topologique à l'arrivée
                const tgx = clamp(Math.round((px - x) * invTrapCellSz + TRAP_HALF), 0, TRAP_SIDE - 1);
                const tgy = clamp(Math.round((py - y) * invTrapCellSz + TRAP_HALF), 0, TRAP_SIDE - 1);
                const tIdx = tgx * TRAP_SIDE + tgy;

                if (!openToWorld[tIdx]) {
                    // Zone fermée / pinch : cherche la plus grande poche de survie
                    let pArea = pocketCache.get(tIdx);
                    if (pArea === undefined) {
                        pArea = miniPocketArea(tIdx, trapFutureBlocked, 180);
                        pocketCache.set(tIdx, pArea);
                    }
                    score -= 5e6;
                    score += pArea * 220;
                    score += cellClear[tIdx] * 140;
                } else {
                    score += Math.min(cellClear[tIdx], 5) * 48;
                }

                // Scan 12 rayons local à l'arrivée (détecte les impasses en U)
                let raySum = 0;
                let escapeDirs = 0;
                const blockedFlags = new Uint8Array(LOCAL_RAYS);
                for (let ri = 0; ri < LOCAL_RAYS; ri++) {
                    const rd = castRay(px, py, LOCAL_RAY_COS[ri], LOCAL_RAY_SIN[ri], localRayMax, segments, hasBorder, mapSz, wallRad);
                    const frac = rd / localRayMax;
                    raySum += frac;
                    if (frac >= 0.70) escapeDirs++;
                    if (frac < 0.36) blockedFlags[ri] = 1;
                }
                // Arc continu bloqué (effet entonnoir)
                let maxBlockedRun = 0;
                let curRun = 0;
                for (let ri = 0; ri < LOCAL_RAYS * 2; ri++) {
                    if (blockedFlags[ri % LOCAL_RAYS]) {
                        curRun++;
                        if (curRun > maxBlockedRun) maxBlockedRun = curRun;
                    } else {
                        curRun = 0;
                    }
                }
                if (maxBlockedRun > LOCAL_RAYS) maxBlockedRun = LOCAL_RAYS;

                score += (raySum / LOCAL_RAYS) * 390;
                score += escapeDirs * 18;
                if (maxBlockedRun >= 7) {
                    score -= (maxBlockedRun - 5) * 440;
                }

                // Attraction douce vers les meilleurs amas de nourriture / carcasses
                let bestClusterBonus = 0;
                for (let ci = 0; ci < topClusters.length; ci++) {
                    const cl = topClusters[ci];
                    const dEnd = Math.hypot(cl.x - px, cl.y - py);
                    const pull = Math.min(460, Math.pow(cl.sum, 0.85) * (cl.isCarcass ? 34 : 26) * cl.compFactor);
                    const b = pull / (1 + dEnd / (320 * unit));
                    if (b > bestClusterBonus) bestClusterBonus = b;
                }
                score += bestClusterBonus;

                // Léger recentrage loin des bords morts de la carte
                if (hasBorder) {
                    const ratio = Math.hypot(px - mapSz, py - mapSz) / mapSz;
                    if (ratio > 0.65) {
                        score -= (ratio - 0.65) * 180;
                    }
                }

                // Économie de boost
                if (useBoost) {
                    score += cutoffBonus;
                    score -= (myLen < 35) ? 260 : 145;
                }

                // Stabilité / anti-tremblement
                if (lastAngle !== null) {
                    const diff = Math.abs(wrapAngle(targetAng - lastAngle));
                    if (diff < 0.8) score += (1 - diff / 0.8) * 14;
                }
                if (useBoost === lastBoost) {
                    score += 28;
                }
            }

            return { score, survivedAll };
        }

        // ---------------------------------------------------------------------
        // 8. Évaluation normale puis boost sur les meilleures pistes / urgence
        // ---------------------------------------------------------------------
        let bestAng = ang;
        let bestBoost = false;
        let bestScore = -Infinity;
        let anySafeNormal = false;

        const normalResults = [];
        for (let i = 0; i < candAngles.length; i++) {
            const ca = candAngles[i];
            const res = evaluateCandidate(ca, false);
            normalResults.push({ ang: ca, score: res.score, survivedAll: res.survivedAll });
            if (res.survivedAll) anySafeNormal = true;
            if (res.score > bestScore) {
                bestScore = res.score;
                bestAng = ca;
                bestBoost = false;
            }
        }

        // Autorise le boost : urgence vitale, ou assez de longueur (carcasse / cutoff)
        const canVoluntaryBoost = (myLen >= 24 || sc >= 0.68);
        const allowBoostEval = !anySafeNormal || bestScore < -1e6 || canVoluntaryBoost;

        if (allowBoostEval) {
            normalResults.sort((a, b) => b.score - a.score);
            const boostAngles = [];
            const pushUnique = (a) => {
                const wa = wrapAngle(a);
                for (let k = 0; k < boostAngles.length; k++) {
                    if (Math.abs(wrapAngle(boostAngles[k] - wa)) < 0.05) return;
                }
                boostAngles.push(wa);
            };
            for (let i = 0; i < Math.min(8, normalResults.length); i++) {
                pushUnique(normalResults[i].ang);
            }
            for (let i = 0; i < Math.min(2, topClusters.length); i++) {
                if (topClusters[i].isCarcass) {
                    pushUnique(Math.atan2(topClusters[i].y - y, topClusters[i].x - x));
                }
            }
            for (let i = 0; i < boostAngles.length; i++) {
                const ca = boostAngles[i];
                const res = evaluateCandidate(ca, true);
                if (res.score > bestScore) {
                    // Sans urgence, refuse d'épuiser un tout petit serpent
                    if (anySafeNormal && bestScore > -1e6 && !canVoluntaryBoost) continue;
                    bestScore = res.score;
                    bestAng = ca;
                    bestBoost = true;
                }
            }
        }

        lastAngle = bestAng;
        lastBoost = bestBoost;

        return {
            alive: true,
            angle: bestAng,
            boost: bestBoost,
            len: myLen,
            trapped: !openToWorld[TRAP_CENTER_IDX]
        };
    }

    window.slitherBot = {
        step,
        reset: resetState
    };

    // Rétrocompatibilité éventuelle
    window.bestAngle = () => {
        const r = step();
        return r && r.alive ? r.angle : null;
    };
})();