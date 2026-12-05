/*
 * How a page becomes rows and columns.
 *
 * Pure geometry over plain data: no engine, no bytes, no clock. Every function
 * here takes what it is given and returns something new, which is why the whole
 * reading can be exercised without a PDF, without a browser, and without the
 * file the person actually dropped. A caller who wants cells never loads a PDF
 * engine to get them.
 */

import type { CoordinateUnit, Document, Place, PositionedItem, Row, TextPage } from './document.js';
import { isOnlyNumber } from './notation.js';

/** Vertical distance under which two items are on the same row. */
const SAME_ROW_TOLERANCE = 3;
/** How tall a superscript is, at most, next to the line it belongs to. */
const SUPERSCRIPT_HEIGHT = 0.85;
/** How far it rises above that line's baseline, at most, in units of its height. */
const SUPERSCRIPT_RISE = 0.6;
/** Horizontal gap, in PDF units, past which two x open two columns. */
const COLUMN_GAP = 18;

/**
 * The same gap, once per ruler.
 *
 * `characters` is two and not one: a column of amounts is usually flush right,
 * so its values start one or two characters apart and are still one column.
 * Three would start swallowing a two-space separator.
 *
 * `index` is zero: x is the column's index there, so any two different indices
 * are two columns and nothing lies between them.
 */
const GAP: Record<CoordinateUnit, number> = { points: COLUMN_GAP, characters: 2, index: 0 };

/** The gap a page is cut by. A page carrying no unit came from a PDF, and a PDF
 *  is measured in points. */
export const gapFor = (unit: CoordinateUnit = 'points'): number => GAP[unit];

/**
 * Column boundaries, read off the spread of x over the whole page.
 *
 * Page-wide, never row-wide, and that is the whole point. Deciding "column or
 * not" on the gap between two neighbouring items glues a cell to the next one
 * as soon as they happen to touch on that row; the spread of x sees that every
 * year on the page shares one x and every quarter count another.
 */
export function columnBoundaries(items: PositionedItem[], gap = COLUMN_GAP): number[] {
	const xs = items
		.filter((item) => item.text.trim() !== '')
		.map((item) => item.x)
		.sort((a, b) => a - b);
	const boundaries: number[] = [];
	for (let i = 1; i < xs.length; i++) {
		if (xs[i] - xs[i - 1] > gap) boundaries.push((xs[i - 1] + xs[i]) / 2);
	}
	return boundaries;
}

/**
 * Column boundaries from anchors the caller already trusts - the x of a header
 * label, a rule drawn on the page, a cut a person confirmed.
 *
 * The two ways of finding columns are not rivals: the spread of x works on any
 * page and knows nothing, an anchor knows exactly where a column starts and
 * only exists when the page said so. Each boundary falls halfway between two
 * anchors, which is the shape `columnAt` and `rowToCells` already read, so a
 * reader swaps one for the other and changes nothing else.
 */
export function boundariesFromAnchors(anchors: number[]): number[] {
	const sorted = [...anchors].sort((a, b) => a - b);
	const boundaries: number[] = [];
	for (let i = 1; i < sorted.length; i++) boundaries.push((sorted[i - 1] + sorted[i]) / 2);
	return boundaries;
}

/**
 * Column boundaries from the edges that come back, row after row.
 *
 * The spread of x over a whole page counts everything on it: the letterhead,
 * the address block, the summary boxes, the footer, and every word inside a
 * long description. Measured on a real bank statement, that proposes twelve
 * columns where the table has five - and a cut that wrong takes every judgement
 * downstream with it.
 *
 * What separates a column from furniture needs no knowledge of the document at
 * all: a real column's left edge recurs. Every date sits at the same x, row
 * after row; a word in the middle of a description does not, and neither does
 * an address.
 *
 * A weak band at either edge is kept. A column used on two rows out of forty -
 * a lone credit on a statement of debits - lives at the edge and is real; a
 * lone x in the middle is a label that drifted.
 *
 * THE RIGHT EDGE IS READ TOO, AND ONLY INSIDE A BAND. A column of figures is
 * set flush right: its left edge moves with the digit count, so it never
 * recurs, and two such columns fall in one band with nothing to tell them
 * apart. Their right edges do recur - measured on page 27 of a real property
 * schedule, 72 rows: the right edges of its five figure columns come back on 62
 * to 65 rows each while the left edges of the same columns scatter over seven
 * bands, none reaching 31. The cut missed a boundary near 395, so a surface and
 * a price landed in one cell on 126 of that document's 233 rows. That is the
 * `merged-column` doubt this library already raises, and this is its cause.
 *
 * INSIDE A BAND AND NOWHERE ELSE, because a right edge cannot be trusted to
 * shape the bands themselves. A text column of varying width ends at a
 * different x on every row, and those ends are dense enough to bridge every gap
 * on the page: measured over 125 annual reports, letting right edges form the
 * bands welded the page into two columns and cost 127 458 of 736 181 filled
 * cells. Reading them only where the left edges already agreed keeps that
 * failure impossible - the bands, and therefore every boundary between them,
 * are exactly what they were.
 *
 * AND THE RIGHT EDGES CAN BE DECLINED, because a finer cut is not a free one.
 * A reader tuned to the wider cells - one that learned to split a shared cell
 * itself, on a page printing two tables side by side - loses the row it relied
 * on when a cut lands inside it. `rightEdges: false` keeps the bands and their
 * boundaries and skips the cuts inside them, which is exactly the cut as it
 * was before right edges were read at all. A change in how a page is cut never
 * arrives as a new default: it arrives as an option, and the default stays.
 */
