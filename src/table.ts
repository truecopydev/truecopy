/*
 * The shortest path, and it says what it cannot vouch for.
 *
 * Whoever types "extract tables from pdf" wants `readTable(file)` and rows.
 * Making them write a `kindOf`, choose thresholds and learn what a role is
 * before the first result is twenty minutes of reading, and most people leave
 * inside two.
 *
 * So this is two lines. But it does not return a bare array, and that is the
 * whole argument of this library: a plausible-looking table out of a document
 * that was misread is worse than nothing, because nobody checks a table that
 * looks right.
 *
 * What comes back instead is the rows and what could not be vouched for. Same
 * two lines for whoever only wants the cells:
 *
 *     const { rows } = await readTable(file);
 *
 * And a second field for whoever wonders whether to trust them. Every warning
 * here is computed without knowing anything about the document: they are
 * failures of shape, not of meaning.
 */

import type { Document, Row, TextPage } from './document.js';
import { openDocument, type OpenOptions } from './open.js';
import { boundariesFromFigureEdges } from './figure-edges.js';
import { partedByFigures } from './figure-split.js';
import { boundariesFromRecurrence, cellsOf, gapFor } from './layout.js';
import { columnCount, profileColumns } from './columns.js';
import { decimalMarkOf, findNumbers, type DecimalMark } from './notation.js';
import { cellConfidence } from './confidence.js';

/** The threshold `Table.confidence` is judged against, from the same entry as `readTable`. */
export { CONFIDENT_ABOVE } from './confidence.js';
import { provenProportions, withProportions, type Proportion } from './proportions.js';
import { provenCells, provenSums, type Sum } from './sums.js';
import { sureCells, sureCellsAcrossSplit } from './sure.js';
import { unfolded, type Unfolding } from './side-by-side.js';

/**
 * What a reading could not vouch for, named rather than only worded.
 *
 * Same reason `Unreadable` is named: a sentence is for whoever reads it, a code
 * is for whatever acts on it. A program - or an agent - that has to branch on a
 * doubt should not be matching English prose to do it, and a message rewritten
 * for clarity should not break it.
 */
export type Doubt =
	/** The page carries no text at all: a blank page, a scan, an image. */
	| 'blank-page'
	/** No column was found: the page is prose, or the cut failed and every row
	 *  came back whole. */
	| 'no-column'
	/** A column filled on almost none of its rows: the cut may have invented it. */
	| 'thin-column'
	/**
	 * A column whose cells hold TWO values where the table's others hold one:
	 * the cut missed a boundary and two neighbouring columns landed together.
	 *
	 * The opposite failure to `thin-column`, and the dangerous one. A column that
	 * was never separated cannot be seen by a fill rate - it is filled on every
	 * row, exactly like a good one - so a reading of it is wrong and silent about
	 * being wrong. Read as one figure, one such column produced 97 wrong values
	 * out of 162 on a real property schedule.
	 */
	| 'merged-column'
	/** The lines lean far enough for a cell to be read on the row above or below. */
	| 'slanted-page'
	/** The pages were not cut the same way, so they are probably not one table. */
	| 'pages-disagree';

/** One doubt, in both forms: the code to act on, the sentence to show. */
export interface Finding {
	readonly code: Doubt;
	/** The same doubt in a sentence. This is exactly what `warnings` carries. */
	readonly message: string;
	/** The page it was found on. Absent when it is about the whole document. */
	readonly page?: number;
	/** The column it is about, for a `thin-column` or a `merged-column`. */
	readonly column?: number;
	/** How often that column is filled, 0 to 1, for a `thin-column`. */
	readonly shareFilled?: number;
	/** How often that column holds two values, 0 to 1, for a `merged-column`. */
	readonly shareDoubled?: number;
}

