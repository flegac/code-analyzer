import { withoutFilterSettings } from '../filters/filter-document';
import { type DeepPartial, deepMerge } from '../../shared/util/deep-merge';
import { diffFrom } from '../../shared/util/diff';
import { DEFAULT_VISUAL_CONFIG, type VisualConfig } from '../visual-config';

/**
 * A look of the graph, as stored in a yaml file by the server: the visual settings (colours, shapes,
 * sizes, labels, links) that differ from the defaults. Whatever it leaves out is reset to the default, except
 * what the filter decides: whether the labels and the links of the hierarchy are shown.
 */
export interface StyleProfile {
  name: string;
  description?: string;
  visual: DeepPartial<VisualConfig>;
}

export function applyProfile(profile: StyleProfile, current: VisualConfig = DEFAULT_VISUAL_CONFIG): VisualConfig {
  const look = deepMerge(DEFAULT_VISUAL_CONFIG, profile.visual);
  return {
    ...look,
    text: { ...look.text, isVisible: current.text.isVisible },
    links: { ...look.links, hierarchy: { ...look.links.hierarchy, isVisible: current.links.hierarchy.isVisible } },
  };
}

export function captureProfile(name: string, description: string | undefined, visual: VisualConfig): StyleProfile {
  return { name, ...(description ? { description } : {}), visual: diffFrom(withoutFilterSettings(visual), DEFAULT_VISUAL_CONFIG) ?? {} };
}
