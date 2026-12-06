// The run module as the bots see it while the golden generator records their runs (see
// scripts/godot/record-hooks.mjs): everything from src/run, with createRun and applyAction passed
// through to the real ones and reported to `recorder.current`.
import * as real from '../../src/run';
import type { Content } from '../../src/sim';

export * from '../../src/run';

export interface RunRecorder {
  create(args: unknown[], state: real.RunState): void;
  apply(before: real.RunState, action: real.RunAction, after: real.RunState): void;
}

export const recorder: { current: RunRecorder | null } = { current: null };

export const createRun = ((...args: unknown[]): real.RunState => {
  const s = (real.createRun as (...a: unknown[]) => real.RunState)(...args);
  recorder.current?.create(args, s);
  return s;
}) as typeof real.createRun;

export const applyAction = ((state: real.RunState, action: real.RunAction, content?: Content): real.RunState => {
  const s = real.applyAction(state, action, content);
  recorder.current?.apply(state, action, s);
  return s;
}) as typeof real.applyAction;
