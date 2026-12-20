/*
 * A page that prints two tables side by side, unfolded into one.
 *
 * A fund report saves paper by running its inventory down the left half of the
 * page and carrying on down the right half, under the same header printed a
 * second time. Rows are read across the whole page, so each one welds a line
 * of the left table to whatever line of the right table shares its baseline:
 * every figure is read right and lands on the wrong holding.
 *
 * The page says so itself, in the one row where the header comes back: the
 * same labels, in the same order, twice. That row gives the gutter and how far
 * apart the two tables are printed. The right table is then moved under the
 * left one, column over column, and the page is cut as the single table it is.
 *
 * Geometry and the text of the header, nothing else: no engine, no bytes.
 */

import type { PositionedItem, Row, TextPage } from './document.js';
import { columnAt, columnBoundaries, gapFor } from './layout.js';

/** How a page was unfolded: where it was parted, and how far the right table moved. */
export interface Unfolding {
	/** The x of the gutter, in the page's unit: items starting at or past it moved. */
	split: number;
	/** What was subtracted from the x and the y of every moved item. */
	shift: { x: number; y: number };
}

const WORD = /\p{L}{3,}/u;
/** Two readings of one geometry agree within this many units. */
const SAME_PLACE = 2;
/**
 * How far left of the right table's opening the gutter is set. A spreadsheet
 * counts in columns, so two units there are two whole cells: half of one parts
 * the row between two cells and takes none of the left table across.
 */
const HALF_A_CELL = 0.5;
const slackOf = (unit: TextPage['unit']): number => (unit === 'index' ? HALF_A_CELL : SAME_PLACE);
/** The right table opens no further past its header than this share of the distance between the two. */
const NEAR = 0.1;
/** A header holds at least this many labels before its coming back says two tables. */
const LABELS = 3;
/** How far under the last row of the page the moved table starts: more than two rows are ever apart. */
const BELOW = 10;
/** The right half holds at least this many rows, or there is no second table to move. */
const ROWS_EACH = 3;

interface Twin {
	left: PositionedItem[];
	right: PositionedItem[];
}

const endOf = (item: PositionedItem): number => item.x + item.width;

/** The row as a header printed twice, or null: the same labels in the same order. */
function twinOf(row: Row): Twin | null {
	const items = row.items;
	if (items.length < 2 || items.length % 2 !== 0) return null;
	const half = items.length / 2;
	const left = items.slice(0, half);
	const right = items.slice(half);
	const same = left.every((item, at) => item.text.trim() === right[at].text.trim());
	if (!same || !left.some((item) => WORD.test(item.text))) return null;
	return { left, right };
}

/** How far right of its twin each label of the right half is printed, when they all agree. */
function offsetOf(twin: Twin): number | null {
	const offsets = twin.right.map((item, at) => item.x - twin.left[at].x);
	const agreed = offsets.every((offset) => Math.abs(offset - offsets[0]) <= SAME_PLACE);
	return agreed ? offsets[0] : null;
}

/**
 * Whether the repeated labels are a table's own header: three of them or more,
 * not one word said again. A balance sheet prints "Note" over its assets and
 * over its liabilities, and those are two different tables.
 */
const namesATable = (twin: Twin): boolean =>
	twin.left.length >= LABELS && new Set(twin.left.map((item) => item.text.trim())).size > 1;

/** The header rows printed twice on the page, each with how far apart its two prints are. */
function twinsOf(rows: readonly Row[]): { twin: Twin; offset: number; y: number }[] {
	return rows.flatMap((row) => {
		const twin = twinOf(row);
		const offset = twin && offsetOf(twin);
		// An offset of zero is one label set twice on the same spot, not a second table.
		return twin && offset ? [{ twin, offset, y: row.y }] : [];
	});
}

/**
 * Where the right table really opens: at `reach`, or further left when one of its
 * items starts there. A quantity is set flush right, so one wider than any the
 * left table holds starts before the place the left margin gives; so does a
 * summary printed under the right table, a little left of it. An item that
 * starts past the left header and runs across `reach` cannot be the left
 * table's, and parting it there would leave it on the wrong side.
 */
