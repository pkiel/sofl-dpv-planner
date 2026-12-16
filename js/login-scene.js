// Login backdrop: a procedurally drawn seafloor (grayscale rubble and coral, viewed from above)
// with an original DPV-diver silhouette cruising over it. On sign-in the diver scoots off screen.

// Small seeded random so the scene looks the same on every visit.
function rng(seed) {
  return () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
}

export function drawSeafloor(canvas) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = canvas.clientWidth, h = canvas.clientHeight;
  canvas.width = w * dpr; canvas.height = h * dpr;
  const ctx = canvas.getContext("2d");
  ctx.scale(dpr, dpr);
  const r = rng(20261216);

  // Pale water-light background.
  const bg = ctx.createRadialGradient(w / 2, h * 0.45, 0, w / 2, h / 2, Math.max(w, h) * 0.75);
  bg.addColorStop(0, "#f7f9fa"); bg.addColorStop(1, "#e9eef1");
  ctx.fillStyle = bg; ctx.fillRect(0, 0, w, h);

  const cx = w / 2, cy = h / 2, rx = w * 0.46, ry = h * 0.42;
  // Density falls off toward the edge of a big ellipse, like a patch of rubble on sand.
  const inPatch = () => {
    for (;;) {
      const a = r() * Math.PI * 2, d = Math.pow(r(), 0.6);
      const x = cx + Math.cos(a) * rx * d * (0.85 + r() * 0.3);
      const y = cy + Math.sin(a) * ry * d * (0.85 + r() * 0.3);
      return { x, y, d };
    }
  };
  const gray = (l, a = 1) => `rgba(${l},${l + 2},${l + 4},${a})`;

  // Fine sand grains.
  const grains = Math.round(w * h / 90);
  for (let i = 0; i < grains; i++) {
    const p = inPatch();
    const l = 150 + Math.floor(r() * 80);
    ctx.fillStyle = gray(l, 0.55 + r() * 0.4 - p.d * 0.3);
    const s = 0.8 + r() * 2.6;
    ctx.fillRect(p.x, p.y, s, s);
  }

  // Rubble stones: irregular shaded blobs with a soft drop shadow.
  const stone = (x, y, size) => {
    const pts = 7 + Math.floor(r() * 5), rot = r() * 6.28;
    ctx.beginPath();
    for (let k = 0; k <= pts; k++) {
      const a = rot + (k / pts) * Math.PI * 2;
      const rr = size * (0.65 + r() * 0.45);
      const px = x + Math.cos(a) * rr, py = y + Math.sin(a) * rr * 0.8;
      k ? ctx.lineTo(px, py) : ctx.moveTo(px, py);
    }
    ctx.closePath();
    const g = ctx.createRadialGradient(x - size * 0.35, y - size * 0.4, size * 0.1, x, y, size * 1.1);
    const base = 165 + Math.floor(r() * 50);
    g.addColorStop(0, gray(Math.min(245, base + 45))); g.addColorStop(1, gray(base - 55));
    ctx.save();
    ctx.shadowColor = "rgba(0,0,0,.28)"; ctx.shadowBlur = size * 0.5; ctx.shadowOffsetX = size * 0.15; ctx.shadowOffsetY = size * 0.25;
    ctx.fillStyle = g; ctx.fill();
    ctx.restore();
    // pores
    const pores = Math.floor(size / 3);
    for (let k = 0; k < pores; k++) {
      ctx.fillStyle = gray(base - 70, 0.5);
      ctx.beginPath();
      ctx.arc(x + (r() - 0.5) * size * 1.1, y + (r() - 0.5) * size * 0.9, 0.6 + r() * size * 0.06, 0, 6.28);
      ctx.fill();
    }
  };

  // Branch coral fragments: rounded capsules with polyp dots.
  const branch = (x, y, len, thick) => {
    const a = r() * Math.PI;
    ctx.save();
    ctx.translate(x, y); ctx.rotate(a);
    ctx.shadowColor = "rgba(0,0,0,.3)"; ctx.shadowBlur = thick * 0.8; ctx.shadowOffsetY = thick * 0.35;
    const g = ctx.createLinearGradient(0, -thick / 2, 0, thick / 2);
    const base = 190 + Math.floor(r() * 40);
    g.addColorStop(0, gray(Math.min(248, base + 40))); g.addColorStop(1, gray(base - 60));
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.roundRect(-len / 2, -thick / 2, len, thick, thick / 2); ctx.fill();
    if (r() < 0.5) { // a side branch
      ctx.rotate(0.7 * (r() < 0.5 ? 1 : -1));
      ctx.beginPath(); ctx.roundRect(0, -thick * 0.4, len * 0.45, thick * 0.8, thick * 0.4); ctx.fill();
    }
    ctx.restore();
    ctx.save(); ctx.translate(x, y); ctx.rotate(a);
    for (let k = 0; k < len / 4; k++) {
      ctx.fillStyle = gray(120, 0.45);
      ctx.beginPath(); ctx.arc(-len / 2 + r() * len, (r() - 0.5) * thick * 0.7, 0.8 + r() * 1.2, 0, 6.28); ctx.fill();
    }
    ctx.restore();
  };

  const scale = Math.min(w, h) / 900;
  const n = Math.round(520 * (w * h) / (1400 * 900));
  for (let i = 0; i < n; i++) {
    const p = inPatch();
    const big = r() < 0.06 ? 2.2 : 1;
    const size = (5 + r() * 16) * big * scale * (1.2 - p.d * 0.6);
    if (r() < 0.25) branch(p.x, p.y, size * 5, size * 1.2);
    else stone(p.x, p.y, size);
  }
}

