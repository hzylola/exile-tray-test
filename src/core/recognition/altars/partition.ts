export interface RegionCandidate {
  x: number;
  y: number;
  width: number;
  height: number;
  score: number;
  index: number;
}

/**
 * Choose a non-overlapping set of item rectangles.
 * Adapted from the MIT RegionPartitioner in Dev-Jahn/poe2-ritual-checker
 * and saxe78/poe2pricer: a strong one-cell match must not split a better
 * multi-cell item. The beam keeps the search bounded.
 */
export function selectRegions(candidates: RegionCandidate[], columns: number, rows: number): number[] {
  const groups = new Map<number, RegionCandidate[]>();
  for (const candidate of candidates) {
    const key = candidate.y * columns + candidate.x;
    const list = groups.get(key) ?? [];
    list.push(candidate);
    groups.set(key, list);
  }
  interface Trace {
    index: number;
    previous: Trace | null;
  }
  interface State {
    covered: bigint;
    score: number;
    trace: Trace | null;
  }
  let states: State[] = [{ covered: 0n, score: 0, trace: null }];
  const cells = columns * rows;
  for (let cell = 0; cell < cells; cell++) {
    const next = new Map<string, State>();
    const remember = (state: State) => {
      const key = state.covered.toString();
      const previous = next.get(key);
      if (!previous || state.score > previous.score) next.set(key, state);
    };
    for (const state of states) {
      const bit = 1n << BigInt(cell);
      const options = groups.get(cell);
      if ((state.covered & bit) !== 0n || !options) {
        remember(state);
        continue;
      }
      for (const option of options) {
        let mask = 0n;
        for (let y = option.y; y < option.y + option.height; y++) {
          for (let x = option.x; x < option.x + option.width; x++) {
            mask |= 1n << BigInt(y * columns + x);
          }
        }
        if ((mask & state.covered) !== 0n) continue;
        const evidence = Math.max(0.01, option.score);
        remember({
          covered: state.covered | mask,
          score: state.score + option.width * option.height * evidence * evidence,
          trace: { index: option.index, previous: state.trace },
        });
      }
    }
    const past = cell === 127 ? ~0n : (1n << BigInt(cell + 1)) - 1n;
    const frontier = new Map<string, State>();
    for (const state of next.values()) {
      const key = (state.covered & ~past).toString();
      const previous = frontier.get(key);
      if (!previous || state.score > previous.score) frontier.set(key, state);
    }
    states = [...frontier.values()].sort((a, b) => b.score - a.score).slice(0, 96);
  }
  const chosen = states.reduce((best, state) => (state.score > best.score ? state : best), states[0]);
  const indexes: number[] = [];
  for (let trace = chosen?.trace ?? null; trace; trace = trace.previous) indexes.push(trace.index);
  return indexes.reverse();
}
