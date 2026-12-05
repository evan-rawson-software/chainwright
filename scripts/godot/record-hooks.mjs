// Node module hook for the golden generator's run recorder (scripts/godot/record-runs.ts): the
// bots' import of the run module (scripts/lib/bots.ts: '../../src/run') resolves to
// scripts/godot/recording-run.ts, which passes every call through and records createRun and
// applyAction. Nothing else is redirected, and the bots are not changed.
export async function resolve(specifier, context, next) {
  if (specifier === '../../src/run' && context.parentURL && context.parentURL.endsWith('/scripts/lib/bots.ts')) {
    return { url: new URL('./recording-run.ts', import.meta.url).href, shortCircuit: true };
  }
  return next(specifier, context);
}
