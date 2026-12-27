import chroma from 'chroma-js';

/** Correct to problem: green, yellow, orange, red, blended in a perceptually even space so the steps read evenly. */
const STOPS = ['#2fbf71', '#f4d03f', '#f39c12', '#e63946'] as const;
const scale = chroma.scale([...STOPS]).domain([0, 1 / 3, 2 / 3, 1]).mode('oklab');

/** The colour of a weight, 0.0 (correct) to 1.0 (a problem). */
export const problemColor = (weight: number): string => scale(Math.min(1, Math.max(0, Number.isFinite(weight) ? weight : 0))).hex();

/** The colour of what has no finding at all: as correct as it gets. */
export const CORRECT_COLOR = STOPS[0];

export const PROBLEM_GRADIENT = { from: STOPS[0], through: STOPS[2], to: STOPS[3] } as const;