export function boundariesFromRecurrence(
	rows: Row[],
	minimumSupport = 0.15,
	gap = COLUMN_GAP,
	rightEdges = true
): number[] {
	const perRow = rows.map((row) => row.items).filter((items) => items.length > 0);
	if (perRow.length === 0) return [];

	const bands = bandsOf(
		perRow.flatMap((items) => items.map((item) => item.x)).sort((a, b) => a - b),
		gap
	);
	const needed = Math.max(2, Math.round(perRow.length * minimumSupport));
	const strong = bands.map((band) => rowsReaching(perRow, band, (item) => item.x) >= needed);
	const kept = bands.filter((_, index) => strong[index] || atAnEdge(strong, index));

	const boundaries: number[] = [];
	for (const [index, band] of kept.entries()) {
		if (index > 0) boundaries.push((kept[index - 1].to + band.from) / 2);
		if (rightEdges) boundaries.push(...cutsInside(band, perRow, needed, gap));
	}
	return boundaries;
}

/** How many rows put one of their edges inside a band. */
function rowsReaching(
	perRow: PositionedItem[][],
	band: Band,
	edge: (item: PositionedItem) => number
): number {
	return perRow.filter((items) => items.some((item) => within(edge(item), band))).length;
}

const within = (at: number, band: Band): boolean => at >= band.from && at <= band.to;

/**
 * Where a recurring right edge splits one band into two columns.
 *
 * FOUR CONDITIONS, AND EACH ONE KEEPS A REAL FAILURE OUT. The right edge has to
 * recur on as many rows as a band does, or one long cell would open a column.
 * Nothing may be printed ACROSS the cut. Nothing may START just after it
 * either, and that is what separates a column from a run of words: columns are
 * set a gap apart, words follow each other closely. That window opens AT the
 * cut and not a point past it, which reads like a detail and is not: the
 * tightest adjacency a page can print is the one most certainly not a gutter.
 * Measured on page 85 of a property schedule, 725 rows: a PDF draws
 * "1 358 522" as three items, and the space between two groups of a thousand
 * is a fraction of a point wide. Starting the window one point past the cut
 * exempted exactly that space, the rows agreed on the right edge of "358",
 * and the cut fell inside the number. Corpus of 398 989 rows: 5 125 numbers
 * split in two, against 2 763 before right edges were read at all.
 *
 * And a real column has to
 * begin at or after the cut, or it bounds nothing - a lone value to the right
 * of a table is not a column.
 *
 * The gap is asked of the ROWS and not of the next left edge, because one wide
 * value reaching back into the gap is exactly what welds two columns into one
 * band in the first place. A single row starting there proves nothing; most of
 * them starting there is prose.
 *
 * Nothing asks for a column on the LEFT of the cut, because the band already
 * guarantees one: its first left edge is below the cluster by construction.
 *
 * The cut sits exactly where the left column's text ENDS, and that position is
 * the whole reason this is safe: an item of the left column starts before its
 * own right edge, so it stays left, and an item of the right column starts
 * after the left column stopped, so it goes right. `columnAt` reads a left edge
 * and nothing else, so no cell is ever divided.
 */
function cutsInside(band: Band, perRow: PositionedItem[][], needed: number, gap: number): number[] {
	const rights = perRow
		.flatMap((items) => items.map((item) => item.x + item.width))
		.filter((at) => at > band.from && at < band.to)
		.sort((a, b) => a - b);
	if (rights.length === 0) return [];

	const cuts: number[] = [];
	for (const cluster of bandsOf(rights, gap)) {
		if (rowsReaching(perRow, cluster, rightEdge) < needed) continue;
		const cut = agreedCut(cluster, rights, band, perRow, needed, gap);
		if (cut !== undefined) cuts.push(cut);
	}
	return cuts;
}

const rightEdge = (item: PositionedItem): number => item.x + item.width;
const leftEdge = (item: PositionedItem): number => item.x;

/**
 * The furthest right edge inside a cluster THAT THE ROWS AGREE ON.
 *
 * A cluster is not one edge: it is every right edge no column gap apart, and
 * the widest thing over a column is never one of its values. A header label
 * overhangs the figures it names, a footnote mark sits past the last of them,
 * and both join the cluster and push its far end into the next column. Cutting
 * at that end cuts where the neighbour is already printing, the conditions
 * below then refuse it, and the two columns stay welded.
 *
 * Measured on page 13 of a property schedule, 93 rows: two surface columns
 * whose right edges come back on 29 rows each, and between them the header's
 * own words, ending 4 and 7 points past the last figure. The cluster ran to
 * 520, by which point the right column is printing; the edge the rows agree on
 * is 504, and the gutter is there. All 635 rows of that document carried both
 * surfaces in one cell.
 *
 * So the candidates are walked from the right, and the first that is a gutter
 * wins. The walk stops as soon as too few rows reach the candidate at all:
 * below that no column ends, and a cut needs a column on each side of it.
 */