export interface Table {
	/** Every row of every page, cut into cells. */
	rows: string[][];
	/**
	 * The same rows, kept in their pages, laid out exactly like `boundaries`.
	 *
	 * `rows` is the flat list because most readings want one table, and it is
	 * what `rows.flat()` of this would give. But flattening loses which page a
	 * row came from, and some documents cannot be read without it: a page that
	 * prints two tables side by side carries two runs of headings, and walking
	 * the rows in order alternates between them. `pages[i]` and `boundaries[i]`
	 * are the same page, so a reader can re-cut it.
	 *
	 * AND `pages[i][j]` IS `document.pages[i].rows[j]`, cut into cells. The two
	 * are the same row in two shapes, one in cells and one in placed fragments,
	 * and that is a GUARANTEE rather than an accident of the current code: the
	 * cut maps over `page.rows` and drops nothing - not an empty row, not a row
	 * whose cells all came back blank.
	 *
	 * It is written down because a reader needs it to reach a row's GEOMETRY,
	 * and some questions have no answer in the cells at all. Which of two
	 * records does a stray line of text belong to? Nothing in its own text says
	 * so: the answer is which baseline it sits closer to, and that is
	 * `document.pages[i].rows[j].y`. Measured on a property schedule that prints
	 * each address above and below its figures - 291 of its 556 published
	 * buildings had no street at all until their rows could be placed.
	 */
	pages: string[][][];
	/**
	 * The cut used, one list per page.
	 *
	 * It is not the page's own `columnBoundaries`: that one is the spread of x
	 * over everything printed, letterhead included, and on a real page it proposes
	 * columns the table does not have. This is the cut that kept only the x that
	 * come back row after row, and it is here because a caller that wants to
	 * explain or re-cut the same page needs the same boundaries.
	 *
	 * With `numberEdges`, a column split in two has no edge of its own - the
	 * figure and its label were one run of text - so on a page where a split
	 * happened the rows of `pages[i]` are wider than `boundaries[i].length + 1`,
	 * and a column index past the split no longer names a zone of the cut.
	 */
	boundaries: number[][];
	/**
	 * What could not be vouched for, in plain sentences.
	 *
	 * An empty list is not a promise. It means nothing looked wrong from here,
	 * which is a much smaller claim than "this reading is right" - and the
	 * difference between the two is what the rest of this library is for.
	 */
	warnings: string[];
	/**
	 * The same doubts, named and placed: `findings[i].message` is `warnings[i]`.
	 *
	 * Both are here on purpose. A person reads the sentence; a program branches
	 * on the code, and on the page and column it names.
	 */
	findings: Finding[];
	/** The document itself, for a reader that needs more than the cells. */
	document: Document;
	/**
	 * How far each figure can be trusted, laid out exactly like `pages`. Only
	 * there when the `confidence` option asked for it.
	 *
	 * `confidence[i][j][k]` is about `pages[i][j][k]`: a number from 0 to 1 for
	 * a cell that carries a digit, `null` for every other cell and wherever
	 * nothing was measured. `null` is not a low confidence, it is none: treat
	 * it as a cell nobody vouched for. A figure at or above `CONFIDENT_ABOVE`
	 * is the one to act on without a second look.
	 */
	confidence?: (number | null)[][][];
	/**
	 * The sums printed on the pages that hold exactly: a total under its terms,
	 * or right of them. Only there when the `sums` or the `proportions` option
	 * asked for it.
	 */
	sums?: Sum[];
	/**
	 * Which figures those sums hold, laid out exactly like `pages`. Only there
	 * when the `sums` or the `proportions` option asked for it; with
	 * `proportions`, a percentage a proven amount holds is true as well.
	 *
	 * `proven[i][j][k]` is true when `pages[i][j][k]` is a term or the total of
	 * a sum that adds up: misread, it would have broken the sum. `false` is not
	 * a doubt, it only says no sum on the page vouches for the cell.
	 */
	proven?: boolean[][][];
	/**
	 * The columns of percentages that a column of amounts a sum holds proves,
	 * the ones `proven` counts. Only there when the `proportions` option asked
	 * for it. `sure` may count more of them: it takes any amount it vouches for.
	 */
	proportions?: Proportion[];
	/**
	 * Which figures can be acted on without a second look, laid out exactly
	 * like `pages`. Only there when the `sure` option asked for it.
	 *
	 * `sure[i][j][k]` is true when a sum printed on the page proves
	 * `pages[i][j][k]`, or when a confidence model serves it. `false` is not an
	 * error found, it is a cell nobody vouched for: the one to check. A page
	 * whose rows hold two lines each (two tables printed side by side) is
	 * `false` throughout.
	 */
	sure?: boolean[][][];
	/**
	 * How each page was unfolded, or `null` for a page that prints one table.
	 * Only there when the `sideBySide` option asked for it.
	 *
	 * On an unfolded page, `document` holds the page as it was cut: every item
	 * that started at or past `split` has `shift.x` and `shift.y` subtracted
	 * from its place. Add them back to point at the printed page.
	 */
	sideBySide?: (Unfolding | null)[];
}

