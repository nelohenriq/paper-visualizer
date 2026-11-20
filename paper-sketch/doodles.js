// Subject doodles for the paper-sketch page. build.mjs inlines this file into template.html.
// makeDoodles(s) returns { name: (rc, g, S, o) => void }; each draws inside an S×S box with rough.js options o
// (o.stroke is the colour, o.bg the canvas colour). Names must match MOTIFS in template.html's validate().
function makeDoodles(s) {
  const hatch = o => ({ ...o, fill: o.stroke, fillStyle: "hachure", hachureGap: 4, fillWeight: 1 });
  const blank = o => ({ ...o, fill: o.bg, fillStyle: "solid" });
  const glyph = ch => (rc, g, S, o) => g.append(s("text", { x: S / 2, y: S * .78, "text-anchor": "middle", "font-size": S * .85, fill: o.stroke, "font-family": "Kalam, cursive" }, ch));
  const rot = (g, deg, S) => { const r = s("g", { transform: `rotate(${deg} ${S / 2} ${S / 2})` }); g.append(r); return r; };
  return {
    network(rc, g, S, o) {
      const cols = [3, 4, 2].map((n, i) => Array.from({ length: n }, (_, j) => [S * (.12 + i * .38), S * (j + 1) / (n + 1)]));
      for (let i = 0; i < 2; i++) for (const a of cols[i]) for (const b of cols[i + 1]) g.append(rc.line(a[0], a[1], b[0], b[1], { ...o, strokeWidth: .9 }));
      cols.flat().forEach(p => g.append(rc.circle(p[0], p[1], S * .14, blank(o))));
    },
    matrix(rc, g, S, o) {
      const n = 4, c = S * .8 / n;
      for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) g.append(rc.rectangle(S * .1 + j * c, S * .1 + i * c, c, c, (i === j || (i + 2 * j) % 5 === 0) ? hatch(o) : { ...o, strokeWidth: .9 }));
    },
    tokens(rc, g, S, o) {
      const w = S * .24;
      for (let i = 0; i < 3; i++) {
        const x = S * .02 + i * (w + S * .1);
        g.append(rc.rectangle(x, S * .4, w, S * .2, i === 1 ? hatch(o) : o));
        if (i < 2) g.append(rc.line(x + w + 3, S * .5, x + w + S * .1 - 3, S * .5, o));
      }
    },
    chart(rc, g, S, o) {
      g.append(rc.line(S * .1, S * .08, S * .1, S * .9, o), rc.line(S * .1, S * .9, S * .94, S * .9, o),
        rc.curve([[S * .14, S * .78], [S * .35, S * .66], [S * .55, S * .58], [S * .74, S * .32], [S * .9, S * .16]], { ...o, strokeWidth: 2 }));
    },
    bars(rc, g, S, o) {
      [.35, .62, .48, .85].forEach((v, i) => g.append(rc.rectangle(S * (.12 + i * .2), S * (.9 - v * .8), S * .14, S * v * .8, hatch(o))));
      g.append(rc.line(S * .05, S * .9, S * .95, S * .9, o));
    },
    graph(rc, g, S, o) {
      const p = [[.2, .25], [.72, .15], [.5, .5], [.15, .78], [.82, .72]].map(([a, b]) => [a * S, b * S]);
      [[0, 2], [1, 2], [2, 3], [2, 4], [0, 1], [3, 4]].forEach(([a, b]) => g.append(rc.line(...p[a], ...p[b], o)));
      p.forEach((q, i) => g.append(rc.circle(q[0], q[1], S * .14, i === 2 ? hatch(o) : blank(o))));
    },
    atom(rc, g, S, o) {
      [0, 60, 120].forEach(deg => rot(g, deg, S).append(rc.ellipse(S / 2, S / 2, S * .9, S * .3, o)));
      g.append(rc.circle(S / 2, S / 2, S * .14, hatch(o)));
    },
    molecule(rc, g, S, o) {
      const hex = Array.from({ length: 6 }, (_, i) => [S / 2 + S * .25 * Math.cos(i * Math.PI / 3), S / 2 + S * .25 * Math.sin(i * Math.PI / 3)]);
      g.append(rc.polygon(hex, o), rc.line(hex[0][0], hex[0][1], S * .95, S * .5, o), rc.line(hex[4][0], hex[4][1], S * .38, S * .06, o));
      g.append(rc.circle(S * .95, S * .5, S * .1, hatch(o)), rc.circle(S * .38, S * .06, S * .1, hatch(o)));
    },
    dna(rc, g, S, o) {
      const a = [], b = [];
      for (let i = 0; i <= 12; i++) { const y = S * i / 12, dx = S * .25 * Math.sin(i / 12 * 2 * Math.PI); a.push([S / 2 + dx, y]); b.push([S / 2 - dx, y]); }
      g.append(rc.curve(a, o), rc.curve(b, o));
      for (let i = 1; i < 12; i += 2) g.append(rc.line(a[i][0], a[i][1], b[i][0], b[i][1], { ...o, strokeWidth: .9 }));
    },
    wave(rc, g, S, o) {
      const p = []; for (let i = 0; i <= 16; i++) p.push([S * i / 16, S / 2 - S * .3 * Math.sin(i / 16 * 4 * Math.PI)]);
      g.append(rc.curve(p, { ...o, strokeWidth: 2 }), rc.line(0, S / 2, S, S / 2, { ...o, strokeWidth: .8, strokeLineDash: [4, 6] }));
    },
    gear(rc, g, S, o) {
      const pts = Array.from({ length: 24 }, (_, i) => { const r = S * (i % 3 === 0 ? .46 : .36), a = i / 24 * 2 * Math.PI; return [S / 2 + r * Math.cos(a), S / 2 + r * Math.sin(a)]; });
      g.append(rc.polygon(pts, o), rc.circle(S / 2, S / 2, S * .26, hatch(o)));
    },
    layers(rc, g, S, o) {
      for (let i = 2; i >= 0; i--) { const y = S * (.18 + i * .22); g.append(rc.polygon([[S * .2, y], [S * .8, y], [S * .95, y + S * .2], [S * .05, y + S * .2]], i === 0 ? hatch(o) : blank(o))); }
    },
    magnifier(rc, g, S, o) { g.append(rc.circle(S * .42, S * .42, S * .55, o), rc.line(S * .62, S * .62, S * .92, S * .92, { ...o, strokeWidth: 4 })); },
    bulb(rc, g, S, o) {
      g.append(rc.circle(S / 2, S * .38, S * .5, o), rc.rectangle(S * .38, S * .64, S * .24, S * .18, hatch(o)));
      [[.5, .02, .5, -.1], [.12, .2, .02, .12], [.88, .2, .98, .12]].forEach(([a, b, c, e]) => g.append(rc.line(S * a, S * b, S * c, S * e, o)));
    },
    database(rc, g, S, o) {
      g.append(rc.ellipse(S / 2, S * .2, S * .7, S * .2, hatch(o)), rc.line(S * .15, S * .2, S * .15, S * .8, o), rc.line(S * .85, S * .2, S * .85, S * .8, o),
        rc.arc(S / 2, S * .8, S * .7, S * .2, 0, Math.PI, false, o), rc.arc(S / 2, S * .5, S * .7, S * .2, 0, Math.PI, false, { ...o, strokeWidth: .9 }));
    },
    cycle(rc, g, S, o) {
      g.append(rc.arc(S / 2, S / 2, S * .75, S * .75, 0.3, 2 * Math.PI - 0.3, false, { ...o, strokeWidth: 2 }));
      const x = S / 2 + S * .375 * Math.cos(-0.3), y = S / 2 + S * .375 * Math.sin(-0.3);
      g.append(rc.line(x, y, x - S * .14, y - S * .02, o), rc.line(x, y, x - S * .02, y + S * .14, o));
    },
    eye(rc, g, S, o) {
      g.append(rc.arc(S / 2, S * .72, S, S * .8, Math.PI * 1.15, Math.PI * 1.85, false, o), rc.arc(S / 2, S * .28, S, S * .8, Math.PI * .15, Math.PI * .85, false, o));
      g.append(rc.circle(S / 2, S / 2, S * .3, hatch(o)));
    },
    document(rc, g, S, o) {
      g.append(rc.rectangle(S * .2, S * .05, S * .6, S * .9, blank(o)));
      for (let i = 0; i < 5; i++) g.append(rc.line(S * .3, S * (.2 + i * .14), S * (i === 4 ? .55 : .7), S * (.2 + i * .14), { ...o, strokeWidth: .9 }));
    },
    sigma: glyph("Σ"), integral: glyph("∫"), theta: glyph("θ")
  };
}
