
import React, { useMemo, useRef, useState } from "react";

// --------------------------- Utilities ---------------------------

function seededRandom(seed: number) {
  // Mulberry32
  let t = seed + 0x6d2b79f5;
  return function () {
    t |= 0;
    t = (t + 0x6d2b79f5) | 0;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

function tokenizeLexicon(text: string): string[] {
  return text
    .replace(/\s+/g, " ")
    .replace(/[^a-zA-Z'\-\s]/g, " ")
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => w.length > 0);
}

function mean(xs: number[]): number {
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0;
}

function variance(xs: number[]): number {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  return mean(xs.map((x) => (x - m) * (x - m)));
}

function std(xs: number[]): number {
  return Math.sqrt(variance(xs));
}

function zNormalize(xs: number[]): number[] {
  const m = mean(xs);
  const s = std(xs) || 1;
  return xs.map((x) => (x - m) / s);
}

function rollingWindows<T>(arr: T[], size: number, step = size): T[][] {
  const out: T[][] = [];
  for (let i = 0; i + size <= arr.length; i += step) out.push(arr.slice(i, i + size));
  return out;
}

function autocorrPeakStrength(xs: number[]): number {
  const n = xs.length;
  if (n < 8) return 0;
  const m = mean(xs);
  const denom = xs.reduce((a, x) => a + (x - m) * (x - m), 0) || 1;
  let best = 0;
  for (let lag = 1; lag < Math.min(32, n - 1); lag++) {
    let num = 0;
    for (let i = 0; i < n - lag; i++) num += (xs[i] - m) * (xs[i + lag] - m);
    best = Math.max(best, num / denom);
  }
  return Math.max(0, Math.min(1, best));
}

function spikeCount(xs: number[], zThresh = 2.0): number {
  const z = zNormalize(xs);
  let c = 0;
  for (let i = 0; i < z.length; i++) if (Math.abs(z[i]) >= zThresh) c++;
  return c;
}

function plateauScore(xs: number[], tol = 0.15): number {
  if (xs.length < 2) return 0;
  const s = std(xs) || 1;
  let close = 0;
  for (let i = 1; i < xs.length; i++) if (Math.abs(xs[i] - xs[i - 1]) <= tol * s) close++;
  return close / (xs.length - 1);
}

function transpose(matrix: number[][]): number[][] {
  if (matrix.length === 0) return [];
  const cols = Math.max(...matrix.map((r) => r.length));
  const out: number[][] = Array.from({ length: cols }, () => []);
  for (const row of matrix) for (let c = 0; c < cols; c++) out[c].push(row[c] ?? row[row.length - 1]);
  return out;
}

function toNumberArray(raw: string): number[] {
  return raw
    .split(/[,\\s\\n\\r]+/)
    .map((s) => s.trim())
    .filter((s) => s.length)
    .map((s) => Number(s))
    .filter((x) => Number.isFinite(x));
}

function parseCSV(text: string): number[][] {
  const lines = text.trim().split(/\r?\n/);
  const rows = lines.map((ln) => ln.split(/[;,\\t]/).map((s) => s.trim()));
  const numericRows: number[][] = [];
  for (const r of rows) {
    const nums = r.map((s) => Number(s)).filter((x) => Number.isFinite(x));
    if (nums.length) numericRows.push(nums);
  }
  return numericRows;
}

type StructureForm = "fragmentary" | "mirrored" | "cascading" | "inverted";
type RecurrenceForm = "exact" | "echo" | "negation" | "delayed";

interface Indices {
  structure: StructureForm;
  recurrence: RecurrenceForm;
  disruption: number;
}

function mapFeaturesToIndices(
  oscRegularity: number,
  burstiness: number,
  plateaus: number,
  seed = 1
): Indices {
  const rng = seededRandom(Math.floor((oscRegularity + 1) * (burstiness + 1) * (plateaus + 1) * 1e6) + seed);
  const sPick = oscRegularity * 0.7 + plateaus * 0.3;
  const structure: StructureForm = sPick > 0.66 ? "mirrored" : sPick > 0.33 ? "cascading" : plateaus > 0.6 ? "fragmentary" : "inverted";
  const recurrence: RecurrenceForm = oscRegularity > 0.7 ? "exact" : burstiness > 0.6 ? "negation" : oscRegularity > 0.4 ? "echo" : "delayed";
  const disruption = Math.max(0, Math.min(1, 0.2 + 0.8 * burstiness));
  return { structure, recurrence, disruption: disruption * (0.9 + 0.2 * rng()) };
}

function sliceLexicon(rng: () => number, lex: string[], n: number): string[] {
  const out: string[] = [];
  for (let i = 0; i < n; i++) out.push(lex[Math.floor(rng() * lex.length)]);
  return out;
}

function applyRecurrence(form: RecurrenceForm, phraseA: string, phraseB: string, rng: () => number): [string, string] {
  switch (form) {
    case "exact":
      return [phraseA, phraseA];
    case "echo": {
      const a = phraseA.split(" ");
      const b = [...a];
      if (a.length > 2) {
        const i = Math.floor(rng() * a.length);
        b[i] = phraseB.split(" ")[0] || b[i];
      }
      return [phraseA, b.join(" ")];
    }
    case "negation":
      return [phraseA, `not ${phraseA}`];
    case "delayed":
      return [phraseA, phraseB];
  }
}

function composeSentence(
  rng: () => number,
  lex: string[],
  indices: Indices,
  targetWords = 12
): string {
  const a = sliceLexicon(rng, lex, Math.max(3, Math.floor(targetWords / 2))).join(" ");
  const b = sliceLexicon(rng, lex, Math.max(3, Math.floor(targetWords / 2))).join(" ");
  const pair = applyRecurrence(indices.recurrence, a, b, rng)!;
  const [p1, p2] = pair;

  let out = "";
  switch (indices.structure) {
    case "fragmentary":
      out = `${p1.split(" ").slice(0, 4).join(" ")}. ${p2.split(" ").slice(0, 3).join(" ")}.`;
      break;
    case "mirrored":
      out = `${p1}; ${p2}; ${p2}; ${p1}.`;
      break;
    case "cascading":
      out = `${p1}, ${p2}, ${sliceLexicon(rng, lex, 4).join(" ")}.`;
      break;
    case "inverted": {
      const aWords = p1.split(" ");
      const bWords = p2.split(" ");
      out = `${bWords.reverse().join(" ")}; ${aWords.reverse().join(" ")}.`;
      break;
    }
  }
  if (rng() < indices.disruption) out = out.replace(/\.$/, " — ");
  return out.replace(/\s+/g, " ").replace(/\s([,;:.!?])/g, "$1").trim();
}

const DEFAULT_LEXICON = `
Call me Ishmael. Some years ago—never mind how long precisely—having little or no
money in my purse, and nothing particular to interest me on shore, I thought I
would sail about a little and see the watery part of the world. It is a way I
have of driving off the spleen and regulating the circulation. Whenever I find
myself growing grim about the mouth; whenever it is a damp, drizzly November in
my soul; whenever I find myself involuntarily pausing before coffin warehouses,
and bringing up the rear of every funeral I meet; and especially whenever my hypos
get such an upper hand of me, that it requires a strong moral principle to prevent
me from deliberately stepping into the street, and methodically knocking people's
hats off—then, I account it high time to get to sea as soon as I can.
`;

export default function CageBoardMVP() {
  const [rawCSV, setRawCSV] = useState("");
  const [rawList, setRawList] = useState("");
  const [lexText, setLexText] = useState(DEFAULT_LEXICON);
  const [seed, setSeed] = useState(42);
  const [windowSize, setWindowSize] = useState(32);
  const [step, setStep] = useState(32);
  const [wordsPerSentence, setWordsPerSentence] = useState(14);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const dataset = useMemo(() => {
    let rows: number[][] = [];
    if (rawCSV.trim().length) rows = parseCSV(rawCSV);
    else if (rawList.trim().length) rows = toNumberArray(rawList).map((v) => [v]);
    if (rows.length === 0) return [] as number[][];
    const cols = Math.max(...rows.map((r) => r.length));
    const normalized: number[][] = rows.map((r) => {
      const last = r[r.length - 1] ?? 0;
      return Array.from({ length: cols }, (_, i) => (r[i] ?? last));
    });
    return normalized;
  }, [rawCSV, rawList]);

  const metaSignal = useMemo(() => {
    if (dataset.length === 0) return [] as number[];
    const cols = transpose(dataset);
    const zCols = cols.map(zNormalize);
    const len = zCols[0].length;
    const out: number[] = [];
    for (let i = 0; i < len; i++) {
      let sum = 0;
      for (let c = 0; c < zCols.length; c++) sum += zCols[c][i] ?? zCols[c][zCols[c].length - 1] ?? 0;
      out.push(sum / zCols.length);
    }
    return out;
  }, [dataset]);

  const windows = useMemo(() => rollingWindows(metaSignal, windowSize, step), [metaSignal, windowSize, step]);

  const features = useMemo(
    () =>
      windows.map((w) => {
        const reg = autocorrPeakStrength(w);
        const varr = std(w);
        const spikes = spikeCount(w);
        const bursts = Math.min(1, (spikes / Math.max(1, w.length)) * 8);
        const plats = plateauScore(w);
        return { reg, bursts, plats };
      }),
    [windows]
  );

  const indicesList = useMemo(
    () => features.map((f, i) => mapFeaturesToIndices(f.reg, f.bursts, f.plats, seed + i)),
    [features, seed]
  );

  const lexicon = useMemo(() => tokenizeLexicon(lexText), [lexText]);

  const outputs = useMemo(() => {
    const outs: string[] = [];
    for (let i = 0; i < indicesList.length; i++) {
      const rng = seededRandom(seed + i * 97);
      const sentence = composeSentence(rng, lexicon, indicesList[i], wordsPerSentence);
      outs.push(sentence);
    }
    return outs;
  }, [indicesList, lexicon, seed, wordsPerSentence]);

  return (
    <div className="mx-auto max-w-5xl p-6 space-y-6">
      <header className="space-y-2">
        <h1 className="text-2xl font-bold">Signal Ecology Cage-Board — MVP</h1>
        <p className="text-sm text-gray-600">
          Universal lens mapping any numeric time series to structural text outputs using a bounded lexicon. No domain assumptions; reproducible by seed.
        </p>
      </header>

      <section className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="space-y-3">
          <h2 className="font-semibold">1) Load Data</h2>
          <div className="flex gap-2">
            <input
              ref={fileRef}
              type="file"
              accept=".csv,.txt"
              className="hidden"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                const txt = await f.text();
                setRawCSV(txt);
              }}
            />
            <button className="px-3 py-2 rounded-xl bg-gray-900 text-white" onClick={() => fileRef.current?.click()}>
              Upload CSV/TXT
            </button>
            <button
              className="px-3 py-2 rounded-xl bg-gray-200"
              onClick={() => {
                setRawCSV("");
                setRawList("");
              }}
            >
              Clear
            </button>
          </div>
          <textarea
            value={rawList}
            onChange={(e) => setRawList(e.target.value)}
            placeholder="Or paste numbers: 1, 2, 3, 5, 8, 13..."
            className="w-full h-24 p-2 rounded-xl border"
          />
          <details className="text-sm text-gray-600">
            <summary className="cursor-pointer">CSV parsing note</summary>
            <p>We auto-skip non-numeric columns. Multi-column data are normalized per column and averaged into a single meta-signal.</p>
          </details>
          <div className="grid grid-cols-3 gap-3">
            <label className="text-sm">
              Window
              <input
                type="number"
                min={8}
                max={512}
                value={windowSize}
                onChange={(e) => setWindowSize(Number(e.target.value))}
                className="mt-1 w-full border rounded-md p-1"
              />
            </label>
            <label className="text-sm">
              Step
              <input
                type="number"
                min={1}
                max={512}
                value={step}
                onChange={(e) => setStep(Number(e.target.value))}
                className="mt-1 w-full border rounded-md p-1"
              />
            </label>
            <label className="text-sm">
              Seed
              <input
                type="number"
                value={seed}
                onChange={(e) => setSeed(Number(e.target.value))}
                className="mt-1 w-full border rounded-md p-1"
              />
            </label>
          </div>
        </div>

        <div className="space-y-3">
          <h2 className="font-semibold">2) Choose Lexicon</h2>
          <textarea value={lexText} onChange={(e) => setLexText(e.target.value)} className="w-full h-48 p-2 rounded-xl border" />
          <p className="text-xs text-gray-600">
            Paste a bounded fragment (e.g., Moby-Dick ch. 32–36, Finnegans Wake ALP, Laing's Knots). We keep punctuation light; compounds and apostrophes preserved.
          </p>
          <label className="text-sm">
            Words per sentence
            <input
              type="number"
              min={6}
              max={40}
              value={wordsPerSentence}
              onChange={(e) => setWordsPerSentence(Number(e.target.value))}
              className="mt-1 w-full border rounded-md p-1"
            />
          </label>
        </div>
      </section>

      <section className="space-y-2">
        <h2 className="font-semibold">3) Outputs</h2>
        {metaSignal.length === 0 ? (
          <p className="text-gray-500 text-sm">Load data to generate text. Try pasting: 0, 1, 0, -1, 0, 1, 0, -1 ...</p>
        ) : (
          <div className="space-y-3">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {windows.slice(0, 6).map((w, i) => {
                const f = features[i];
                const idx = indicesList[i];
                return (
                  <div key={i} className="rounded-2xl border p-3 shadow-sm">
                    <div className="text-xs uppercase tracking-wide text-gray-500">Window {i + 1}</div>
                    <div className="text-sm">Regularity: {f.reg.toFixed(2)}</div>
                    <div className="text-sm">Burstiness: {f.bursts.toFixed(2)}</div>
                    <div className="text-sm">Plateaus: {f.plats.toFixed(2)}</div>
                    <div className="mt-2 text-xs text-gray-500">
                      Structure: <b>{idx?.structure}</b>; Recurrence: <b>{idx?.recurrence}</b>; Disruption: <b>{idx?.disruption.toFixed(2)}</b>
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="space-y-2">
              {outputs.map((o, i) => (
                <p key={i} className="text-lg leading-relaxed">
                  {o}
                </p>
              ))}
            </div>
          </div>
        )}
      </section>

      <footer className="pt-4 text-xs text-gray-500">
        <p>Universal lens → features (regularity, burstiness, plateaus) → indices (structure, recurrence, disruption) → bounded lexicon composer. Deterministic by seed.</p>
      </footer>
    </div>
  );
}
