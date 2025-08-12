
import React, { useMemo, useRef, useState, useEffect } from "react";

/**
 * Signal Ecology Cage-Board — MVP (Universal Lens)
 * - Preset selector (Raw / Geological / Biological)
 * - Engaged-channel checkboxes (filter which columns drive the meta-signal)
 * - Manual "Generate" button with disabled state + status line
 * - Cage + Finnegans Wake note card
 * - Pop-out explainers for Window / Step / Seed
 * - Minimal, serif-first UI (pairs with index.html tailwind config)
 */

/* ============================= Utilities ============================= */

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

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const variance = (xs: number[]) => (xs.length < 2 ? 0 : mean(xs.map((x) => (x - mean(xs)) ** 2)));
const std = (xs: number[]) => Math.sqrt(variance(xs));

const zNormalize = (xs: number[]) => {
  const m = mean(xs);
  const s = std(xs) || 1;
  return xs.map((x) => (x - m) / s);
};

function rollingWindows<T>(arr: T[], size: number, step = size): T[][] {
  const out: T[][] = [];
  for (let i = 0; i + size <= arr.length; i += step) out.push(arr.slice(i, i + size));
  return out;
}

function autocorrPeakStrength(xs: number[]): number {
  // Simple normalized autocorr peak across small lags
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
  // Fraction of adjacent pairs within tol * std dev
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
    .split(/[,\s\n\r]+/)
    .map((s) => s.trim())
    .filter((s) => s.length)
    .map((s) => Number(s))
    .filter((x) => Number.isFinite(x));
}

/* ============================= Presets ============================= */

type PresetKey = "raw" | "geo" | "bio";

const PRESETS: Record<
  PresetKey,
  {
    label: string;
    channels: string[]; // expected column names if CSV has a header row
    sampleCSV: string;  // demo data to auto-fill
    note?: string;
  }
> = {
  raw: {
    label: "Raw numbers",
    channels: ["value"],
    sampleCSV: `value
0.2
0.5
0.1
0.8
0.3
0.4
0.7
0.2
0.9
0.1
0.6
0.4
0.5
0.8
0.2
0.3
0.7
0.6
0.2
0.1`,
    note: "Minimal single-column feed for quick tests.",
  },
  geo: {
    label: "Geological phenomena",
    channels: ["seismic", "tilt", "gas_flux", "temp"],
    sampleCSV: `seismic,tilt,gas_flux,temp
0.02,0.01,220,18.1
0.05,0.01,225,18.3
0.80,0.03,260,18.5
0.06,0.01,230,18.7
0.60,0.06,300,19.0
0.04,0.01,240,19.3
0.90,0.08,340,19.7
0.07,0.02,250,20.1
0.05,0.02,255,20.4
0.70,0.05,310,20.8
0.06,0.02,260,21.0
0.05,0.02,262,21.3
0.80,0.09,370,21.6
0.03,0.02,258,21.0
0.02,0.02,257,20.6
0.01,0.02,256,20.2`,
    note: "Spiky seismic + slow tilt + drifting gas/temp.",
  },
  bio: {
    label: "Biological phenomena",
    channels: ["bio_potential", "transpiration", "lum", "motion"],
    sampleCSV: `bio_potential,transpiration,lum,motion
-0.2,0.10,120,0.01
-0.1,0.11,125,0.01
0.3,0.12,130,0.02
-0.1,0.10,128,0.01
0.5,0.15,135,0.03
-0.2,0.11,129,0.01
0.6,0.18,142,0.04
-0.1,0.10,130,0.01
0.4,0.16,138,0.03
-0.2,0.11,129,0.01
0.7,0.20,146,0.05
-0.1,0.10,131,0.02
0.3,0.14,136,0.02
-0.2,0.10,130,0.01`,
    note: "Quasi-oscillatory bioelectric + modulated light/motion.",
  },
};

/* ============================= Indices & Composer ============================= */

type StructureForm = "fragmentary" | "mirrored" | "cascading" | "inverted";
type RecurrenceForm = "exact" | "echo" | "negation" | "delayed";
interface Indices {
  structure: StructureForm;
  recurrence: RecurrenceForm;
  disruption: number; // 0..1 probability
}

