import type { MetricName } from './metrics/node-metrics';

export interface LinkStyle {
  isVisible: boolean;
  color: string;
}

export interface VisualConfig {
  mesh: {
    isVisible: boolean;
    scaling: number;
    size: string | null;
    color: string | null;
  };
  text: {
    isVisible: boolean;
    scaling: number;
    showModule: boolean;
    showClass: boolean;
    padding: number;
    fontSize: number;
    fontFamily: string;
    textColor: string;
    textOffsetY: number;
  };
  links: {
    opacity: number;
    metrics: MetricName;
    particles: number;
    particleWidthMultiplier: number;
    width: number;
    colorLow: string;
    colorHigh: string;
    relation: LinkStyle;
    hierarchy: LinkStyle;
  };
}

export const DEFAULT_VISUAL_CONFIG: VisualConfig = {
  mesh: { isVisible: true, scaling: 0.5, size: null, color: 'group' },
  text: {
    isVisible: true,
    scaling: 0.5,
    showModule: true,
    showClass: true,
    padding: 2,
    fontSize: 64,
    fontFamily: 'Arial',
    textColor: 'white',
    textOffsetY: 20,
  },
  links: {
    opacity: 0.35,
    metrics: 'centrality',
    particles: 0,
    particleWidthMultiplier: 2,
    width: 2,
    colorLow: '#00ff00',
    colorHigh: '#ff0000',
    relation: { isVisible: true, color: '#ff0000' },
    hierarchy: { isVisible: true, color: '#ffffff' },
  },
};

export interface PhysicsConfig {
  isActive: boolean;
  friction: number;
  constraints: {
    planar: boolean;
    spherical: boolean;
    sphericalDepth: number;
  };
  repulsionFactor: number;
  attractionFactor: number;
  link: {
    relationStrengthFactor: number;
  };
}

export const DEFAULT_PHYSICS_CONFIG: PhysicsConfig = {
  isActive: true,
  friction: 0.25,
  constraints: { planar: false, spherical: false, sphericalDepth: 1 },
  repulsionFactor: 0.5,
  attractionFactor: 0.5,
  link: { relationStrengthFactor: 0.1 },
};
