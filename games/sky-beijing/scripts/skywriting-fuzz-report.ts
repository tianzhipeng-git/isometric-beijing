/**
 * Diagnostic CLI runner for large-scale Skywriting Fuzzing.
 * Usage (from games/sky-beijing):
 *   FUZZ_CASES=100 node --input-type=module -e "import { createServer } from 'vite'; const s = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' }); try { await s.ssrLoadModule('/scripts/skywriting-fuzz-report.ts'); } finally { await s.close(); }"
 */

import { ALL_AIRCRAFT_IDS } from '../src/data/aircraft';
import { MAP_CONSTANTS } from '../src/types';
import {
  ADVERSARIAL_SVG_CORPUS,
  ADVERSARIAL_TEXT_CORPUS,
  generateRandomFuzzScenario,
  runSkywritingFuzzCase,
  type SkywritingFuzzResult,
} from '../src/game/skywritingFuzzHarness';

const randomCount = Math.max(10, Number(process.env.FUZZ_CASES) || 60);
const t0 = performance.now();

const results: SkywritingFuzzResult[] = [];

// 1. Targeted adversarial texts (closed loops, sharp corners, tiny strokes, CJK)
for (let i = 0; i < ADVERSARIAL_TEXT_CORPUS.length; i++) {
  const c = ADVERSARIAL_TEXT_CORPUS[i];
  results.push(
    runSkywritingFuzzCase({
      id: `adv-text-${i + 1}`,
      seed: 1000 + i,
      sourceKind: 'text',
      label: c.label,
      text: c.text,
      aircraftId: ALL_AIRCRAFT_IDS[i % ALL_AIRCRAFT_IDS.length],
      altitude: i % 3 === 0 ? 'mid' : i % 3 === 1 ? 'high' : 'stratosphere',
      weather: i % 2 === 0 ? 'dawn' : 'storm',
      spanKm: c.spanKm ?? 9,
      centerCoord: MAP_CONSTANTS.START_COORD,
      colorMode: 'per_stroke',
      speedMultiplier: 4,
      fastPenUp: true,
    })
  );
}

// 2. Targeted SVGs
for (let i = 0; i < ADVERSARIAL_SVG_CORPUS.length; i++) {
  const s = ADVERSARIAL_SVG_CORPUS[i];
  results.push(
    runSkywritingFuzzCase({
      id: `adv-svg-${i + 1}`,
      seed: 2000 + i,
      sourceKind: 'svg',
      label: s.label,
      svg: s.svg,
      aircraftId: 'swallow-kite',
      altitude: 'stratosphere',
      weather: 'night',
      spanKm: 9,
      centerCoord: MAP_CONSTANTS.START_COORD,
      colorMode: 'source_colors',
      speedMultiplier: 4,
      fastPenUp: true,
    })
  );
}

// 3. Seeded randomized matrix
for (let seed = 1; seed <= randomCount; seed++) {
  results.push(runSkywritingFuzzCase(generateRandomFuzzScenario(seed)));
}

const elapsedMs = Math.round(performance.now() - t0);
const passed = results.filter((r) => r.allFailures.length === 0).length;
const failed = results.length - passed;

const categoryCounts = new Map<string, number>();
const aircraftFailures = new Map<string, { pass: number; fail: number }>();

for (const r of results) {
  const ac = r.scenario.aircraftId;
  const entry = aircraftFailures.get(ac) ?? { pass: 0, fail: 0 };
  if (r.allFailures.length === 0) entry.pass++;
  else entry.fail++;
  aircraftFailures.set(ac, entry);

  const uniqueCats = new Set(r.allFailures.map((f) => f.category));
  for (const cat of uniqueCats) {
    categoryCounts.set(cat, (categoryCounts.get(cat) ?? 0) + 1);
  }
}

console.log(`\n=== SKYWRITING FUZZ DIAGNOSTIC REPORT (${results.length} cases in ${elapsedMs}ms) ===`);
console.log(`Pass: ${passed}/${results.length} (${((passed / results.length) * 100).toFixed(1)}%) | Fail: ${failed}/${results.length}`);

console.log('\nFailure Categories (number of failing cases hitting each category):');
for (const [cat, cnt] of Array.from(categoryCounts.entries()).sort((a, b) => b[1] - a[1])) {
  console.log(`  - ${cat}: ${cnt} (${((cnt / results.length) * 100).toFixed(1)}%)`);
}

console.log('\nBy Aircraft:');
for (const ac of ALL_AIRCRAFT_IDS) {
  const st = aircraftFailures.get(ac) ?? { pass: 0, fail: 0 };
  console.log(`  - ${ac}: ${st.pass} pass / ${st.fail} fail`);
}

const worstByChamfer = results
  .filter((r) => r.allFailures.length > 0)
  .sort((a, b) => {
    const ca = Number.isFinite(a.quality.bidirectionalChamfer) ? a.quality.bidirectionalChamfer : 1e9;
    const cb = Number.isFinite(b.quality.bidirectionalChamfer) ? b.quality.bidirectionalChamfer : 1e9;
    return cb - ca;
  })
  .slice(0, 12);

console.log('\nTop Failing Reproducer Seeds:');
for (const r of worstByChamfer) {
  const s = r.scenario;
  const q = r.quality;
  const cats = Array.from(new Set(r.allFailures.map((f) => f.category))).join('+');
  console.log(
    `  [${s.id} seed=${s.seed}] ${s.label} (${s.aircraftId}/${s.altitude}/${s.weather}/span=${s.spanKm}km)`
  );
  console.log(
    `     cats=${cats} | completed=${r.telemetry.completed} | strokes=${q.paintedStrokeCount}/${q.plannedStrokeCount} | lenRatio=${q.totalLengthRatio.toFixed(2)} (min=${q.minPerStrokeLengthRatio.toFixed(2)},max=${q.maxPerStrokeLengthRatio.toFixed(2)}) | chamfer=${q.bidirectionalChamfer.toFixed(1)}px | p95=${Math.max(q.plannedToPaintedP95, q.paintedToPlannedP95).toFixed(1)}px | maxDev=${Math.max(q.plannedToPaintedMax, q.paintedToPlannedMax).toFixed(1)}px | entry=${q.maxEntryErrorPx.toFixed(1)}px/${q.maxEntryHeadingErrDeg.toFixed(0)}deg exit=${q.maxExitErrorPx.toFixed(1)}px`
  );
}
