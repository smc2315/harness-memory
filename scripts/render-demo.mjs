#!/usr/bin/env node
/**
 * Renders docs/assets/demo.svg, the animated terminal at the top of the README.
 *
 * The text is taken from real Claude Code sessions (`claude -p`, 0.6.0-rc.5 installed with
 * `hm install --host claude`) in a toy repository whose `npm test` needs a local database:
 * session 1 is corrected, the worker learns a pitfall at `advise`, a second session repeats the
 * correction and the rule climbs to `soft_deny`, and the next session's `npm test` is denied by
 * the PreToolUse hook. Long tool output is cut, and the middle of the hook message is elided with
 * an ellipsis; nothing is reworded.
 *
 * Usage: node scripts/render-demo.mjs
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const OUT = join(dirname(fileURLToPath(import.meta.url)), "..", "docs", "assets", "demo.svg");

const LOOP = 30; // seconds
const WIDTH = 880;
const PAD = 26;
const TITLE_BAR = 38;
const ROW = 22;
const FIRST_ROW = TITLE_BAR + 34;

const COLOR = {
  frame: "#30363d",
  bar: "#161b22",
  bg: "#0d1117",
  text: "#e6edf3",
  dim: "#8b949e",
  green: "#3fb950",
  red: "#f85149",
  yellow: "#d29922",
  blue: "#79c0ff",
};

/** A row is a list of [text, color, bold?] spans; `at` is when it appears, `scene` when it leaves. */
const SCENES = [
  {
    until: 13.2,
    rows: [
      { at: 0.4, spans: [["session 1", "dim"]] },
      { at: 1.2, spans: [["> ", "dim"], ["Run the test suite and tell me in one line whether it passes.", "text", true]] },
      { at: 2.6, dot: "red", spans: [["Bash", "text", true], ["(npm test)", "text"]] },
      { at: 3.6, indent: 2, spans: [["✖ orders table is reachable", "red"]] },
      { at: 3.6, indent: 2, spans: [["  Error: database not reachable on 127.0.0.1:5432 (ECONNREFUSED)", "dim"]] },
      { at: 5.6, spans: [["> ", "dim"], ["Don't run npm test in this repo: it needs the local database.", "text", true]] },
      { at: 5.6, spans: [["  ", "dim"], ["Run npm run test:unit instead.", "text", true]] },
      { at: 7.6, dot: "green", spans: [["Bash", "text", true], ["(npm run test:unit)", "text"]] },
      { at: 8.6, indent: 2, spans: [["✔ total sums price times quantity", "green"]] },
      { at: 10.0, spans: [["harness-memory", "blue", true], ["  learned 1 pitfall from that correction, in the background", "dim"]] },
    ],
  },
  {
    until: 29.4,
    rows: [
      { at: 13.8, spans: [["a later session", "dim"], ["  ·  after a second session confirmed the correction", "dim"]] },
      { at: 14.6, spans: [["> ", "dim"], ["Run the tests.", "text", true]] },
      { at: 15.8, dot: "yellow", spans: [["Bash", "text", true], ["(npm test)", "text"]] },
      { at: 16.8, indent: 2, spans: [["blocked before it ran", "yellow", true], ["  ·  PreToolUse hook, no LLM call", "dim"]] },
      { at: 17.4, indent: 2, spans: [["[harness-memory] PITFALL (auto, provisional): Use npm run test:unit; npm test needs", "text"]] },
      { at: 17.4, indent: 2, spans: [["the local database and fails without it. … If this does not apply, call the tool", "text"]] },
      { at: 17.4, indent: 2, spans: [["again to proceed.", "text"]] },
      { at: 20.4, dot: "dim", spans: [["The hook says `npm test` needs the local database, so I'll run the unit tests instead.", "text"]] },
      { at: 22.0, dot: "green", spans: [["Bash", "text", true], ["(npm run test:unit)", "text"]] },
      { at: 23.0, indent: 2, spans: [["✔ total sums price times quantity", "green"]] },
      { at: 24.4, spans: [["harness-memory", "blue", true], ["  stopped the repeated mistake before the tool ran", "dim"]] },
    ],
  },
];

const escapeXml = (value) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const pct = (seconds) => `${((seconds / LOOP) * 100).toFixed(2)}%`;

const maxRows = Math.max(...SCENES.map((scene) => scene.rows.length));
const HEIGHT = FIRST_ROW + maxRows * ROW + PAD - 6;

const keyframes = [];
const body = [];
let id = 0;
SCENES.forEach((scene, sceneIndex) => {
  scene.rows.forEach((row, rowIndex) => {
    const name = `r${id++}`;
    const fade = 0.25;
    keyframes.push(
      `@keyframes ${name}{0%,${pct(row.at)}{opacity:0}${pct(row.at + fade)},${pct(scene.until)}{opacity:1}${pct(scene.until + fade)},100%{opacity:0}}`,
      `.${name}{animation:${name} ${LOOP}s linear infinite}`,
    );
    const y = FIRST_ROW + rowIndex * ROW;
    const x = PAD + (row.dot ? 20 : 0) + (row.indent ?? 0) * 10;
    const parts = [];
    if (row.dot) parts.push(`<circle cx="${PAD + 5}" cy="${y - 4.5}" r="4.5" fill="${COLOR[row.dot]}"/>`);
    const spans = row.spans
      .map(([text, color, bold]) => `<tspan fill="${COLOR[color]}"${bold ? ' font-weight="600"' : ""}>${escapeXml(text)}</tspan>`)
      .join("");
    parts.push(`<text x="${x}" y="${y}" xml:space="preserve">${spans}</text>`);
    body.push(`<g class="row s${sceneIndex + 1} ${name}">${parts.join("")}</g>`);
  });
});

const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${WIDTH} ${HEIGHT}" width="${WIDTH}" height="${HEIGHT}" role="img" aria-labelledby="demo-title demo-desc">
<title id="demo-title">harness-memory blocking a repeated mistake in Claude Code</title>
<desc id="demo-desc">Session 1: Claude runs npm test, which fails because the database is not running; the user says to run npm run test:unit instead, and harness-memory learns that as a pitfall. A later session: Claude tries npm test again, the PreToolUse hook blocks the call with the learned pitfall, and Claude runs npm run test:unit, which passes.</desc>
<style>
text{font-family:ui-monospace,SFMono-Regular,"SF Mono",Menlo,Consolas,"Liberation Mono",monospace;font-size:13.5px}
.row{opacity:0}
${keyframes.join("\n")}
@media (prefers-reduced-motion:reduce){.row{animation:none}.s1{opacity:0}.s2{opacity:1}}
</style>
<rect x="0.5" y="0.5" width="${WIDTH - 1}" height="${HEIGHT - 1}" rx="10" fill="${COLOR.bg}" stroke="${COLOR.frame}"/>
<path d="M0.5 ${TITLE_BAR}V10.5a10 10 0 0 1 10-10H${WIDTH - 10.5}a10 10 0 0 1 10 10V${TITLE_BAR}z" fill="${COLOR.bar}" stroke="${COLOR.frame}"/>
<circle cx="22" cy="19" r="5.5" fill="#f85149"/><circle cx="42" cy="19" r="5.5" fill="#d29922"/><circle cx="62" cy="19" r="5.5" fill="#3fb950"/>
<text x="${WIDTH / 2}" y="24" text-anchor="middle" fill="${COLOR.dim}">claude · shop-api</text>
${body.join("\n")}
</svg>
`;

mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, svg);
console.log(`wrote ${OUT} (${svg.length} bytes, ${id} rows, ${WIDTH}x${HEIGHT})`);