/**
 * Under this share of filled cells, a column is mostly holes.
 *
 * Counting cells would say nothing: a row is cut into as many cells as there are
 * boundaries, always, so every row of a page has the same width by construction.
 * What does vary is how often a column is filled - and a column empty on nine
 * rows out of ten was invented by the cut, not found on the page.
 */
const MOSTLY_EMPTY_BELOW = 0.2;

function thinColumns(page: TextPage, rows: string[][]): Finding[] {
	// No kind is named, so nothing is judged on content: only on emptiness.
	const profiles = profileColumns(rows, { kindOf: () => null });
	return profiles.flatMap((profile, column) =>
		profile.shareFilled < MOSTLY_EMPTY_BELOW
			? [
					{
						code: 'thin-column' as const,
						page: page.pageNumber,
						column,
						shareFilled: profile.shareFilled,
						message:
							`column ${column} of page ${page.pageNumber} is filled on only ` +
							`${Math.round(profile.shareFilled * 100)}% of its rows - the cut may have invented it`
					}
				]
			: []
	);
}

/**
 * Past this share of its filled cells holding two values, a column was never
 * separated.
 *
 * Measured rather than chosen, on the two real geometries of the corpus: the one
 * column known to be a merged pair holds two on 93 % of its cells, and every
 * other column of both documents holds two on none of them. Half is far from
 * both, which is what a threshold should be.
 */
const DOUBLED_ABOVE = 0.5;

/**
 * A cell that CERTAINLY holds two values, never one that might.
 *
 * Two conditions, and the second is the one that stops this crying wolf.
 *
 * The cell must hold nothing but numbers and separators, so an address carrying
 * a number and a street name is not a merged pair.
 *
 * And every number in it must carry a fraction IN THE DOCUMENT'S OWN MARK.
 * Without that, two integers separated by a space are indistinguishable from ONE
 * number, the space being exactly what French notation puts between thousands.
 * Measured: the loose rule fires on 48 % of a column that is perfectly well cut,
 * the strict one on none of it, and on 93 % of the column that really is two.
 *
 * The mark has to be the document's and not "any dot or comma", which is the
 * same trap one field over: under English notation `1,234` is a plain thousands
 * integer, so a mark-agnostic test would call an accidentally split
 * comma-grouped column merged - exactly the failure this condition exists to
 * rule out, moved to another notation.
 */
function holdsTwoValues(cell: string, mark: DecimalMark): boolean {
	const fraction = mark === ',' ? /,\d/ : /\.\d/;
	const found = findNumbers(cell);
	if (found.length < 2) return false;
	if (!found.every((number) => fraction.test(number.raw))) return false;
	let rest = cell;
	for (const number of found) rest = rest.replace(number.raw, ' ');
	return /^[\s.,;:/-]*$/.test(rest);
}

