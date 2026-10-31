import { type DeepPartial, deepMerge } from '../util/deep-merge';
import { diffFrom } from '../util/diff';
import { DEFAULT_VISUAL_CONFIG, type VisualConfig } from '../visual-config';

/**
 * A look of the graph, as stored in a yaml file by the server: the visual settings (colours, shapes,
 * sizes, labels, links) that differ from the defaults. Whatever it leaves out is reset to the default.
 */
export interface DisplayProfile {
  name: string;
  description?: string;
  visual: DeepPartial<VisualConfig>;
}

export const applyProfile = (profile: DisplayProfile): VisualConfig => deepMerge(DEFAULT_VISUAL_CONFIG, profile.visual);

export function captureProfile(name: string, description: string | undefined, visual: VisualConfig): DisplayProfile {
  return { name, ...(description ? { description } : {}), visual: diffFrom(visual, DEFAULT_VISUAL_CONFIG) ?? {} };
}