function agreedCut(
	cluster: Band,
	rights: number[],
	band: Band,
	perRow: PositionedItem[][],
	needed: number,
	gap: number
): number | undefined {
	const candidates = [...new Set(rights.filter((at) => within(at, cluster)))].reverse();
	for (const cut of candidates) {
		if (rowsReaching(perRow, { from: cluster.from, to: cut }, rightEdge) < needed) return undefined;
		if (rowsAcross(perRow, cut) >= needed) continue;
		if (rowsReaching(perRow, { from: cut, to: cut + gap }, leftEdge) >= needed) continue;
		if (rowsReaching(perRow, { from: cut, to: band.to }, leftEdge) < needed) continue;
		return cut;
	}
	return undefined;
}

/** How many rows print something ACROSS a position. Zero is a gutter, and a
 *  gutter is the only place a column may be cut. */
export function rowsAcross(perRow: PositionedItem[][], at: number): number {
	return perRow.filter((items) => items.some((item) => item.x < at && item.x + item.width > at))
		.length;
}

interface Band {
	from: number;
	to: number;
}

/** Left edges closer than a column gap belong to the same band: they are the
 *  words of one cell, not two columns. */
function bandsOf(sorted: number[], gap: number): Band[] {
	const bands: Band[] = [{ from: sorted[0], to: sorted[0] }];
	for (const x of sorted) {
		const last = bands[bands.length - 1];
		if (x - last.to > gap) bands.push({ from: x, to: x });
		else last.to = x;
	}
	return bands;
}

const atAnEdge = (strong: boolean[], index: number): boolean =>
	!strong.slice(0, index).includes(true) || !strong.slice(index + 1).includes(true);

/** Which column an x falls into. */
export function columnAt(x: number, boundaries: number[]): number {
	let column = 0;
	while (column < boundaries.length && x >= boundaries[column]) column++;
	return column;
}

/**
 * Join a row: one tab between columns, nothing inside one.
 *
 * The "nothing" matters as much as the tab. The two halves of an amount are two
 * items of the same cell, and separating them would turn one number into two.
 */
function joinRow(
	items: PositionedItem[],
	boundaries: number[],
	raised?: ReadonlySet<PositionedItem>
): string {
	let text = items[0].text;
	for (let i = 1; i < items.length; i++) {
		const before = items[i - 1];
		const after = items[i];
		/*
		 * A folded superscript is spaced by the GAP, not by the column. It was
		 * just moved back into this line, and the column rule would answer for a
		 * boundary the page never printed: "1" and "er" touch, so nothing goes
		 * between them, and "er" stands a space clear of the word that follows.
		 * Anywhere else the column rule is untouched.
		 */
		if (raised && (raised.has(before) || raised.has(after))) {
			text += (printedApart(before, after) ? ' ' : '') + after.text;
			continue;
		}
		const sameColumn = columnAt(before.x, boundaries) === columnAt(after.x, boundaries);
		text += (sameColumn ? '' : '\t') + after.text;
	}
	return text.trim();
}

/** The tallest glyph of a group, or zero when the source carries no geometry. */
function heightOf(group: PositionedItem[]): number {
	let tallest = 0;
	for (const item of group) {
		const height = item.height ?? 0;
		if (height > tallest) tallest = height;
	}
	return tallest;
}

/** How far a group reaches, left edge of the first to right edge of the last. */
function reachOf(group: PositionedItem[]): { from: number; to: number } {
	let from = Infinity;
	let to = -Infinity;
	for (const item of group) {
		if (item.x < from) from = item.x;
		if (item.x + item.width > to) to = item.x + item.width;
	}
	return { from, to };
}

/**
 * Whether a group is a SUPERSCRIPT of the line under it, and not a line at all.
 *
 * Three things have to hold at once, and each one alone lets something through:
 * it is set smaller than the line, it rises by a fraction of that line's own
 * height, and it sits WITHIN the line's reach. Height alone would swallow a
 * footnote printed under a table; the rise alone would swallow the next line of
 * a tightly-led paragraph; the reach alone would swallow a page number.
 */
function raisedInto(small: PositionedItem[], host: PositionedItem[]): boolean {
	// The groups arrive sorted from the top of the page down, so a group always
	// sits above the one that follows it: the rise needs no guard of its own.
	const rise = small[0].y - host[0].y;
	const tall = heightOf(host);
	if (tall <= 0 || heightOf(small) > tall * SUPERSCRIPT_HEIGHT) return false;
	if (rise > tall * SUPERSCRIPT_RISE) return false;
	const raised = reachOf(small);
	const line = reachOf(host);
	return raised.from >= line.from && raised.to <= line.to;
}