function mapFeaturesToIndices(
  oscRegularity: number, // 0..1
  burstiness: number,    // 0..1
  plateaus: number,      // 0..1
  seed = 1
): Indices {
  const rng = seededRandom(
    Math.floor((oscRegularity + 1) * (burstiness + 1) * (plateaus + 1) * 1e6) + seed
  );
  const sPick = oscRegularity * 0.7 + plateaus * 0.3;
  const structure: StructureForm =
    sPick > 0.66 ? "mirrored" :
    sPick > 0.33 ? "cascading" :
    plateaus > 0.6 ? "fragmentary" : "inverted";

  const recurrence: RecurrenceForm =
    oscRegularity > 0.7 ? "exact" :
    burstiness   > 0.6 ? "negation" :
    oscRegularity > 0.4 ? "echo" : "delayed";

  const disruption = Math.max(0, Math.min(1, 0.2 + 0.8 * burstiness));
  return { structure, recurrence, disruption: disruption * (0.9 + 0.2 * rng()) };
}

function sliceLexicon(rng: () => number, lex: string[], n: number): string[] {
  const out: string[] = [];
  for (let i = 0; i < n; i++) out.push(lex[Math.floor(rng() * lex.length)]);
  return out;
}

function applyRecurrence(
  form: RecurrenceForm, phraseA: string, phraseB: string, rng: () => number
): [string, string] {
  switch (form) {
    case "exact": return [phraseA, phraseA];
    case "echo": {
      const a = phraseA.split(" "); const b = [...a];
      if (a.length > 2) { const i = Math.floor(rng() * a.length); b[i] = (phraseB.split(" ")[0] || b[i]); }
      return [phraseA, b.join(" ")];
    }
    case "negation": return [phraseA, `not ${phraseA}`];
    case "delayed":  return [phraseA, phraseB];
  }
}

function composeSentence(
  rng: () => number, lex: string[], indices: Indices, targetWords = 12
): string {
  const a = sliceLexicon(rng, lex, Math.max(3, Math.floor(targetWords / 2))).join(" ");
  const b = sliceLexicon(rng, lex, Math.max(3, Math.floor(targetWords / 2))).join(" ");
  const [p1, p2] = applyRecurrence(indices.recurrence, a, b, rng);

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
      const aw = p1.split(" "), bw = p2.split(" ");
      out = `${bw.reverse().join(" ")}; ${aw.reverse().join(" ")}.`;
      break;
    }
  }
  if (rng() < indices.disruption) out = out.replace(/\.$/, " — ");
  return out.replace(/\s+/g, " ").replace(/\s([,;:.!?])/g, "$1").trim();
}

/* ============================= Default Lexicon ============================= */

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

/* ============================= Small UI bits ============================= */

function InfoTip({ title, children }: { title: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <span className="relative inline-flex items-center">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="ml-2 text-xs px-1.5 py-0.5 border border-hair rounded-full hover:bg-hair/40"
        aria-label={`Explain ${title}`}
        title={title}
      >
        i
      </button>
      {open && (
        <div className="absolute z-10 top-full mt-2 w-64 p-3 text-sm bg-white border border-hair rounded-lg shadow">
          {children}
        </div>
      )}
    </span>
  );
}

/* ============================= Component ============================= */