function mergedColumns(page: TextPage, rows: string[][], mark: DecimalMark): Finding[] {
	/*
	 * Through `profileColumns`, exactly like `thinColumns`, and not for symmetry:
	 * it caps the work at its sample, and this is the doubt that costs the most
	 * to compute - a regular expression over every cell. A table describes itself
	 * in its first rows, and scanning ten thousand to learn what two hundred
	 * already said is time somebody spends watching a spinner.
	 */
	const profiles = profileColumns(rows, {
		kindOf: (cell) => (holdsTwoValues(cell, mark) ? 'doubled' : null)
	});
	return profiles.flatMap((profile, column) => {
		const doubled = profile.shareOfKind.doubled ?? 0;
		/*
		 * `doubled > half of filled` rather than the ratio compared to a half: both
		 * shares are of the same rows, so the comparison is the same one without a
		 * division - and without the guard on an empty column that a division would
		 * need. A column filled on nothing has doubled nothing either, and `0 > 0`
		 * is already false.
		 */
		if (doubled <= DOUBLED_ABOVE * profile.shareFilled) return [];
		const share = doubled / profile.shareFilled;
		return [
			{
				code: 'merged-column' as const,
				page: page.pageNumber,
				column,
				shareDoubled: share,
				message:
					`column ${column} of page ${page.pageNumber} holds two values on ` +
					`${Math.round(share * 100)}% of its rows - the cut missed a boundary and two columns landed together`
			}
		];
	});
}

const leaning = (page: TextPage): Finding[] =>
	page.slant === undefined
		? []
		: [
				{
					code: 'slanted-page',
					page: page.pageNumber,
					message:
						`the lines of page ${page.pageNumber} lean by ${Math.abs(page.slant).toFixed(1)} degrees - ` +
						`a cell may be read on the row above or below its own`
				}
			];

function complainAbout(
	page: TextPage,
	rows: string[][],
	cut: number[],
	mark: DecimalMark | null
): Finding[] {
	const where = `page ${page.pageNumber}`;
	if (page.rows.length === 0) {
		return [
			{
				code: 'blank-page',
				page: page.pageNumber,
				message: `${where} carries no text at all - a blank page, a scan, or an image`
			}
		];
	}
	if (cut.length === 0) {
		// Everything landed in one column: either the page is prose, or the cut
		// failed and every row came back whole.
		return [
			{
				code: 'no-column',
				page: page.pageNumber,
				message: `${where} shows no column at all - every row came back whole`
			}
		];
	}
	// Both, because they are opposite failures and a page can carry each on a
	// different column: one the cut invented, one it never separated.
	// A document that settles no decimal mark gets no merged-column doubt: without
	// it, a fraction cannot be told from a thousands group, so nothing here is
	// CERTAIN and a doubt this library cannot substantiate is one it does not raise.
	return [
		...leaning(page),
		...thinColumns(page, rows),
		...(mark === null ? [] : mergedColumns(page, rows, mark))
	];
}

/** Pages that were cut differently from the others. One page out of step is
 *  usually a different table, and joining them makes a third one that is
 *  neither. */
function pagesOutOfStep(perPage: number[]): Finding[] {
	const counts = new Map<number, number>();
	for (const columns of perPage) counts.set(columns, (counts.get(columns) ?? 0) + 1);
	if (counts.size < 2) return [];
	const spread = [...counts.entries()]
		.sort((a, b) => b[1] - a[1])
		.map(([columns, pages]) => `${columns} on ${pages}`)
		.join(', ');
	return [
		{
			code: 'pages-disagree',
			message: `the pages disagree on how many columns there are (${spread})`
		}
	];
}

/**
 * How a table is read, on top of how the document is opened.
 *
 * `rightEdges` is the one knob the cut has, and it exists for compatibility
 * rather than tuning: reading right edges inside a band cuts a page finer, and
 * a reader that learned the WIDER cells - one that splits a shared cell itself,
 * on a page printing two tables side by side - loses the row it relied on when
 * a cut lands inside it. `false` restores the cut exactly as it was before
 * right edges were read at all, so such a reader upgrades without its readings
 * moving. It is not a per-document setting to hunt with: a reading that only
 * lands with it off is a reader built on the wider cells, not a better cut.
 */