/**
 * A raised ordinal joins its line instead of becoming one.
 *
 * WHAT IT REPAIRS. A superscript's baseline is a few points above the line it
 * belongs to - measured on an AMF filing: "Chiffre d affaires du 1" at y=619.8,
 * "er" at y=624.8, "semestre 2026" at y=619.8, all with x increasing, so the
 * engine hands them over in the right order. Five points is more than
 * SAME_ROW_TOLERANCE, so the "er" became a row of its own; and since rows come
 * out top to bottom, it was emitted BEFORE the line it belongs to. The reading
 * said "er Resultat du 1 semestre 2026". Widening the tolerance instead would
 * weld genuinely neighbouring lines together, which is why the fix is
 * recognition and not a looser threshold.
 *
 * It reads the group ABOVE into the one below, never the reverse: a superscript
 * rises, and folding downwards would move a line into its own footnote.
 */
function folded(grouped: PositionedItem[][]): PositionedItem[][] {
	const rows: PositionedItem[][] = [];
	for (const [index, group] of grouped.entries()) {
		const host = grouped[index + 1];
		if (host && raisedInto(group, host)) host.push(...group);
		else rows.push(group);
	}
	return rows;
}

/**
 * Which items of a finished row are raised above its baseline.
 *
 * A superscript reaches a row two ways, and both end in the same place. It
 * either sat far enough above to become a row of its own - `folded` puts it
 * back - or it sat within the tolerance and was in the row all along. The
 * second one is not a row defect at all but a COLUMN one: measured on a
 * Selectirente filing, "Chiffre d affaires du 1" ends at x=256.3 and the "er"
 * starts at x=256.5, three points above the baseline, and the cut put a column
 * boundary between them - the reading said "1 ersemestre". So the mark is taken
 * on the assembled row, which covers both without asking where it came from.
 *
 * The row's baseline is the one its FULL-SIZE glyphs sit on, not the lowest
 * item: a row whose only small glyph is the superscript would otherwise take
 * the superscript itself for the baseline and find nothing raised.
 */
function raisedWithin(row: PositionedItem[]): Set<PositionedItem> {
	const marks = new Set<PositionedItem>();
	const tall = heightOf(row);
	if (tall <= 0) return marks;
	// The tallest glyph of the row always clears the bar, so a baseline is always
	// found: `tall` is its own height, and the bar is a fraction of it.
	let baseline = Infinity;
	for (const item of row) {
		if ((item.height ?? 0) > tall * SUPERSCRIPT_HEIGHT && item.y < baseline) baseline = item.y;
	}
	for (const item of row) {
		const rise = item.y - baseline;
		if (rise <= 0 || rise > tall * SUPERSCRIPT_RISE) continue;
		if ((item.height ?? 0) > tall * SUPERSCRIPT_HEIGHT) continue;
		marks.add(item);
	}
	return marks;
}

/**
 * Group items into rows by proximity of baseline.
 *
 * By proximity and not by rounding: rounding cuts space into fixed buckets, and
 * two items a tenth apart land in different buckets whenever they straddle a
 * bucket edge, splitting one row of the table in two at the mercy of where it
 * happened to sit on the page.
 */
export function rowsFrom(
	items: PositionedItem[],
	boundaries: number[],
	superscripts = false
): Row[] {
	const placed = items
		.filter((item) => item.text.trim() !== '')
		.sort((a, b) => b.y - a.y || a.x - b.x);

	const grouped: PositionedItem[][] = [];
	for (const item of placed) {
		const current = grouped[grouped.length - 1];
		if (current && Math.abs(current[0].y - item.y) <= SAME_ROW_TOLERANCE) current.push(item);
		else grouped.push([item]);
	}

	return (superscripts ? folded(grouped) : grouped).map((group) => {
		const ordered = [...group].sort((a, b) => a.x - b.x);
		const marks = superscripts ? raisedWithin(ordered) : undefined;
		return { y: ordered[0].y, items: ordered, text: joinRow(ordered, boundaries, marks) };
	});
}

/**
 * Whether two neighbouring items of one cell were printed apart.
 *
 * A PDF hands over a cell as several items, and nothing in them says which ones
 * were separated by a space: "1 207 773 393" arrives as "1", "2", "07", "773",
 * "393", because the engine breaks a run wherever the glyph spacing changes.
 * Joining those with a space gives "1 2 07 773 393" and joining them with
 * nothing gives "31juillet" one row higher. Both are wrong on the same page.
 *
 * The page itself holds the answer, in the gap between where one item ends and
 * the next begins. Measured on a filing that prints a date and three ten-digit
 * figures: 0,00 point where the glyphs touch, 3,6 to 3,8 where a thousands
 * separator or a word space stands, on characters 6,7 points wide. A quarter of
 * a character clears both by a wide margin and does not depend on the font
 * size, which a fixed number of points would.
 */