export default function CageBoardMVP() {
  // Inputs
  const [rawCSV, setRawCSV] = useState("");
  const [rawList, setRawList] = useState("");
  const [lexText, setLexText] = useState(DEFAULT_LEXICON);

  // Settings
  const [seed, setSeed] = useState(42);
  const [windowSize, setWindowSize] = useState(32);
  const [step, setStep] = useState(32);
  const [wordsPerSentence, setWordsPerSentence] = useState(14);

  // Presets + channel engagement
  const [preset, setPreset] = useState<PresetKey>("raw");
  const [engaged, setEngaged] = useState<Record<string, boolean>>({});

  // Output state
  const [featuresOut, setFeaturesOut] = useState<{ reg: number; bursts: number; plats: number }[]>([]);
  const [indicesOut, setIndicesOut] = useState<ReturnType<typeof mapFeaturesToIndices>[]>([]);
  const [outputs, setOutputs] = useState<string[]>([]);
  const [status, setStatus] = useState<string>("Ready. Choose a preset or paste data, then click Generate.");

  const fileRef = useRef<HTMLInputElement | null>(null);

  // Apply preset (fills sample CSV and engages all channels by default)
  function applyPreset(p: PresetKey, fillSample = true) {
    setPreset(p);
    const ch = PRESETS[p].channels;
    const next: Record<string, boolean> = {};
    ch.forEach((c) => (next[c] = true));
    setEngaged(next);
    if (fillSample) {
      setRawCSV(PRESETS[p].sampleCSV);
      setRawList("");
    }
  }

  // Initialize on mount with Geological + friendly window/step
  useEffect(() => {
    applyPreset("geo", true);
    setWindowSize(10);
    setStep(5);
  }, []);

  /* ---------- Parsing with optional headers & engaged filtering ---------- */

  const dataset = useMemo(() => {
    // If CSV present, prefer it
    if (rawCSV.trim().length) {
      const lines = rawCSV.trim().split(/\r?\n/);
      const header = lines[0].split(/[;,\t]/).map((s) => s.trim());
      const hasHeader = header.some((h) => isNaN(Number(h)) && h.length > 0);

      let rows: number[][] = [];
      if (hasHeader) {
        // Use only engaged columns by header name
        const idxs = header
          .map((name, i) => (engaged[name] ? i : -1))
          .filter((i) => i >= 0);

        const body = lines.slice(1).map((ln) => ln.split(/[;,\t]/).map((s) => s.trim()));
        for (const r of body) {
          const nums = idxs.map((i) => Number(r[i])).filter((x) => Number.isFinite(x));
          if (nums.length) rows.push(nums);
        }
      } else {
        // No header: read numeric cells; leave as-is (user can still paste multi-col numeric)
        const rawRows = lines.map((ln) =>
          ln
            .split(/[;,\t]/)
            .map((s) => Number(s.trim()))
            .filter((x) => Number.isFinite(x))
        );
        rows = rawRows.filter((r) => r.length);
      }

      if (rows.length === 0) return [] as number[][];
      const cols = Math.max(...rows.map((r) => r.length));
      const normalized: number[][] = rows.map((r) => {
        const last = r[r.length - 1] ?? 0;
        return Array.from({ length: cols }, (_, i) => (r[i] ?? last));
        // forward-fill to equalize row length
      });
      return normalized;
    }

    // Else, use pasted numbers as a single column
    if (rawList.trim().length) {
      return toNumberArray(rawList).map((v) => [v]);
    }

    return [] as number[][];
  }, [rawCSV, rawList, engaged]);

  // Meta-signal: z-normalize each column, then average across engaged columns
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

  /* ------------------------------ Generate ------------------------------ */

  const handleGenerate = () => {
    console.log("Generate clicked. metaSignal:", metaSignal.length, "window:", windowSize, "step:", step);
    if (metaSignal.length < windowSize) {
      setStatus(`Need at least ${windowSize} samples (you have ${metaSignal.length}).`);
      setFeaturesOut([]);
      setIndicesOut([]);
      setOutputs([]);
      return;
    }
    const feats = windows.map((w) => {
      const reg = autocorrPeakStrength(w);
      const spikes = spikeCount(w);
      const bursts = Math.min(1, (spikes / Math.max(1, w.length)) * 8);
      const plats = plateauScore(w);
      return { reg, bursts, plats };
    });
    const idxs = feats.map((f, i) => mapFeaturesToIndices(f.reg, f.bursts, f.plats, seed + i));

    const lexiconTokens = (lexText.trim().length ? lexText : DEFAULT_LEXICON)
      .replace(/\s+/g, " ")
      .replace(/[^a-zA-Z'\-\s]/g, " ")
      .split(/\s+/)
      .filter(Boolean);

    const outs = idxs.map((idx, i) => {
      const rng = seededRandom(seed + i * 97);
      return composeSentence(rng, lexiconTokens, idx, wordsPerSentence);
    });

    setFeaturesOut(feats);
    setIndicesOut(idxs);
    setOutputs(outs);
    setStatus(`Generated ${outs.length} sentences.`);
  };

  /* ------------------------------- Render ------------------------------- */

  return (
    <div className="mx-auto max-w-6xl p-8 space-y-8">
      <header className="space-y-2 pb-6 border-b border-hair">
        <h1 className="text-3xl font-bold tracking-tight">Cage-Board</h1>
        <p className="text-sm text-neutral-600 max-w-2xl">
        An open-ended instrument that listens to numbers, environments, and organisms, translating their signals into structural text through chance operations and bounded vocabularies.
        </p>
      </header>

      <section className="grid grid-cols-1 lg:grid-cols-3 gap-10">
        <div className="lg:col-span-2 space-y-6">
          {/* 1) Load Data */}
          <div className="space-y-4">
            <h2 className="text-xl font-semibold">1) Load data</h2>

            {/* Preset selector */}
            <div className="space-y-2">
              <label className="text-sm font-medium">Input preset</label>
              <div className="flex flex-wrap items-center gap-2">
                {(["raw", "geo", "bio"] as PresetKey[]).map((k) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => applyPreset(k)}
                    className={`px-3 py-1.5 rounded-full border ${
                      preset === k ? "bg-ink text-white border-ink" : "border-hair hover:bg-hair/30"
                    }`}
                  >
                    {PRESETS[k].label}
                  </button>
                ))}
                {PRESETS[preset].note && (
                  <span className="text-xs text-neutral-500">{PRESETS[preset].note}</span>
                )}
              </div>
            </div>

            {/* Engaged channels */}
            {PRESETS[preset].channels.length > 0 && (
              <div className="space-y-2">
                <label className="text-sm font-medium">Engaged channels</label>
                <div className="flex flex-wrap gap-3">
                  {PRESETS[preset].channels.map((ch) => (
                    <label key={ch} className="inline-flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={!!engaged[ch]}
                        onChange={(e) =>
                          setEngaged((old) => ({ ...old, [ch]: e.target.checked }))
                        }
                      />
                      <span>{ch}</span>
                    </label>
                  ))}
                </div>
                <p className="text-xs text-neutral-500">
                  Only engaged columns (by header name) are used from your CSV. If your CSV has no
                  headers, numeric columns are used as-is.
                </p>
              </div>
            )}

            {/* Upload / Paste */}
            <div className="flex flex-wrap gap-2 items-center">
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
                  setRawList("");
                }}
              />
              <button
                className="px-3 py-2 rounded-full border border-hair hover:bg-hair/30"
                onClick={() => fileRef.current?.click()}
              >
                Upload CSV/TXT
              </button>
              <button
                className="px-3 py-2 rounded-full border border-hair hover:bg-hair/30"
                onClick={() => {
                  // Quick sine sample for proof
                  const N = 64;
                  const arr = Array.from({ length: N }, (_, i) =>
                    Math.sin((i / N) * Math.PI * 10).toFixed(3)
                  );
                  setRawCSV("");
                  setRawList(arr.join(", "));
                }}
              >
                Try a sample
              </button>
              <button
                className="px-3 py-2 rounded-full border border-hair hover:bg-hair/30"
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
              className="w-full h-24 p-3 rounded-xl border border-hair"
            />
            <p className="text-xs text-neutral-500">
              We accept one or more numeric columns. Non-numeric cells are ignored; headers are fine.
            </p>
          </div>

          {/* 2) Lexicon */}
          <div className="space-y-3">
            <h2 className="text-xl font-semibold">2) Choose lexicon</h2>
            <textarea
              value={lexText}
              onChange={(e) => setLexText(e.target.value)}
              className="w-full h-40 p-3 rounded-xl border border-hair"
            />
            <p className="text-xs text-neutral-500">
              Paste a bounded fragment (e.g., <i>Moby-Dick</i> ch. 32–36, <i>Finnegans Wake</i> ALP, Laing’s <i>Knots</i>).
            </p>
          </div>

          {/* 3) Settings */}
          <div className="space-y-4">
            <h2 className="text-xl font-semibold">3) Settings</h2>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <label className="text-sm">
                Window
                <InfoTip title="Window">
                  <p>
                    <b>Window</b> is how many samples are analyzed at once to decide structure.
                    Larger windows capture slower rhythms; smaller windows react faster.
                  </p>
                </InfoTip>
                <input
                  type="number"
                  min={8}
                  max={512}
                  value={windowSize}
                  onChange={(e) => setWindowSize(Number(e.target.value))}
                  className="mt-1 w-full border border-hair rounded-md p-2"
                />
              </label>
              <label className="text-sm">
                Step
                <InfoTip title="Step">
                  <p>
                    <b>Step</b> is how far the window advances each turn. Set equal to Window for
                    disjoint chunks; smaller steps overlap for smoother evolution.
                  </p>
                </InfoTip>
                <input
                  type="number"
                  min={1}
                  max={512}
                  value={step}
                  onChange={(e) => setStep(Number(e.target.value))}
                  className="mt-1 w-full border border-hair rounded-md p-2"
                />
              </label>
              <label className="text-sm">
                Seed
                <InfoTip title="Seed">
                  <p>
                    <b>Seed</b> sets the starting point for controlled randomness. Same data + same
                    seed = identical output; change the seed for a different take.
                  </p>
                </InfoTip>
                <input
                  type="number"
                  value={seed}
                  onChange={(e) => setSeed(Number(e.target.value))}
                  className="mt-1 w-full border border-hair rounded-md p-2"
                />
              </label>
            </div>

            <label className="text-sm block">
              Words per sentence
              <input
                type="number"
                min={6}
                max={40}
                value={wordsPerSentence}
                onChange={(e) => setWordsPerSentence(Number(e.target.value))}
                className="mt-1 w-full sm:w-40 border border-hair rounded-md p-2"
              />
            </label>

            <div className="flex items-center gap-3 pt-2">
              <button
                onClick={handleGenerate}
                disabled={metaSignal.length < windowSize}
                title={
                  metaSignal.length < windowSize
                    ? `Need at least ${windowSize} samples (you have ${metaSignal.length})`
                    : "Generate output"
                }
                className={`px-4 py-2 rounded-full text-white ${
                  metaSignal.length < windowSize
                    ? "bg-neutral-400 cursor-not-allowed"
                    : "bg-ink hover:opacity-90"
                }`}
              >
                Generate
              </button>
              <div className="text-xs text-neutral-500">
                Total samples: <b>{metaSignal.length}</b> • Window: <b>{windowSize}</b> • Step: <b>{step}</b>
              </div>
            </div>
            <div className="text-xs text-neutral-700">{status}</div>
          </div>
        </div>

        {/* Cage card */}
        <aside className="lg:col-span-1 space-y-3">
          <div className="rounded-2xl border border-hair overflow-hidden">
            <img
              src="https://preview.redd.it/0ognknnu89h91.jpg?width=640&crop=smart&auto=webp&s=595b290b9a6fd4a1c89fd8e2da66d653c0ad4d75"
              alt="John Cage graphic score vibe"
              className="w-full h-40 object-cover"
            />
            <div className="p-4 space-y-2">
              <h3 className="font-semibold">
                Cage & <i>Finnegans Wake</i>
              </h3>
              <p className="text-sm text-neutral-700">
                John Cage’s “writing through” used chance operations (often the <i>I Ching</i>) to
                extract and reorder words from texts like Joyce’s <i>Finnegans Wake</i>, letting new
                structures emerge.
              </p>
              <p className="text-sm text-neutral-700">
                Here, your data acts as the chance engine; a bounded lexicon provides the grain;
                structure becomes the voice.
              </p>
            </div>
          </div>
        </aside>
      </section>

      {/* Outputs */}
      <section className="space-y-4">
        <h2 className="text-xl font-semibold">4) Output</h2>

        {metaSignal.length < windowSize && outputs.length === 0 ? (
          <div className="rounded-xl border border-hair p-4 bg-white text-sm">
            You have <b>{metaSignal.length}</b> samples but need at least <b>{windowSize}</b> to
            generate. Paste more numbers or reduce the window size.
          </div>
        ) : outputs.length === 0 ? (
          <div className="rounded-xl border border-hair p-4 bg-white text-sm">
            Ready. Click <b>Generate</b> to compose.
          </div>
        ) : (
          <>
            {/* Peek cards */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {featuresOut.slice(0, 9).map((f, i) => {
                const idx = indicesOut[i];
                return (
                  <div key={i} className="rounded-2xl border border-hair p-3">
                    <div className="text-xs uppercase tracking-wide text-neutral-500">Window {i + 1}</div>
                    <div className="text-sm">Regularity: {f.reg.toFixed(2)}</div>
                    <div className="text-sm">Burstiness: {f.bursts.toFixed(2)}</div>
                    <div className="text-sm">Plateaus: {f.plats.toFixed(2)}</div>
                    <div className="mt-2 text-xs text-neutral-600">
                      Structure: <b>{idx?.structure}</b>; Recurrence: <b>{idx?.recurrence}</b>; Disruption:{" "}
                      <b>{idx?.disruption.toFixed(2)}</b>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Prose */}
            <div className="space-y-3 leading-relaxed text-lg">
              {outputs.map((o, i) => (
                <p key={i}>{o}</p>
              ))}
            </div>
          </>
        )}
      </section>

      <footer className="pt-8 text-xs text-neutral-500 border-t border-hair">
        Universal lens → features (regularity, burstiness, plateaus) → indices (structure, recurrence, disruption) → bounded lexicon composer. Deterministic by seed.
      </footer>
    </div>
  );
}
