// The GDScript warnings the Godot project treats as errors (README, "GDScript warnings"): a script
// with one of these does not load, so godot:check, godot:test and godot:ui all fail on it.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const project = readFileSync(new URL('../../godot/project.godot', import.meta.url), 'utf8');
const level = (name: string): string | undefined => new RegExp(`^gdscript/warnings/${name}=(\\d)$`, 'm').exec(project)?.[1];

describe('the Godot project warnings', () => {
  it('makes the warnings that catch rules mistakes errors', () => {
    for (const w of ['integer_division', 'narrowing_conversion', 'unused_variable', 'unused_local_constant', 'unused_parameter', 'unreachable_code', 'shadowed_variable', 'static_called_on_instance']) {
      expect(level(w), w).toBe('2');
    }
  });

  it('turns off only the warnings the README explains', () => {
    const off = [...project.matchAll(/^gdscript\/warnings\/(\w+)=0$/gm)].map((m) => m[1]).sort();
    expect(off).toEqual(['confusable_local_declaration', 'inference_on_variant', 'shadowed_global_identifier', 'shadowed_variable_base_class', 'unsafe_call_argument', 'unsafe_cast', 'unsafe_method_access', 'unsafe_property_access', 'untyped_declaration']);
  });
});