function printedApart(before: PositionedItem, after: PositionedItem): boolean {
	// No width is no measurement, and a guess is worse than the plain answer:
	// a row assembled without geometry - a paste, a CSV, an OCR line - carries
	// zero widths and every item at the same x, so every gap reads as nought
	// and the whole row would run together into one word.
	if (before.width <= 0) return true;
	const gap = after.x - (before.x + before.width);
	const perCharacter = before.width / Math.max(1, before.text.length);
	return gap > perCharacter / 4;
}

/**
 * Join the items of one cell, spacing them as the page did.
 *
 * Without geometry there is nothing to measure - a paste, a CSV, a row handed
 * over whole - and one space between items is the only thing left to say.
 */
function joinCell(items: readonly PositionedItem[], measured: boolean): string {
	return items
		.map((item, i) => {
			const before = items[i - 1];
			if (!before) return item.text;
			return (measured && !printedApart(before, item) ? '' : ' ') + item.text;
		})
		.join('');
}

/** A closing parenthesis printed on its own, as an accounts table draws it. */
const CLOSING_ONLY = /^\)+$/;

/** How many parentheses a run of text leaves open. */
function leftOpen(text: string): number {
	let open = 0;
	for (const character of text) {
		if (character === '(') open++;
		else if (character === ')' && open > 0) open--;
	}
	return open;
}

/**
 * The column of every item of a row, by its left edge.
 *
 * WITH `pairedParentheses`, ONE EXCEPTION: a closing parenthesis printed as an
 * item of its own goes back to the cell it closes. An accounts table sets its
 * figures flush right and hangs the `)` of a negative past that edge, so the
 * `)` starts after the column ends - often closer to the next column than to
 * its own. Read by its left edge alone it changes cell: `( 1,234` and
 * `) ( 5,678 )`, a negative that lost its bracket beside a cell that gained
 * one, and no check sees it, because every digit is still there.
 *
 * Three conditions, all read on the page and none on the document: the item is
 * only closing parentheses; it touches the item before it, with no printed
 * space between them; and the cell that item belongs to has a parenthesis
 * still open. A `)` a space clear of the figure, or one closing nothing, stays
 * where its left edge puts it.
 */
function columnsOf(
	items: readonly PositionedItem[],
	boundaries: number[],
	paired: boolean
): number[] {
	const columns = items.map((item) => columnAt(item.x, boundaries));
	if (!paired) return columns;
	const byX = items.map((_, at) => at).sort((a, b) => items[a].x - items[b].x);
	for (let k = 1; k < byX.length; k++) {
		const at = byX[k];
		const before = byX[k - 1];
		if (!CLOSING_ONLY.test(items[at].text.trim())) continue;
		if (columns[before] >= columns[at]) continue;
		if (printedApart(items[before], items[at])) continue;
		const cell = byX
			.slice(0, k)
			.filter((index) => columns[index] === columns[before])
			.map((index) => items[index].text)
			.join('');
		if (leftOpen(cell) > 0) columns[at] = columns[before];
	}
	return columns;
}

/** Cut a row against boundaries: the page's, or the ones a reader built from a
 *  header row of its own. `pairedParentheses` keeps a hanging `)` with the
 *  figure it closes (see `columnsOf`); off, every item goes by its left edge. */
export function rowToCells(
	row: Row,
	boundaries: number[],
	measuredSpaces = false,
	pairedParentheses = false
): string[] {
	const columns = Array.from({ length: boundaries.length + 1 }, (_, at) => at);
	/*
	 * A row with no geometry still has its text. Rows built from plain text - a
	 * paste, a CSV, an OCR line handed over whole - carry no positioned items, and
	 * cutting them by x would hand back a table of the right shape holding
	 * nothing. Uncut is an answer, and the reading says so; empty is a lie.
	 */
	if (row.items.length === 0) return columns.map((at) => (at === 0 ? tidy(row.text) : ''));
	const itemColumns = columnsOf(row.items, boundaries, pairedParentheses);
	return columns.map((at) =>
		tidy(
			joinCell(
				row.items.filter((_, index) => itemColumns[index] === at),
				measuredSpaces
			)
		)
	);
}

/** One space between words, none around them. */
const tidy = (text: string): string => text.replace(/\s+/g, ' ').trim();

/**
 * A page as a table of cells: every row, cut into columns. This is the shape
 * `profileColumns`, `findRowAnomalies` and `explainRows` all take.
 *
 * `boundaries` overrides the page's own, for a reader that cut the page itself.
 * `measuredSpaces` spaces the items of a cell as the page printed them rather
 * than one space apart.
 */
export const cellsOf = (
	page: TextPage,
	boundaries?: number[],
	measuredSpaces = false,
	pairedParentheses = false
): string[][] =>
	page.rows.map((row) =>
		rowToCells(row, boundaries ?? page.columnBoundaries, measuredSpaces, pairedParentheses)
	);

/**
 * Where a group of items sits, or `null` when the group is empty.
 *
 * One function for two jobs, because a row and a cell are the same question
 * asked of different items: a row is all of them, a cell is the ones that fell
 * into one column.
 *
 * The box is the outer edge of the items given and nothing more: it says
 * nothing about the gaps inside it, and it has no height, because a page holds
 * no line height - `y` is the baseline the items share. A caller drawing a
 * band picks its own. The unit is the page's, so a box from a PDF is in points
 * and a box from a paste is in characters; the two never mix in one `Place`.
 */
