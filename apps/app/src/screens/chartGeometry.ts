/** Measures the SVG charts of the statistics share. */

/** Half the width of a year in its font, measured on a capture, and the space a year keeps before the next year written beside it. */
export const YEAR_HALF = 12;
export const YEAR_SPACE = 5;

/** Width of a card on a phone of 390 px, until the card is measured. */
export const FALLBACK_WIDTH = 334;

/** A coordinate to the tenth of a pixel, which keeps the paths short. */
export const round = (value: number): number => Math.round(value * 10) / 10;
