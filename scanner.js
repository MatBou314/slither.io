window.getInfos = (reachFactor = 350) => {
    if (!window.slither) return null;
    const me = window.slither;

    const {sc} = me;
    const reach = reachFactor * sc;
    const head_reach = sc * 1200

    SECTORS = 16
    const trap_reach = 900 * sc

    const bodies = [];
    const heads = [];
    const radar = new Array(SECTORS).fill(trap_reach);
    const allSnakes = window.slithers || window.snakes || [];
    for (const s of allSnakes) {
        if (!s || s === me || s.id === me.id) continue;
        if (Math.abs(s.xx - me.xx) < head_reach && Math.abs(s.yy - me.yy) < head_reach) {
            heads.push({x: s.xx, y: s.yy, ang: s.ang, sp: s.sp});
            bodies.push(s.xx)
            bodies.push(s.yy)
        }
        const {pts} = s;
        for (let i = 0; i < pts.length; i++) {
            const pt = pts[i];
            if (!pt || pt.dying) continue;

            const dx = pt.xx - me.xx
            const dy = pt.yy - me.yy
            if (Math.abs(dx) < reach && Math.abs(dy) < reach) {
                bodies.push(pt.xx)
                bodies.push(pt.yy)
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
            if (Math.abs(f.xx - me.xx) < reach && Math.abs(f.yy - me.yy) < reach) {
                food.push(f.xx, f.yy, f.sz);
            }
        }
    }

    return {
        x: me.xx,
        y: me.yy,
        ang: me.ang,
        sc,
        sp: me.sp,
        food,
        bodies,
        heads,
        map_sz: window.grd,
        radar
    } 
}