window.getInfos = (reachFactor = 350) => {
    if (!window.slither) return null;
    const me = window.slither;

    const {sc} = me;
    const reach = reachFactor * sc;
    const head_reach = sc * 1200

    const bodies = [];
    const heads = [];
    const allSnakes = window.slithers || window.snakes || [];
    for (const s of allSnakes) {
        if (!s || s === me || s.id === me.id) continue;
        if (Math.abs(s.xx - me.xx) < head_reach && Math.abs(s.yy - me.yy) < head_reach) {
            heads.push({x: s.xx, y: s.yy, ang: s.ang, sp: s.sp});
            bodies.push({x: s.xx, y:s.yy})
        }
        const {pts} = s;
        for (let i = 0; i < pts.length; i++) {
            const pt = pts[i];
            if (!pt || pt.dying) continue;
            if (Math.abs(pt.xx - me.xx) < reach && Math.abs(pt.yy - me.yy) < reach) bodies.push({x: pt.xx, y: pt.yy})
        }
    }

    return {
        x: me.xx,
        y: me.yy,
        ang: me.ang,
        sc,
        sp: me.sp,
        food: window.foods ? window.foods.filter(f => (f !== null) && Math.abs(f.xx - me.xx) < reach && Math.abs(f.yy - me.yy) < reach).map(f => ({x: f.xx, y: f.yy, sz: f.sz})) : null,
        bodies,
        heads,
        map_sz: window.grd
    } 
}