export interface TableOptions extends OpenOptions {
	/** Read right edges inside a band, cutting flush-right figure columns
	 *  apart. On unless declined. */
	rightEdges?: boolean;
	/**
	 * Cut a figure from the label printed one space after it, in every column
	 * where that recurs. Off unless asked for.
	 *
	 * A portfolio page prints "240.000,00 ABC ARBITRAGE" as one run of text:
	 * the quantity is flush right, the name follows one space later, and no
	 * geometry sees a gutter inside a run. With this on, a column where enough
	 * rows open on a whole number, a space and a word is split in two; a number
	 * followed by a number is never split, so a figure printed in groups stays
	 * whole. Where the cut already reads the names in a column of their own,
	 * right of the quantities, a holding printed on one line hands its name
	 * over to that column and no column is added. It moves cells, so it
	 * arrives as a knob: a reader that split the quantity from the name itself
	 * keeps its wider cell until its own bench says otherwise.
	 */
	numberEdges?: boolean;
	/**
	 * Space the items of a cell as the page printed them, instead of one space
	 * apart. Off unless asked for.
	 *
	 * An engine breaks a cell into items wherever glyph spacing changes, and a
	 * single space between them turns "1 207 773 393" into "1 2 07 773 393" -
	 * a number no reader can parse and no check can catch, since every digit is
	 * there in the right order. On, the gap on the page decides, so items that
	 * touch stay joined and items a space apart stay apart.
	 *
	 * It moves cell text, so it arrives as a knob and not as a new default:
	 * a reader whose patterns learned the run-together form keeps it until its
	 * own bench says otherwise. Rows built without geometry are unaffected,
	 * having no gaps to measure, and `document.text` is not touched at all.
	 */
	measuredSpaces?: boolean;
	/**
	 * Keep a hanging closing parenthesis in the cell of the figure it closes.
	 * Off unless asked for.
	 *
	 * An accounts table sets its figures flush right and hangs the `)` of a
	 * negative past that edge. Cut by left edges, that `)` lands in the next
	 * column: `( 1,234` beside `) ( 5,678 )`, a negative that lost its
	 * bracket next to a cell that gained one, with every digit still there for
	 * the checks to approve. On, a `)` printed on its own goes back to the cell
	 * it closes when it touches the item before it and that cell has a
	 * parenthesis open; anything else stays where its left edge puts it.
	 *
	 * It moves cell text, so it arrives as a knob and not as a new default. The
	 * column boundaries are not touched, only which cell such a `)` joins.
	 */
	pairedParentheses?: boolean;
	/**
	 * Score every figure, cell by cell, into `Table.confidence`. Off unless
	 * asked for.
	 *
	 * The doubts above speak for a page or a column, and a reading that raises
	 * none can still carry a wrong figure. This is a learned signal for the
	 * cell itself, read off the geometry the cell was built from. It moves no
	 * cell and no doubt: the reading is the same with it on or off.
	 *
	 * It was measured on tables of annual reports rendered to PDF and cut with
	 * the default options, and it claims nothing past that. A page that is not
	 * a PDF page, a page with no column and a column the cut merged get `null`.
	 * With `numberEdges` the cells no longer follow the cut the signal reads,
	 * so no confidence is computed at all.
	 */
	confidence?: boolean;
	/**
	 * Look for the sums the page prints, into `Table.sums` and `Table.proven`.
	 * Off unless asked for.
	 *
	 * A table of accounts checks itself: a total is printed under its terms, or
	 * to their right, and a misread cell breaks the equality. A cell of a sum
	 * that holds exactly was therefore read right, whatever the confidence
	 * above says of it. It reads the cells and nothing else, and it moves none:
	 * the reading is the same with it on or off.
	 *
	 * What a sum cannot see, it does not prove: a sign that only a detached
	 * dash carries, a figure whose leading group could be a glued reference,
	 * and a total under three digits, which adds up by chance too often.
	 */
	sums?: boolean;
	/**
	 * Look for the percentages an amount holds, into `Table.proportions`, and
	 * count them in `Table.proven` and in `Table.sure`. It looks for the sums
	 * as `sums` does, `Table.sums` included. Off unless asked for.
	 *
	 * A fund inventory prints the share of the net assets beside the value of
	 * each holding, and the net assets are one number for the page: every row
	 * says where they are, to the rounding of its percentage. Where five rows
	 * or more, and four in five of those that set a percentage against an
	 * amount, agree on one place, a percentage that agrees with them was read
	 * right. The amount has to be vouched for already: by a sum for `proven`,
	 * by anything `sure` counts for `sure`. Only the percentage is proven, and
	 * only one printed with two decimals. It moves no cell.
	 */
	proportions?: boolean;
	/**
	 * Part two columns of figures the cut left in one cell. Off unless asked for.
	 *
	 * A bracket printed apart from its figure fills the gap between two columns
	 * set close together, and "( 7,604 ) 3,372" lands in one cell on every row.
	 * With this on, a left edge that comes back on figures, after a value that
	 * was already complete, opens a column. It moves cells, which is why it is
	 * an option: a page it cuts has one column more than it had.
	 */
	figureEdges?: boolean;
	/**
	 * Say which figures need no second look, into `Table.sure`. Off unless
	 * asked for.
	 *
	 * One answer per cell out of everything that can vouch for it: a sum that
	 * holds exactly, as `sums` finds them, and the confidence at or above
	 * `CONFIDENT_ABOVE`, as `confidence` scores it. Neither option has to be on.
	 * It moves no cell: the reading is the same with it on or off.
	 *
	 * With `figureEdges` and `pairedParentheses` both on, a second model adds to
	 * the first. The cut those options make holds cells the first model never
	 * learned on: read right, and not served. The second one learned on that
	 * cut, from the same geometry plus the text of the neighbouring cells, and
	 * only ever adds a cell. With `numberEdges` a cell the split left whole keeps
	 * the answer it has without it, and only a sum vouches for the two halves
	 * of a split cell.
	 *
	 * A page where a column sets an amount against a label twice or more
	 * ("951 471 AMERICAN WATER WORKS") has no sure cell at all: it prints two
	 * tables side by side, each row read carries a line of both, and a figure
	 * read right in the wrong line is what neither a sum nor a model sees. Once
	 * `sideBySide` has unfolded the page and `numberEdges` parted the amount
	 * from the label, the page is judged on what is left.
	 * `proven` and `confidence` are not touched.
	 */
	sure?: boolean;
	/**
	 * Read a page that prints two tables side by side as one table. Off unless
	 * asked for.
	 *
	 * A fund inventory runs down the left half of the page and carries on down
	 * the right half, under the same header printed twice. Read across, each
	 * row welds two unrelated lines. With this option, a page whose header
	 * comes back on its own row - the same labels, in the same order, with no
	 * label column of its own left of either - has its right table moved under
	 * its left one before the cut. `Table.sideBySide` says which pages moved
	 * and by how much, and `Table.document` holds the pages as they were cut.
	 *
	 * It moves rows, so it is an option: the default reading is unchanged.
	 */
	sideBySide?: boolean;
}