export function placeOf(items: PositionedItem[], page: number): Place | null {
	if (items.length === 0) return null;
	let left = items[0].x;
	let right = items[0].x + items[0].width;
	for (const item of items) {
		left = Math.min(left, item.x);
		right = Math.max(right, item.x + item.width);
	}
	return { page, x: left, y: items[0].y, width: right - left };
}

/**
 * Cut a figure from the label the page printed one space after it, in every
 * column where that recurs.
 *
 * A portfolio page prints "240.000,00 ABC ARBITRAGE" as ONE item: the quantity
 * is flush right, the name follows one space later, and the space is a glyph
 * inside the run, so no geometry sees a gutter there. Measured on the
 * portfolio pages of two Luxembourg fund reports, 43 and 103 holdings: every
 * holding came back with its quantity welded to its name, and not one row was
 * right. The cut cannot help, because there is no edge to read; the notation
 * can, because a cell that opens on a whole number, one space, then a word is
 * printed that way on row after row of the same column and nowhere else.
 *
 * The column is split only where enough rows carry the pattern AND they are
 * at least half of what the column holds, so a prose cell that happens to open
 * on a figure is left alone, and so are two street numbers in a column of
 * fourteen names. In a split column a
 * cell that is only a number keeps the figure side, anything else keeps the
 * label side: a section heading above the holdings reads as a label, not as a
 * quantity. Every row of the page gains the column, so the table stays
 * rectangular and the cut's own boundaries are untouched.
 *
 * Half of the column is too much to ask of a page that folds its names. A bond
 * inventory prints "NORDHAVN FINANCE 2,625% 25-" on one line, the quantity
 * alone on the next and "05/11/2029" under it: three cells of the column for
 * one holding, none of them the pattern, and the holdings short enough to fit
 * one line fall under half. `holdsFoldedNames` is the second way in.
 */
export function splitLeadingFigures(cells: string[][], minimumSupport = 0.15): string[][] {
	const filled = cells.filter((row) => row.some((cell) => cell !== '')).length;
	const needed = Math.max(2, Math.round(filled * minimumSupport));
	const columns = Math.max(0, ...cells.map((row) => row.length));
	const split = new Set<number>();
	for (let column = 0; column < columns; column++) {
		const texts = cells.map((row) => row[column] ?? '');
		const held = texts.filter((text) => text !== '').length;
		const recurring = texts.filter((text) => leadingFigure(text) !== null).length;
		if ((recurring >= needed && recurring * 2 >= held) || holdsFoldedNames(texts, held, needed))
			split.add(column);
	}
	// Every row as wide as the widest: a short row holds nothing past its end.
	const filledOut = cells.map((row) =>
		Array.from({ length: columns }, (_, column) => row[column] ?? '')
	);
	const handed = columnsHandingNamesOver(filledOut, columns, split, needed);
	if (split.size === 0 && handed.size === 0) return cells;
	return filledOut.map((texts) => {
		for (const column of handed) {
			const parts = leadingFigure(texts[column]);
			if (parts === null || !NAMED.test(parts.label)) continue;
			texts[column] = parts.figure;
			texts[column + 1] = parts.label;
		}
		return texts.flatMap((text, column) => (split.has(column) ? figureAndLabel(text) : [text]));
	});
}

/** A label that reads as a name: it holds a word of three letters or more.
 *  "24 y 30" and "7 et 19" are note references, not a quantity and its name. */
const NAMED = /\p{L}{3}/u;

/** What a cell of a column is to the split: a figure then a name, a bare number, anything else. */
type CellKind = 'empty' | 'named' | 'number' | 'label';

function kindOf(text: string): CellKind {
	if (text === '') return 'empty';
	const parts = leadingFigure(text);
	if (parts !== null) return NAMED.test(parts.label) ? 'named' : 'label';
	return isOnlyNumber(text) ? 'number' : 'label';
}

/**
 * The columns of quantities whose names already have a column of their own,
 * right next door.
 *
 * Where most names fold, the quantity stands alone on its row and the name
 * lines open further right: the cut reads two columns there, and needs no
 * help. The few holdings short enough for one line are printed as ONE item,
 * "950 000 ROMANIA 3,650% 16-24/09/2031", which starts where quantities start
 * and so falls whole into their column. Such a column is bare numbers but for
 * three cells or more that open on a figure and go on with a name, each with
 * nothing beside it, while the next column holds at least as many labels on
 * other rows. The name is handed over to that column: no column is added.
 * A column already split, or next to one, is left to the split.
 */
