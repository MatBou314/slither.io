const food_prox = 2000;

const dangers_prox = 400000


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
            if (dist_sq < dangers_prox) dangers.push({x: pt.xx, y: pt.yy, dist_sq})
        }
    }
                
    return {
        x: me.xx,
        y: me.yy,
        ang: me.ang,
        sc: me.sc,
        food: window.foods ? window.foods.filter(f => (f !== null) && Math.abs(f.xx - me.xx) < food_prox && Math.abs(f.yy - me.yy) < food_prox).map(f => ({x: f.xx, y: f.yy, sz: f.sz})) : null,
        dangers,
    } 
}