const withFigureEdges = (rows: Row[], cut: number[]): number[] =>
	[...cut, ...boundariesFromFigureEdges(rows, cut)].sort((a, b) => a - b);

/**
 * Rows and cells out of a file, with no configuration at all.
 *
 * This is the shortest thing that works, and it is deliberately not the only
 * thing on offer: when the rows have to be trusted - when something downstream
 * acts on them - `findRowAnomalies`, `validate` and `readDocument` are what turn
 * a reading into one that checks itself.
 */
export async function readTable(file: File, options: TableOptions = {}): Promise<Table> {
	const document = await openDocument(file, options);
	// Read once, off the whole document, because that is what settles it: five
	// characters do not say whether `1,234` is a thousand or a fraction, and a
	// page that never writes a decimal borrows the answer from the rest.
	const mark = decimalMarkOf(document.text);
	const pages: string[][][] = [];
	const findings: Finding[] = [];
	const boundaries: number[][] = [];
	const columnsPerPage: number[] = [];
	const weldedPages: string[][][] = [];
	const partedPages: boolean[][] = [];

	const cutPages = document.pages.map((page) =>
		options.sideBySide ? unfolded(page) : { page, unfolding: null }
	);
	for (const { page } of cutPages) {
		/*
		 * The recurring cut, not the page's own: a page carries a letterhead, an
		 * address and a footer, and the spread of x over all of it invents columns
		 * the table never had. Measured by the page's own ruler - points on a page,
		 * characters in a paste, the field's index in a delimited file.
		 */
		const recurring = boundariesFromRecurrence(
			page.rows,
			undefined,
			gapFor(page.unit),
			options.rightEdges ?? true
		);
		const cut = options.figureEdges ? withFigureEdges(page.rows, recurring) : recurring;
		const welded = cellsOf(
			page,
			cut,
			options.measuredSpaces ?? false,
			options.pairedParentheses ?? false
		);
		const { cells, parted } = options.numberEdges
			? partedByFigures(welded)
			: { cells: welded, parted: [] };
		// Kept for `sure` under `numberEdges`: a reference to the rows, no copy.
		weldedPages.push(welded);
		partedPages.push(parted);
		boundaries.push(cut);
		pages.push(cells);
		findings.push(...complainAbout(page, cells, cut, mark));
		if (page.rows.length > 0) columnsPerPage.push(columnCount(cells));
	}

	findings.push(...pagesOutOfStep(columnsPerPage));
	// One list, two shapes: the sentences are derived from the findings rather
	// than written twice, so a message can never say one thing and a code another.
	const table: Table = {
		rows: pages.flat(),
		pages,
		warnings: findings.map((finding) => finding.message),
		findings,
		boundaries,
		document: options.sideBySide
			? { ...document, pages: cutPages.map(({ page }) => page) }
			: document
	};
	if (options.sideBySide) table.sideBySide = cutPages.map(({ unfolding }) => unfolding);
	if (options.confidence && !options.numberEdges) table.confidence = cellConfidence(table);
	const wasUnfolded = cutPages.map(({ unfolding }) => unfolding !== null);
	vouch(
		table,
		options,
		options.numberEdges ? { weldedPages, parted: partedPages, unfolded: wasUnfolded } : null
	);
	return table;
}