function columnsHandingNamesOver(
	cells: string[][],
	columns: number,
	split: Set<number>,
	needed: number
): Set<number> {
	const handed = new Set<number>();
	for (let column = 0; column + 1 < columns; column++) {
		if (split.has(column) || split.has(column + 1) || handed.has(column - 1)) continue;
		const kinds = cells.map((row) => kindOf(row[column]));
		const beside = cells.map((row) => kindOf(row[column + 1]));
		const named = kinds.filter((kind) => kind === 'named').length;
		const numbers = kinds.filter((kind) => kind === 'number').length;
		const held = kinds.filter((kind) => kind !== 'empty').length;
		const alone = kinds.every((kind, row) => kind !== 'named' || beside[row] === 'empty');
		const labelsBeside = beside.filter(
			(kind, row) => kind === 'label' && kinds[row] !== 'named'
		).length;
		if (
			named >= 3 &&
			alone &&
			numbers >= needed &&
			(named + numbers) * 2 >= held &&
			labelsBeside >= named
		)
			handed.add(column);
	}
	return handed;
}

/**
 * Whether a column is quantities and names once its folded names are counted
 * as what they are.
 *
 * A quantity alone on its row with a label right above or below it is one
 * holding whose name the page folded: it counts with the cells that carry the
 * pattern, and its name lines are taken out of what the column holds. A bare
 * number elsewhere is no evidence, but it is not evidence against either: it
 * stays on the figure side whatever is decided. What keeps this from splitting
 * a column of note references is the label: three cells at least must open on
 * a figure and carry on with a name.
 */
function holdsFoldedNames(column: string[], held: number, needed: number): boolean {
	const kinds = column.map(kindOf);
	const count = (kind: CellKind): number => kinds.filter((k) => k === kind).length;
	const named = count('named');
	if (named < 3) return false;
	const folded = kinds.map(
		(kind, row) => kind === 'number' && (kinds[row - 1] === 'label' || kinds[row + 1] === 'label')
	);
	const foldedNames = kinds.filter(
		(kind, row) => kind === 'label' && (folded[row - 1] === true || folded[row + 1] === true)
	).length;
	return (
		named + folded.filter(Boolean).length >= needed &&
		(named + count('number')) * 2 >= held - foldedNames
	);
}

/** "240.000,00 ABC ARBITRAGE" as its figure and its label, or null. The
 *  space between them may be doubled, no-break or thin, as a run prints it. The figure
 *  may be printed in groups ("3 710 818 ALS LTD") and signed ("-240 ABC", a
 *  short position); a number followed by a number is not the pattern, so
 *  "1 358 522" alone stays one figure. The label opens on a letter, on digits
 *  glued to a letter ("3M") or on a parenthesis around a word ("(ABC)") - never
 *  on "(522)", which is a negative printed in groups. */
