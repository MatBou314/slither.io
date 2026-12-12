const prox_radius = 1400;
const prox_zone = prox_radius * prox_radius


window.getInfos = () => {
    if (!window.slither) return null;
    const me = window.slither;


    const dangers = [];
    const allSnakes = window.slithers || window.snakes || [];
    for (const s of allSnakes) {
        if (!s || s === me || s.id === me.id) continue;
        const {pts} = s;
        for (let i = 0; i < pts.length; i += 2) {
            const pt = pts[i];
            if (!pt || pt.dying) continue;
            const dx = pt.xx - me.xx;
            const dy = pt.yy - me.yy;
            const dist_sq = dx * dx + dy * dy;
            if (dist_sq < prox_zone) dangers.push({x: pt.xx, y: pt.yy, dist_sq})
        }
    }
                
    return {
        x: me.xx,
        y: me.yy,
        ang: me.ang,
        sc: me.sc,
        food: window.foods ? window.foods.filter(f => (f !== null) && Math.abs(f.xx - me.xx) < prox_radius && Math.abs(f.yy - me.yy) < prox_radius).map(f => ({xx: f.xx, yy: f.yy, sz: f.sz})) : null,
        dangers,
    } 
}