function openingOf(rows: readonly Row[], from: number, reach: number): number {
	const across = rows
		.flatMap((row) => row.items)
		.filter((item) => item.x >= from - SAME_PLACE && item.x < reach && endOf(item) > reach);
	return Math.min(reach, ...across.map((item) => item.x));
}

/**
 * Where a page parts into two tables, or null when it prints one.
 *
 * The right table is the left one printed again `offset` further right, so it
 * opens where the left margin lands once moved by that much. That place has to
 * fall between the two prints of the header: under "Gross Net | Gross Net" with
 * a single label column, it falls inside the first group, and the page is one
 * table. A holding starts left of its header (a quantity is set flush right),
 * which is why the margin is read off the rows rather than off the header.
 */
export function unfoldingOf(page: TextPage): Unfolding | null {
	const twins = twinsOf(page.rows);
	const header = twins.find(({ twin }) => namesATable(twin));
	if (!header) return null;
	const offset = header.offset;
	const agreeing = twins.filter((other) => Math.abs(other.offset - offset) <= SAME_PLACE);
	const from = Math.max(...agreeing.map(({ twin }) => endOf(twin.left[twin.left.length - 1])));
	const to = Math.min(...agreeing.map(({ twin }) => twin.right[0].x));
	// `y` is a baseline, higher further up the page: the table is what sits under its header.
	const headerFoot = Math.min(...agreeing.map((other) => other.y));
	// A row of separators alone holds no item, so it has no margin to give.
	const under = page.rows.filter((row) => row.y < headerFoot && row.items.length > 0);
	if (under.length === 0) return null;
	const margin = Math.min(...under.map((row) => row.items[0].x));
	const opens = margin + offset;
	if (opens < from - SAME_PLACE || opens > to + NEAR * offset) return null;
	const split = openingOf(under, from, Math.min(opens, to)) - slackOf(page.unit);
	const moved = under.filter((row) => row.items.some((item) => item.x >= split));
	if (moved.length < ROWS_EACH) return null;
	const ys = page.rows.flatMap((row) => row.items.map((item) => item.y));
	const drop = Math.max(...ys) - Math.min(...ys) + BELOW;
	return { split, shift: { x: offset, y: drop } };
}

/** The items of a row joined as `Row.text` is: one tab between columns, nothing inside one. */
const textOf = (items: readonly PositionedItem[], boundaries: number[]): string =>
	items
		.map((item, at) => {
			const first =
				at === 0 || columnAt(items[at - 1].x, boundaries) === columnAt(item.x, boundaries);
			return (first ? '' : '\t') + item.text;
		})
		.join('')
		.trim();

/**
 * The page with its right table moved under its left one, and how it was done.
 *
 * The rows are the page's own, each parted at the gutter: a row is not read
 * again off the baselines, which a paste counts in lines and a PDF in points.
 */
export function unfolded(page: TextPage): { page: TextPage; unfolding: Unfolding | null } {
	const unfolding = unfoldingOf(page);
	if (!unfolding) return { page, unfolding };
	const { split, shift } = unfolding;
	const left = page.rows.map((row) => ({
		y: row.y,
		items: row.items.filter((item) => item.x < split)
	}));
	const right = page.rows.map((row) => ({
		y: row.y - shift.y,
		items: row.items
			.filter((item) => item.x >= split)
			.map((item) => ({ ...item, x: item.x - shift.x, y: item.y - shift.y }))
	}));
	const parted = [...left, ...right].filter((row) => row.items.length > 0);
	const items = parted.flatMap((row) => row.items);
	const boundaries = columnBoundaries(items, gapFor(page.unit));
	const rows = parted.map((row) => ({ ...row, text: textOf(row.items, boundaries) }));
	return { page: { ...page, items, rows, columnBoundaries: boundaries }, unfolding };
}