function leadingFigure(text: string): { figure: string; label: string } | null {
	const match =
		/^([-+]?(?:\d[\d .,'\u00A0\u202F\u2009]*\d|\d))[ \u00A0\u202F\u2009]+((?:\p{L}|\d+\p{L}|\((?=\p{L})).*)$/u.exec(
			text
		);
	if (match === null || !isOnlyNumber(match[1])) return null;
	return { figure: match[1], label: match[2] };
}

const figureAndLabel = (text: string): [string, string] => {
	const parts = leadingFigure(text);
	if (parts !== null) return [parts.figure, parts.label];
	return isOnlyNumber(text) ? [text, ''] : ['', text];
};

/**
 * A page as a table of places, laid out exactly like `cellsOf`.
 *
 * The two are read together: `cells[3][1]` is what the fourth row holds in its
 * second column, and `places[3][1]` is where to find it on the page. A cell
 * nothing fell into has no place - `null`, not a rectangle of nothing.
 */
export function placesOf(page: TextPage, boundaries?: number[]): (Place | null)[][] {
	const cuts = boundaries ?? page.columnBoundaries;
	return page.rows.map((row) => {
		const columns: PositionedItem[][] = Array.from({ length: cuts.length + 1 }, () => []);
		for (const item of row.items) columns[columnAt(item.x, cuts)].push(item);
		return columns.map((items) => placeOf(items, page.pageNumber));
	});
}

export function pageFrom(
	pageNumber: number,
	width: number,
	height: number,
	items: PositionedItem[],
	superscripts = false
): TextPage {
	const boundaries = columnBoundaries(items);
	return {
		pageNumber,
		width,
		height,
		items,
		rows: rowsFrom(items, boundaries, superscripts),
		columnBoundaries: boundaries
	};
}

export function documentFrom(
	pages: TextPage[],
	origin: Document['origin'],
	name: string
): Document {
	return {
		pages,
		text: pages.flatMap((page) => page.rows.map((row) => row.text)).join('\n'),
		origin,
		name
	};
}

/** A run of two spaces or more, or a tab: what separates two columns of a table
 *  that was pasted rather than printed. */
const ALIGNED_SEPARATOR = / {2,}|\t+/g;

/**
 * The fields of an aligned line, each with the character it starts at.
 *
 * A single space stays inside a field, and that is the whole reason this is not
 * `split(/\s+/)`: `28 500,00` and `VIR SEPA LOYER` are one value each. Two
 * spaces is what a person types, or a converter emits, to say "new column".
 */
function alignedFields(line: string): PositionedItem[] {
	const fields: PositionedItem[] = [];
	let start = 0;
	const push = (end: number) => {
		const raw = line.slice(start, end);
		const text = raw.trim();
		if (text !== '') fields.push({ text, x: start + raw.indexOf(text), y: 0, width: text.length });
	};
	for (const separator of line.matchAll(ALIGNED_SEPARATOR)) {
		push(separator.index);
		start = separator.index + separator[0].length;
	}
	push(line.length);
	return fields;
}

/** Tried in this order. A tab is unambiguous; the rest are punctuation that a
 *  sentence uses too. */
const DELIMITERS = ['\t', ';', '|', ','];

/**
 * The delimiter a file is written with, or null.
 *
 * "Written with", not "contains": every French amount holds a comma, and a
 * paste of `02/05/2026   CARTE AMAZON   12,40` has exactly one on every line.
 * Counting commas would call that a CSV and cut `12,40` in half. So a file that
 * lines its columns up with spaces is read as aligned, and only a tab overrides
 * that - a tab is never punctuation.
 *
 * What makes a delimiter real is the same thing that makes a column real: it
 * recurs, the same number of times, line after line.
 */
function delimiterOf(lines: string[]): string | null {
	// One line is not a pattern: a single sentence with two commas would pass.
	if (lines.length < 2) return null;
	/*
	 * A quoted field may hold the delimiter itself, and splitting on it anyway
	 * shifts every column after it. Half-parsing a quoted CSV is precisely the
	 * plausible-but-wrong reading this library exists to prevent, so it refuses:
	 * the rows come back whole and the reading says as much.
	 */
	if (lines.some((line) => line.includes('"'))) return null;

	const aligned = lines.filter((line) => / {2,}/.test(line)).length >= lines.length / 2;
	for (const candidate of aligned ? ['\t'] : DELIMITERS) {
		const counts = lines.map((line) => line.split(candidate).length - 1);
		const usual = commonest(counts);
		if (usual >= 1 && counts.filter((count) => count === usual).length >= lines.length * 0.8) {
			return candidate;
		}
	}
	return null;
}

/** The count that comes up most often. */
function commonest(counts: number[]): number {
	const seen = new Map<number, number>();
	for (const count of counts) seen.set(count, (seen.get(count) ?? 0) + 1);
	return [...seen.entries()].sort((a, b) => b[1] - a[1])[0][0];
}

/**
 * The fields of a delimited line, placed on the grid the delimiter implies.
 *
 * x is the column's index, and that is the honest coordinate here: a CSV lines
 * nothing up, so the character a field starts at says nothing about which column
 * it is in - the third field is the third column whether it starts at character
 * 11 or at 24. On that grid every row agrees with every other, which is what the
 * cut is looking for.
 *
 * An empty field contributes no item. The column still exists, from the rows
 * that filled it, and how often it is filled is exactly what the reading
 * reports.
 */
function delimitedFields(line: string, delimiter: string): PositionedItem[] {
	return line
		.split(delimiter)
		.map((field, index) => ({ text: field.trim(), x: index, y: 0, width: 1 }))
		.filter((item) => item.text !== '');
}

/**
 * A document made of plain text: a paste, a CSV, an export.
 *
 * One page, and one row per line. A paste was never paginated, so the whole of
 * it is page 1 and every per-page count keeps its meaning. Blank lines are not
 * rows: kept, they would count in every denominator and drag a column's fill
 * rate under the threshold that says a cut invented it.
 *
 * The columns are found the same way they are on a page. The cut votes on which
 * left edges come back row after row, and that question does not care which
 * ruler measured them. So text only has to say where its fields start:
 *
 *   - a file written with a delimiter -> the field's index, because a CSV lines
 *     nothing up and the third field is the third column wherever it begins;
 *   - a table pasted with spaces -> the character it starts at, which is a left
 *     edge exactly as a PDF's x is;
 *   - anything else -> one field, the row whole.
 *
 * One engine, three rulers. The last case is not a failure: `readTable` says the
 * row came back whole rather than inventing a column.
 */
export function documentFromText(text: string, name: string): Document {
	const lines = text.split(/\r?\n/).filter((line) => line.trim() !== '');

	const delimiter = delimiterOf(lines);
	const unit: CoordinateUnit = delimiter === null ? 'characters' : 'index';
	const gap = gapFor(unit);

	// y descends, as it does down a page, so a reader that sorts rows by y - and
	// several do, because that is how a PDF gives them - gets reading order out of
	// a paste too.
	const rows: Row[] = lines.map((line, index) => {
		const fields = delimiter === null ? alignedFields(line) : delimitedFields(line, delimiter);
		return { y: -index, items: fields.map((item) => ({ ...item, y: -index })), text: line };
	});

	const items = rows.flatMap((row) => row.items);
	const page: TextPage = {
		pageNumber: 1,
		width: 0,
		height: 0,
		items,
		rows,
		columnBoundaries: columnBoundaries(items, gap),
		unit
	};
	return { pages: [page], text, origin: 'text', name };
}
