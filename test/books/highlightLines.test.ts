// Adapted from Readside (https://github.com/bilskyi/obsidian-readside), as changed in a personal fork
// at commit 51f9634: obsidian/test/highlightLines.test.ts.
// Copyright (c) 2026 bilskyi. MIT License; see LICENSE.
// Changed for Marknest: import paths.
import { describe, expect, it } from 'vitest';
import { lineBoxes, type Box } from '../../src/books/renderers/pdf/highlightLines';

const b = (left: number, top: number, right: number, bottom: number): Box => ({ left, top, right, bottom });

// Measured on a pdf.js text layer at 100 %: a line of 11 px serif and CJK runs, each fully selected run given
// as its span box (bottom 143.25 serif, 142.46 CJK) followed by its text box (the fallback fonts' heights).
const readside = { span: b(63.76, 132.26, 104.04, 143.25), text: b(63.76, 129.59, 104.04, 145.59) };
const ha = { span: b(106.79, 131.47, 117.78, 142.46), text: b(106.79, 130.8, 117.78, 142.14) };
const pdf = { span: b(120.56, 132.26, 140.73, 143.25), text: b(120.56, 129.59, 140.73, 145.59) };
const to = { span: b(143.45, 131.47, 154.44, 142.46), text: b(143.45, 130.8, 154.44, 142.14) };
const epub = { span: b(157.22, 132.26, 185.31, 143.25), text: b(157.22, 129.59, 185.31, 145.59) };
const woYomu = { span: b(188.06, 131.47, 254.02, 142.46), text: b(188.06, 130.8, 254.02, 142.14) };
// The rest of the line (serif 101 px, CJK 186 px), then the next line.
const rest = [
  b(256.85, 132.26, 296.53, 143.25),
  b(299.26, 131.47, 375.12, 142.46),
  b(375.15, 132.26, 414.84, 143.25),
  b(417.63, 131.47, 461.59, 142.46),
  b(461.63, 132.26, 482.99, 143.25),
  b(482.99, 131.47, 537.95, 142.46),
  b(538, 131.47, 548.99, 142.46),
];
const nextLine = [b(63.76, 148.73, 240.11, 159.72), b(240.32, 149.52, 306.4, 160.51)];
const runs = [...[readside, ha, pdf, to, epub, woYomu].map((r) => r.span), ...rest, ...nextLine];