/** The pages before `numberEdges` parted their cells, which columns it parted, and which pages `sideBySide` unfolded. */
interface SplitPages {
	weldedPages: string[][][];
	parted: boolean[][];
	unfolded: boolean[];
}

/** What `sums`, `proportions` and `sure` asked for, written into the table. */
function vouch(table: Table, options: TableOptions, split: SplitPages | null): void {
	const { pages } = table;
	const sums = options.sums || options.proportions ? provenSums(pages) : null;
	const summed = sums ? provenCells(pages, sums) : null;
	if (sums && summed) {
		table.sums = sums;
		table.proven = summed;
	}
	if (options.sure) {
		const sure = sureOf(table, summed, options, split);
		// A percentage is as sure as the amount it is a share of, whoever vouched for that one.
		table.sure = options.proportions ? withProportions(sure, provenProportions(pages, sure)) : sure;
	}
	if (options.proportions && summed) {
		table.proportions = provenProportions(pages, summed);
		table.proven = withProportions(summed, table.proportions);
	}
}

/**
 * `Table.sure` of a reading. `split` carries the pages as they were before
 * `numberEdges` parted their cells, and which ones `sideBySide` unfolded.
 */
function sureOf(
	table: Table,
	summed: boolean[][][] | null,
	options: TableOptions,
	split: SplitPages | null
): boolean[][][] {
	const { pages } = table;
	const proven = summed ?? provenCells(pages, provenSums(pages));
	const onNewCut = Boolean(options.figureEdges && options.pairedParentheses);
	if (split === null) return sureCells(table, proven, { onNewCut });
	const welded = split.weldedPages;
	// The models read `proven` as a trait of the cut they learned on: the sums of the pages before the split.
	return sureCellsAcrossSplit(
		{ ...table, pages: welded, proven: provenCells(welded, provenSums(welded)) },
		{ pages, proven, parted: split.parted, unfolded: split.unfolded },
		onNewCut
	);
}
