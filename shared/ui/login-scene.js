// Login backdrop: a pale water column with simple flat silhouettes along the bottom
// (corals, sea fans, sponges, a wreck, an anchor, a few fish), seen from the side,
// with an original DPV-diver silhouette cruising above. On sign-in the diver scoots off screen.

// Small seeded random so the scene looks the same on every visit.
function rng(seed) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

export function drawSeafloor(canvas) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = canvas.clientWidth,
    h = canvas.clientHeight;
  canvas.width = w * dpr;
  canvas.height = h * dpr;
  let ctx = canvas.getContext("2d");
  ctx.scale(dpr, dpr);
  const r = rng(20261219);
  const u = Math.min(w / 1400, h / 900) * 1.15; // size unit

  // Water: light at the top, a touch deeper toward the bottom.
  const bg = ctx.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, "#f6f9fb");
  bg.addColorStop(1, "#dde6eb");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // Two layers: far (pale) and near (darker), both still well below the diver's contrast.
  const FAR = "#cfdbe2",
    NEAR = "#a9bbc6";

  // Gently rolling sand line at height y0 (fraction of h).
  const ground = (y0, amp, color) => {
    const ph = r() * 6.28,
      base = h * y0;
    const y = x => base + Math.sin(x / (w * 0.18) + ph) * amp * u + Math.sin(x / (w * 0.07) + ph * 2) * amp * 0.35 * u;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(0, h);
    for (let x = 0; x <= w + 8; x += 8) ctx.lineTo(x, y(x));
    ctx.lineTo(w, h);
    ctx.closePath();
    ctx.fill();
    return y;
  };

  // --- Silhouette pieces. Each draws in the current fillStyle/strokeStyle at base point (x, y). ---

  // Branching (staghorn-style) coral: short trunk, limbs that splay out then curve upward.
  const branchCoral = (x, y, s) => {
    ctx.lineCap = "round";
    const limb = (x1, y1, a, len, th, depth) => {
      const up = a + (-Math.PI / 2 - a) * 0.45; // tips bend back toward vertical
      const x2 = x1 + Math.cos(up) * len,
        y2 = y1 + Math.sin(up) * len;
      ctx.lineWidth = th;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.quadraticCurveTo(x1 + Math.cos(a) * len * 0.55, y1 + Math.sin(a) * len * 0.55, x2, y2);
      ctx.stroke();
      if (depth <= 0) return;
      const kids = 2 + (r() < 0.4 ? 1 : 0);
      for (let k = 0; k < kids; k++) {
        const spread = (k / (kids - 1) - 0.5) * 1.5 + (r() - 0.5) * 0.3;
        limb(x2, y2, up + spread, len * (0.8 + r() * 0.2), th * 0.75, depth - 1);
      }
    };
    limb(x, y, -Math.PI / 2 + (r() - 0.5) * 0.2, 30 * s, 14 * s, 3);
  };

  // Sea fan: a stubby stalk fanning into a fine, wide lattice.
  const seaFan = (x, y, s) => {
    ctx.lineCap = "round";
    const limb = (x1, y1, a, len, th, depth) => {
      const x2 = x1 + Math.cos(a) * len,
        y2 = y1 + Math.sin(a) * len;
      ctx.lineWidth = th;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
      if (depth <= 0) return;
      const sp = 0.2 + r() * 0.1;
      limb(x2, y2, a - sp - (a + Math.PI / 2) * 0.15, len * 0.9, Math.max(1.1, th * 0.72), depth - 1);
      limb(x2, y2, a + sp - (a + Math.PI / 2) * 0.15, len * 0.9, Math.max(1.1, th * 0.72), depth - 1);
    };
    ctx.lineWidth = 8 * s;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x, y - 14 * s);
    ctx.stroke();
    for (const a of [-2.25, -1.85, -1.57, -1.29, -0.89]) limb(x, y - 14 * s, a, 22 * s, 5 * s, 5);
  };

  // Brain coral: a smooth dome with meandering grooves cut through it.
  const dome = (x, y, s) => {
    const rw = 62 * s,
      rh = 46 * s;
    ctx.beginPath();
    ctx.ellipse(x, y, rw, rh, 0, Math.PI, 2 * Math.PI);
    ctx.closePath();
    ctx.fill();
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(x, y, rw * 0.9, rh * 0.88, 0, Math.PI, 2 * Math.PI);
    ctx.clip();
    ctx.globalCompositeOperation = "destination-out";
    ctx.lineWidth = 2.2 * s;
    ctx.lineCap = "round";
    for (let k = 1; k <= 4; k++) {
      const yy = y - rh * (k / 5);
      ctx.beginPath();
      for (let xx = x - rw; xx <= x + rw; xx += 4 * s) {
        const yv = yy + Math.sin((xx - x) / (7 * s) + k * 1.7) * 3.5 * s;
        xx === x - rw ? ctx.moveTo(xx, yv) : ctx.lineTo(xx, yv);
      }
      ctx.stroke();
    }
    ctx.restore();
  };

  // Barrel sponge: flared tube.
  const barrel = (x, y, s) => {
    const bw = 26 * s,
      tw = 38 * s,
      ht = 78 * s;
    ctx.beginPath();
    ctx.moveTo(x - bw, y);
    ctx.quadraticCurveTo(x - bw * 1.25, y - ht * 0.6, x - tw, y - ht);
    ctx.quadraticCurveTo(x, y - ht * 0.88, x + tw, y - ht);
    ctx.quadraticCurveTo(x + bw * 1.25, y - ht * 0.6, x + bw, y);
    ctx.closePath();
    ctx.fill();
  };

  // Tube sponges / sea rods: a cluster of upright fingers.
  const fingers = (x, y, s) => {
    ctx.lineCap = "round";
    const n = 3 + Math.floor(r() * 3);
    for (let k = 0; k < n; k++) {
      const dx = (k - (n - 1) / 2) * 11 * s,
        len = (40 + r() * 55) * s,
        lean = (r() - 0.5) * 22 * s;
      ctx.lineWidth = (6 + r() * 5) * s;
      ctx.beginPath();
      ctx.moveTo(x + dx, y);
      ctx.quadraticCurveTo(x + dx + lean * 0.2, y - len * 0.6, x + dx + lean, y - len);
      ctx.stroke();
    }
  };

  // Admiralty anchor lying tilted in the sand.
  const anchor = (x, y, s, tilt) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(tilt);
    ctx.scale(s, s);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.moveTo(0, -4);
    ctx.lineTo(0, -120);
    ctx.stroke(); // shank
    ctx.beginPath();
    ctx.moveTo(-34, -100);
    ctx.lineTo(34, -100);
    ctx.stroke(); // stock
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.arc(0, -132, 11, 0, 6.28);
    ctx.stroke(); // ring
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.arc(0, -46, 46, 0.35, Math.PI - 0.35);
    ctx.stroke(); // arms
    for (const sx of [-1, 1]) {
      // flukes
      const ax = sx * 46 * Math.cos(0.35),
        ay = -46 + 46 * Math.sin(0.35);
      ctx.beginPath();
      ctx.moveTo(ax - sx * 4, ay + 6);
      ctx.lineTo(ax + sx * 10, ay - 22);
      ctx.lineTo(ax + sx * 14, ay + 4);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  };

  // Wreck: a listing hull with a deckhouse, a broken mast and portholes.
  const wreck = (x, y, s, list) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(list);
    ctx.scale(s, s);
    ctx.beginPath();
    ctx.moveTo(-230, -70);
    ctx.lineTo(205, -70);
    ctx.lineTo(250, -98); // deck, bow rises
    ctx.quadraticCurveTo(232, -30, 180, 10);
    ctx.lineTo(-200, 10); // stem and keel
    ctx.quadraticCurveTo(-232, -20, -230, -70);
    ctx.closePath(); // stern
    ctx.rect(-150, -118, 110, 50); // deckhouse
    ctx.rect(-130, -146, 60, 30); // bridge
    ctx.rect(-40, -98, 34, 30); // hatch
    ctx.fill();
    ctx.lineCap = "round";
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.moveTo(60, -70);
    ctx.lineTo(70, -190);
    ctx.stroke(); // mast
    ctx.beginPath();
    ctx.moveTo(70, -190);
    ctx.lineTo(96, -168);
    ctx.stroke(); // snapped top
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(40, -150);
    ctx.lineTo(98, -150);
    ctx.stroke(); // yard
    // Portholes punched out with the water colour behind.
    ctx.globalCompositeOperation = "destination-out";
    for (let k = 0; k < 7; k++) {
      ctx.beginPath();
      ctx.arc(-150 + k * 50, -36, 7, 0, 6.28);
      ctx.fill();
    }
    ctx.beginPath();
    ctx.rect(-10, -40, 38, 30);
    ctx.fill(); // hole in the hull
    ctx.restore();
  };

  // Small fish.
  const fish = (x, y, s, dir) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(s * dir, s);
    ctx.beginPath();
    ctx.moveTo(14, 0);
    ctx.quadraticCurveTo(2, -8, -10, 0);
    ctx.quadraticCurveTo(2, 8, 14, 0);
    ctx.moveTo(-8, 0);
    ctx.lineTo(-17, -6);
    ctx.lineTo(-17, 6);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  };

  // Things are drawn on their own layer, then ground, so wreck portholes cut through
  // only the object and show the water behind, not the sand.
  const layer = (color, y0, amp, items) => {
    const off = document.createElement("canvas");
    off.width = canvas.width;
    off.height = canvas.height;
    const o = off.getContext("2d");
    o.scale(dpr, dpr);
    const real = ctx;
    ctx = o;
    ctx.fillStyle = color;
    ctx.strokeStyle = color;
    const gy = ground(y0, amp, color);
    for (const it of items) it(gy);
    ctx = real;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(off, 0, 0);
    ctx.restore();
  };

  const s = u;
  // Far layer: the wreck on the right, a reef line and a fan.
  layer(FAR, 0.86, 10, [
    gy => wreck(w * 0.76, gy(w * 0.76) + 6 * s, s * 1.05, -0.06),
    gy => dome(w * 0.06, gy(w * 0.06) + 4, s * 1.2),
    gy => seaFan(w * 0.2, gy(w * 0.2), s * 1.3),
    gy => fingers(w * 0.33, gy(w * 0.33), s * 1.1),
    gy => branchCoral(w * 0.5, gy(w * 0.5) + 2, s * 1.1),
    gy => barrel(w * 0.94, gy(w * 0.94) + 4, s * 0.9),
    () => {
      for (let k = 0; k < 6; k++) fish(w * (0.62 + r() * 0.1), h * (0.6 + r() * 0.06), s * (0.9 + r() * 0.4), -1);
    }
  ]);
  // Near layer: anchor, corals and sponges in the foreground.
  layer(NEAR, 0.95, 8, [
    gy => branchCoral(w * 0.09, gy(w * 0.09) + 2, s * 1.35),
    gy => anchor(w * 0.27, gy(w * 0.27) - 6 * s, s * 1.05, 0.38),
    gy => barrel(w * 0.4, gy(w * 0.4) + 4, s * 1.05),
    gy => dome(w * 0.6, gy(w * 0.6) + 6, s),
    gy => fingers(w * 0.68, gy(w * 0.68), s * 1.2),
    gy => seaFan(w * 0.83, gy(w * 0.83), s * 1.1),
    gy => branchCoral(w * 0.97, gy(w * 0.97) + 2, s * 1.1),
    () => {
      for (let k = 0; k < 4; k++) fish(w * (0.86 + r() * 0.08), h * (0.3 + r() * 0.08), s * (1 + r() * 0.3), 1);
    }
  ]);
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
    if (reduce) {
      scene.classList.add("fade-out");
      return setTimeout(resolve, 300);
    }
    scene.classList.add("launch");
    setTimeout(() => scene.classList.add("fade-out"), 1150);
    setTimeout(resolve, 1550);
  });
}
