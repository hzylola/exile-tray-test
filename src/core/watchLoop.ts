import { FrameSignature, signatureDistance, signaturesClose } from "./frameSignature.js";

export interface WatchLoopState {
  samples: FrameSignature | null;
  kind: string;
  showing: boolean;
  draws: number;
  scans: number;
}

export interface WatchFrame {
  kind: string;
  samples: FrameSignature;
  matches: boolean;
  found: boolean;
  overlayVisible: boolean;
}

export function emptyWatchLoop(): WatchLoopState {
  return { samples: null, kind: "none", showing: false, draws: 0, scans: 0 };
}

/**
 * One automatic check. A noisy repeat of the same window does not scan or draw again.
 * The final result is drawn once, and only when the overlay is not already showing it.
 */
export function stepWatchLoop(state: WatchLoopState, frame: WatchFrame): WatchLoopState {
  if (frame.kind === "none" || !frame.matches) {
    return { ...state, kind: "none", showing: false, samples: null };
  }
  const distance = signatureDistance(state.samples, frame.samples);
  const same = state.showing && state.kind === frame.kind && signaturesClose(state.samples, frame.samples) && frame.overlayVisible;
  if (same) return { ...state, samples: frame.samples };
  const scans = state.scans + 1;
  const draws = frame.found ? state.draws + 1 : state.draws;
  return {
    samples: frame.samples,
    kind: frame.kind,
    showing: frame.found,
    draws,
    scans,
  };
}

export function watchChangeDistance(state: WatchLoopState, samples: FrameSignature): number {
  return signatureDistance(state.samples, samples);
}
