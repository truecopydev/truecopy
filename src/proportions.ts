/*
 * Which percentages a column of amounts holds.
 *
 * A fund inventory prints, beside the value of each holding, its share of the
 * net assets. The net assets are one number for the whole page, so every row
 * says where they are: an amount of 1,234,567 printed as 2.47 % puts them
 * between 1,234,567 / 2.475 % and 1,234,567 / 2.465 %. When the rows of a page
 * agree on one place, a percentage that agrees with them was read right:
 * change one of its digits and its row points somewhere else.
 *
 * It is the proof `sums` cannot give. The subtotal of a column of percentages
 * does not add up, each row being rounded on its own, and it is the amount,
 * already held, that vouches for the percentage here.
 *
 * What a proportion cannot see is kept out of what it proves:
 *
 * - it says nothing of the amount, whose last digits weigh less than the
 *   rounding of the percentage: the amount has to be held by something else
 *   first, and only the percentage is proven;
 * - a page of fewer than five rows that agree agrees by chance too often, and
 *   a page where one row in five and more disagrees is not that kind of page;
 * - a percentage printed with one decimal leaves ten times the room, and an
 *   amount under three digits leaves room for almost any percentage.
 */

import { amountOf } from './sums.js';

/** One column of percentages that a column of amounts holds, and where. */
export interface Proportion {
	/** Index into `pages`. */
	page: number;
	/** The column of the percentages. */
	column: number;
	/** The column of the amounts they are a share of. */
	of: number;
	/** The rows whose percentage is proven. */
	rows: number[];
	/** The whole every one of those rows agrees on, between its two bounds. */
	whole: [number, number];
	/** `'nearest'`: the percentages are rounded. `'down'`: they are cut after the second decimal. */
	rounding: 'nearest' | 'down';
}

/** A row that sets a percentage against an amount: where it puts the whole. */
interface Witness {
	row: number;
	low: number;
	high: number;
}

/** Under this many rows that agree, a page proves nothing. */
const FEWEST_ROWS = 5;
/** The share of the rows setting a percentage against an amount that must agree. */
const SHARE_AGREEING = 0.8;
/** An amount under three digits is the share of almost any whole. */
const SMALLEST_AMOUNT = 100;
/** The decimals a percentage is printed with, where this was measured. */
const DECIMALS = 2;
/** How many of the smallest unit a percentage prints make one percent. */
const UNITS = 10 ** DECIMALS;
/**
 * How far the exact share may be from the hundredths printed, in hundredths:
 * half one either side when rounded, up to one above when cut.
 */
const ROOM = { nearest: [-0.5, 0.5], down: [0, 1] } as const;

type Rounding = keyof typeof ROOM;

/** The hundredths a cell prints as a percentage under one hundred, or null. */
function hundredthsOf(cell: string): number | null {
	const amount = amountOf(cell);
	if (!amount || amount.decimals !== DECIMALS) return null;
	const hundredths = Math.round(amount.value * UNITS);
	return hundredths >= 1 && hundredths < 100 * UNITS ? hundredths : null;
}

/** Where each row of a pair of columns puts the whole, under one way of rounding. */
function witnesses(
	rows: string[][],
	held: boolean[][],
	column: number,
	of: number,
	rounding: Rounding
): Witness[] {
	const [below, above] = ROOM[rounding];
	return rows.flatMap((row, r) => {
		const hundredths = hundredthsOf(row[column] ?? '');
		const amount = held[r][of] ? amountOf(row[of]) : null;
		if (hundredths === null || !amount || amount.value < SMALLEST_AMOUNT) return [];
		const scaled = amount.value * 100 * UNITS;
		return [{ row: r, low: scaled / (hundredths + above), high: scaled / (hundredths + below) }];
	});
}

/** The place the most rows agree on, and those rows. There is at least one row. */
function agreement(all: Witness[]): { whole: [number, number]; rows: number[] } {
	const edges = all
		.flatMap(({ low, high }) => [
			{ at: low, opens: true },
			{ at: high, opens: false }
		])
		// A bound closes before another opens at the same place: two rows meeting only
		// on a rounding edge share no whole, since no one rounding prints both.
		.sort((a, b) => a.at - b.at || Number(a.opens) - Number(b.opens));
	let depth = 0;
	let deepest = 0;
	let at = 0;
	edges.forEach((edge, i) => {
		depth += edge.opens ? 1 : -1;
		if (edge.opens && depth > deepest) {
			deepest = depth;
			at = i;
		}
	});
	// The deepest place opens on a low bound and closes on the next bound, which is a high one.
	const [low, high] = [edges[at].at, edges[at + 1].at];
	const rows = all.filter((w) => w.low <= low && w.high >= high).map((w) => w.row);
	return { whole: [low, high], rows };
}

/** What a column of amounts holds of a column of percentages, or null when it holds too little. */
function proportionOf(
	rows: string[][],
	held: boolean[][],
	column: number,
	of: number
): Omit<Proportion, 'page'> | null {
	let best: Omit<Proportion, 'page'> | null = null;
	for (const rounding of ['nearest', 'down'] as const) {
		const all = witnesses(rows, held, column, of, rounding);
		if (all.length < FEWEST_ROWS) continue;
		const agreed = agreement(all);
		if (agreed.rows.length < FEWEST_ROWS) continue;
		if (agreed.rows.length < SHARE_AGREEING * all.length) continue;
		if (!best || agreed.rows.length > best.rows.length) {
			best = { column, of, rows: agreed.rows, whole: agreed.whole, rounding };
		}
	}
	return best;
}

/**
 * Every column of percentages that a column of held amounts proves:
 * `pages[i][j][k]` is the text of a cell, as `readTable` gives it, and
 * `held[i][j][k]` says whether something already vouches for it. A column of
 * percentages is proven by one column of amounts, the one most of its rows
 * agree with.
 */
export function provenProportions(pages: string[][][], held: boolean[][][]): Proportion[] {
	return pages.flatMap((rows, page) => {
		const width = Math.max(0, ...rows.map((row) => row.length));
		const found: Proportion[] = [];
		for (let column = 0; column < width; column++) {
			let best: Omit<Proportion, 'page'> | null = null;
			for (let of = 0; of < width; of++) {
				if (of === column) continue;
				const proportion = proportionOf(rows, held[page], column, of);
				if (proportion && (!best || proportion.rows.length > best.rows.length)) best = proportion;
			}
			if (best) found.push({ page, ...best });
		}
		return found;
	});
}

/** `held` with the percentages the proportions prove added, laid out the same. */
export function withProportions(held: boolean[][][], proportions: Proportion[]): boolean[][][] {
	const cells = held.map((rows) => rows.map((row) => [...row]));
	for (const { page, column, rows } of proportions) {
		for (const row of rows) cells[page][row][column] = true;
	}
	return cells;
}