// Diver silhouette, original artwork. Body drawn once, reused for outline + fill.
export const DIVER_SVG = `
<svg viewBox="0 0 600 260" aria-hidden="true" style="overflow:visible">
  <defs>
    <g id="dv-shape">
      <path d="M92 96 L18 70 Q4 66 6 80 L10 112 Q12 124 26 120 L96 116 Z"/>
      <path d="M118 182 L52 196 Q38 199 42 212 L50 236 Q54 246 66 240 L128 204 Z"/>
      <path d="M262 120 Q200 104 160 108 Q128 110 96 100 L92 118 Q130 132 160 132 Q205 134 258 150 Z"/>
      <path d="M265 140 Q215 150 182 166 Q150 180 120 182 L126 204 Q160 200 196 186 Q232 174 272 160 Z"/>
      <rect x="236" y="58" width="176" height="46" rx="23" transform="rotate(6 324 81)"/>
      <ellipse cx="338" cy="126" rx="98" ry="40" transform="rotate(8 338 126)"/>
      <circle cx="440" cy="106" r="30"/>
      <rect x="455" y="94" width="22" height="26" rx="7"/>
      <path d="M392 132 Q430 150 452 176" stroke-width="28" stroke-linecap="round" fill="none"/>
      <rect x="420" y="158" width="168" height="66" rx="33"/>
      <rect x="398" y="150" width="34" height="82" rx="10"/>
    </g>
    <filter id="dv-shadow" x="-30%" y="-60%" width="160%" height="260%"><feGaussianBlur stdDeviation="9"/></filter>
  </defs>
  <g class="dv-shadow" transform="translate(30 60)" fill="rgba(20,30,40,.28)" stroke="rgba(20,30,40,.28)" filter="url(#dv-shadow)"><use href="#dv-shape"/></g>
  <g fill="#fff" stroke="#fff" stroke-width="12" stroke-linejoin="round"><use href="#dv-shape"/></g>
  <g fill="#0d1820" stroke="#0d1820"><use href="#dv-shape" stroke-width="0"/></g>
  <path d="M400 196 L340 150 M400 196 L350 142" stroke="#fff" stroke-width="3" fill="none"/>
  <g class="prop-wash" fill="none" stroke="rgba(255,255,255,.8)" stroke-width="3" stroke-linecap="round">
    <path d="M392 170 q-30 -6 -60 0"/><path d="M392 192 q-40 0 -80 8"/><path d="M392 212 q-30 8 -60 8"/>
  </g>
</svg>`;

// Plays the exit: card drops away, diver accelerates off to the right, scene fades.
export function playExit(scene) {
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  return new Promise(resolve => {
    if (reduce) { scene.classList.add("fade-out"); return setTimeout(resolve, 300); }
    scene.classList.add("launch");
    setTimeout(() => scene.classList.add("fade-out"), 1150);
    setTimeout(resolve, 1550);
  });
}
