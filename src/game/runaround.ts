import * as B from './balance';

/**
 * An engine running round its train at the end of the line. Distances are along the track the
 * train arrived on, measured from the station point (positive = on past it, toward the turntable).
 *
 * The train has pulled up `pull` past the station point. Its engine uncouples, runs on to the
 * turntable, turns, comes back along another platform track (B) until it is clear of the
 * crossovers, then backs down the train's own track (A) onto the last car, ready to leave with
 * its front at -dDep.
 */
export interface RunAround { pull: number; group: number; platform: number; dDep: number }

export type RunPose =
  | { kind: 'line'; front: number; facing: 1 | -1; track: 'A' | 'B' }
  | { kind: 'table'; angle: number }; // engine centred on the table, turned this far from facing on

export const tableCentre = () => B.STUB_STRAIGHT + B.STUB_CONVERGE + B.TURNTABLE_R;

function segments(p: RunAround) {
  const sc = tableCentre();
  const sTurn = -(p.platform + B.XO_END) - p.group - 0.25; // whole engine clear of where the tracks join
  const V = B.RUNAROUND_SPEED;
  const line = (from: number, to: number, facing: 1 | -1, track: 'A' | 'B') => ({ kind: 'line' as const, from, to, facing, track, dur: Math.abs(to - from) / V + 0.15 });
  const hold = (front: number, facing: 1 | -1, track: 'A' | 'B', dur: number) => ({ kind: 'line' as const, from: front, to: front, facing, track, dur });
  return [
    hold(p.pull, 1, 'A', 0.3), // uncoupling
    line(p.pull, sc + p.group / 2, 1, 'A'),
    { kind: 'table' as const, dur: B.TURN_DAYS },
    line(sc - p.group / 2, sTurn, -1, 'B'),
    hold(sTurn, -1, 'B', 0.15), // points set
    line(sTurn, -p.dDep, -1, 'A'), // backs down onto the train
    hold(-p.dDep, -1, 'A', 0.2), // coupling up
  ];
}

/** Days into the run-round when the engine, turned, sets off back past the train onto the line. */
export function runAroundGate(p: RunAround): number {
  return segments(p).slice(0, 3).reduce((a, s) => a + s.dur, 0);
}

/** Days the run-round takes. */
export function runAroundDays(p: RunAround): number {
  return segments(p).reduce((a, s) => a + s.dur, 0);
}

const ease = (x: number) => x * x * (3 - 2 * x);

/** Where the engine is `days` into its run-round. */
export function runAroundPose(p: RunAround, days: number): RunPose {
  let t = Math.max(0, days);
  const segs = segments(p);
  for (const s of segs) {
    if (t <= s.dur || s === segs[segs.length - 1]) {
      const f = ease(Math.min(1, t / s.dur));
      if (s.kind === 'table') return { kind: 'table', angle: Math.PI * f };
      return { kind: 'line', front: s.from + (s.to - s.from) * f, facing: s.facing, track: s.track };
    }
    t -= s.dur;
  }
  return { kind: 'line', front: -p.dDep, facing: -1, track: 'A' };
}

/** Turntable angle while an engine is on it (0 before, pi after). */
export function tableAngle(p: RunAround, days: number): number {
  const pose = runAroundPose(p, days);
  if (pose.kind === 'table') return pose.angle;
  return pose.facing === 1 ? 0 : Math.PI;
}

/**
 * No free track to run round on: the engine fades out at the buffer end and back in at the
 * other end of the train. Opacity at each end, `days` into the stop.
 */
export function swapFade(days: number): { start: number; end: number } {
  const s = 1 - Math.min(1, Math.max(0, (days - 0.2) / 0.5));
  const e = Math.min(1, Math.max(0, (days - 0.9) / 0.5));
  return { start: s, end: e };
}

/** The run-round plan for a train standing at the end of the line. */
export function planOf(t: { pull?: number; engine: string; cars: number; xoEnd?: number; turn?: { dDep: number } | null }): RunAround {
  return {
    pull: t.pull ?? 0,
    group: B.engineGroupLen(t.engine),
    platform: t.xoEnd ?? Math.max(B.trainLength(t.cars, t.engine), B.PLATFORM_MIN),
    dDep: t.turn?.dDep ?? 0,
  };
}
