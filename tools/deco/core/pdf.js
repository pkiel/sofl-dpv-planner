// Writes pages of shapes (see card.js) as a PDF, with the built-in Helvetica fonts so nothing needs embedding.

// Widths of characters 32 to 126, in thousandths of the font size
const REGULAR = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556,
  556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833,
  722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556,
  556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334,
  260, 334, 584
];
const BOLD = [
  278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556,
  556, 556, 556, 333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833,
  722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611,
  556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389,
  280, 389, 584
];

/** Anything outside plain ASCII would need an embedded font. */
const plain = text => text.replace(/–/g, "-").replace(/[^ -~]/g, "?");

export function textWidth(text, size, bold = false) {
  const widths = bold ? BOLD : REGULAR;
  return ([...plain(text)].reduce((sum, c) => sum + widths[c.charCodeAt(0) - 32], 0) * size) / 1000;
}

const n = value => String(Math.round(value * 1000) / 1000);
const rgb = hex => [1, 3, 5].map(i => n(parseInt(hex.slice(i, i + 2), 16) / 255)).join(" ");
const point = (x, y) => `${n(x)} ${n(y)}`;
const KAPPA = 0.5523; // control points that make four curves an ellipse

const DRAW = {
  rect: s => [
    s.fill && `${rgb(s.fill)} rg ${point(s.x, s.y)} ${point(s.w, s.h)} re f`,
    s.stroke && `${rgb(s.stroke)} RG ${n(s.line)} w ${point(s.x, s.y)} ${point(s.w, s.h)} re S`
  ],
  text: ({ text, size, bold, color, align, x, y }) => {
    const left = align === "left" ? x : x - textWidth(text, size, bold) / 2;
    const escaped = plain(text).replace(/[\\()]/g, "\\$&");
    return [`BT ${rgb(color)} rg /${bold ? "F2" : "F1"} ${n(size)} Tf ${point(left, y)} Td (${escaped}) Tj ET`];
  },
  diamond: ({ cx, cy, rx, ry, stroke, line }) => [
    `${rgb(stroke)} RG ${n(line)} w ${point(cx, cy + ry)} m ${point(cx + rx, cy)} l ` +
      `${point(cx, cy - ry)} l ${point(cx - rx, cy)} l s`
  ],
  ellipse: ({ cx, cy, rx, ry, stroke, line }) => {
    const at = (x, y) => point(cx + x * rx, cy + y * ry);
    const k = KAPPA;
    const curves = [
      [at(1, k), at(k, 1), at(0, 1)],
      [at(-k, 1), at(-1, k), at(-1, 0)],
      [at(-1, -k), at(-k, -1), at(0, -1)],
      [at(k, -1), at(1, -k), at(1, 0)]
    ];
    return [`${rgb(stroke)} RG ${n(line)} w ${at(1, 0)} m ${curves.map(c => `${c.join(" ")} c`).join(" ")} s`];
  }
};

/** The PDF file as a string of plain ASCII. */
export function pdfFile(pages, title) {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${6 + i * 2} 0 R`).join(" ")}] >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>",
    `<< /Title (${plain(title).replace(/[\\()]/g, "\\$&")}) >>`
  ];
  pages.forEach(({ width, height, shapes }, i) => {
    const content = shapes
      .flatMap(s => DRAW[s.type](s))
      .filter(Boolean)
      .join("\n");
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${point(width, height)}] /Contents ${7 + i * 2} 0 R ` +
        "/Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> >>",
      `<< /Length ${content.length} >>\nstream\n${content}\nendstream`
    );
  });
  let file = "%PDF-1.4\n";
  const offsets = objects.map((body, i) => {
    const offset = file.length;
    file += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return String(offset).padStart(10, "0");
  });
  const xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map(o => `${o} 00000 n \n`).join("")}`;
  return `${file}${xref}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${file.length}\n%%EOF\n`;
}