describe('lineBoxes', () => {
  it('nothing to paint: no boxes', () => {
    expect(lineBoxes([])).toEqual([]);
    expect(lineBoxes([b(10, 10, 10, 20), b(10, 10, 20, 10)])).toEqual([]);
  });

  it('a line of overlapping span and text boxes: one box over all of them', () => {
    // The selection starts at the first run's start: that run gives its text box only.
    const rects = [readside.text, ...[ha, pdf, to, epub, woYomu].flatMap((r) => [r.span, r.text])];
    const boxes = lineBoxes(rects, runs);
    expect(boxes).toHaveLength(1);
    expect(boxes[0]).toEqual({ left: 63.76, top: 129.59, right: 254.02, bottom: 142.46 });
  });

  it("every highlight on a line shares its bottom: where most of the line's runs end", () => {
    // CJK runs cover 274 px of the line, serif ones 189 px. Not the selected words' own runs (serif, 143.25)
    // nor their text boxes (145.59).
    expect(lineBoxes([readside.text, ha.text, pdf.text], runs)[0].bottom).toBe(142.46);
    // A part of one run is its text box only.
    expect(lineBoxes([pdf.text], runs)[0].bottom).toBe(142.46);
    expect(lineBoxes([woYomu.span, woYomu.text], runs)[0].bottom).toBe(142.46);
  });

  it('superscripts and subscripts join their line and leave its bottom where the text sits', () => {
    const main = b(63.76, 240.13, 159.95, 251.11);
    const sup = b(159.97, 237.2, 165.08, 246.35);
    const after = b(164.56, 240.13, 276.03, 251.11);
    const sub = b(332.61, 244.56, 337.73, 253.72);
    const tail = b(337.21, 240.13, 448.96, 251.11);
    const between = b(280.72, 240.13, 332.58, 251.11);
    const runs = [main, sup, after, between, sub, tail];
    const boxes = lineBoxes([main, sup, after, between, sub, tail], runs);
    expect(boxes).toHaveLength(1);
    expect(boxes[0]).toEqual({ left: 63.76, top: 237.2, right: 448.96, bottom: 251.11 });
  });

  it('separate lines stay separate, in text order, even when their text boxes overlap a little', () => {
    const line1 = b(63.76, 129.59, 548.99, 145.59);
    const line2 = b(63.76, 143.0, 548.95, 159.0); // 2.6 px of 16 overlap the line above
    const boxes = lineBoxes([line1, line2]);
    expect(boxes.map((x) => x.top)).toEqual([129.59, 143.0]);
  });

  it('word gaps join; a column gutter on the same line does not', () => {
    // 11 px text: a 2.8 px word gap, then a 24 px gutter to the right column.
    const left1 = b(63.76, 98.52, 120.52, 109.51);
    const left2 = b(123.31, 97.73, 294.12, 108.72);
    const right = b(318.35, 98.52, 381.23, 109.51);
    const boxes = lineBoxes([left1, left2, right]);
    expect(boxes.map((x) => [x.left, x.right])).toEqual([
      [63.76, 294.12],
      [318.35, 381.23],
    ]);
  });

  it('a highlight running from the left column into the right one keeps text order, not page order', () => {
    // Two left-column lines, then the right column's first line, which sits level with the first of them.
    const l1 = b(220, 100, 294, 111);
    const l2 = b(63, 117, 292, 128);
    const r1 = b(318, 100, 546, 111);
    const boxes = lineBoxes([l1, l2, r1]);
    expect(boxes.map((x) => [x.left, x.top])).toEqual([
      [220, 100],
      [63, 117],
      [318, 100],
    ]);
  });

  it("each column's box takes its own column's line bottom", () => {
    // Level lines, a 24 px gutter: a CJK run on the left (231 px), a serif one on the right (228 px).
    const colRuns = [b(63, 97.73, 294, 108.72), b(318, 98.52, 546, 109.51)];
    const boxes = lineBoxes([b(63, 97.73, 150, 108.72), b(318, 95.85, 400, 111.85)], colRuns);
    expect(boxes.map((x) => x.bottom)).toEqual([108.72, 109.51]);
  });

  // From a two-column journal paper at 100 % (9 pt text): a subsection heading and the next line in the left
  // column, and a larger section heading in the right column sitting level with the gap between those lines.
  const left1 = [b(47.14, 448.3, 61.39, 462.3), b(70.44, 448.55, 162.68, 461.89)];
  const left2 = [b(56.38, 463.46, 174.89, 476.79), b(177.78, 463.21, 183.77, 477.21)];
  const rightHeading = [b(309.32, 455.21, 319.71, 471.88), b(331.01, 455.54, 387.81, 472.21)];
  const paperRuns = [
    b(47.14, 450.97, 61.39, 460.55),
    b(70.44, 451.22, 162.68, 460.44),
    b(56.38, 466.13, 174.89, 475.34),
    b(177.78, 465.88, 183.77, 475.46),
    b(184.52, 465.88, 286.47, 475.34),
    b(47.14, 481.03, 286.65, 490.25),
    b(309.32, 457.88, 319.71, 469.67),
    b(331.01, 458.21, 387.81, 469.56),
  ];

  it('a taller line in the other column joins neither of the two lines it sits level with', () => {
    const boxes = lineBoxes([...left1, ...left2, ...rightHeading], paperRuns);
    expect(boxes.map((x) => [x.left, x.top, x.right])).toEqual([
      [47.14, 448.3, 162.68],
      [56.38, 463.21, 183.77],
      [309.32, 455.21, 387.81],
    ]);
  });

  // A list in the right column: "(1) techrep" and "研究報告（必須）" set apart by a tab stop.
  const item = [
    b(309.32, 285.38, 324.09, 299.38),
    b(327.79, 287.28, 363.02, 296.86),
    b(327.79, 286.61, 363.02, 296.61),
    b(363.02, 286.61, 367.81, 296.61),
    b(381.31, 288.29, 455.1, 297.51),
    b(381.31, 285.63, 455.1, 298.96),
  ];
  const listRuns = [
    b(309.32, 288.04, 324.09, 297.62),
    b(327.79, 287.28, 363.02, 296.86),
    b(381.31, 288.29, 455.1, 297.51),
    b(309.32, 302.86, 324.84, 312.45),
    b(327.79, 302.19, 368.06, 311.77),
    b(381.31, 303.2, 547.35, 312.42),
  ];
  // The paragraph around the list: its lines run across the tab stop.
  const paragraph = [
    b(318.55, 258.49, 547.19, 267.71),
    b(309.32, 273.4, 355.45, 282.61),
    b(318.55, 318.02, 548.85, 327.24),
  ];

  it('a tab stop that text nearby runs across joins: one box for the line', () => {
    const boxes = lineBoxes(item, [...listRuns, ...paragraph]);
    expect(boxes).toEqual([{ left: 309.32, top: 285.38, right: 455.1, bottom: 297.51 }]);
  });

  it('a wide gap nothing nearby runs across is taken for a gutter: the line splits there', () => {
    const boxes = lineBoxes(item, listRuns);
    expect(boxes.map((x) => [x.left, x.right])).toEqual([
      [309.32, 367.81],
      [381.31, 455.1],
    ]);
  });

  it('text that runs on from one column to the other on the same line (drawn row by row) never joins', () => {
    // Left line, right line, next left line, next right line; the left column's lines end a little short of its edge.
    const rects = [
      b(47.14, 463.21, 286.47, 477.21),
      b(309.32, 463.46, 548.6, 476.79),
      b(47.14, 478.11, 286.65, 492.11),
      b(309.32, 478.36, 548.6, 491.7),
    ];
    const runs = [
      b(47.14, 451, 291.1, 460.5),
      b(47.14, 466.13, 286.47, 475.34),
      b(47.14, 481.03, 286.65, 490.25),
      b(309.32, 451, 548.6, 460.5),
      b(309.32, 466.13, 548.6, 475.34),
      b(309.32, 481.03, 548.6, 490.25),
    ];
    expect(lineBoxes(rects, runs).map((x) => [x.left, x.top])).toEqual([
      [47.14, 463.21],
      [309.32, 463.46],
      [47.14, 478.11],
      [309.32, 478.36],
    ]);
  });

  it('without runs under a line, its own rects are weighed by width', () => {
    const wide = b(0, 0, 100, 10);
    const narrow = b(100, 0, 110, 12);
    expect(lineBoxes([narrow, wide])[0].bottom).toBe(10);
    // Runs elsewhere on the page don't count.
    expect(lineBoxes([narrow, wide], [b(0, 200, 300, 212)])[0].bottom).toBe(10);
  });
});
