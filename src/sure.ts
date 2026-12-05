/*
 * Which figures of a reading can be acted on without a second look.
 *
 * Three things vouch for a cell, and `sureCells` is their union: a sum printed
 * on the page that holds exactly, the frozen confidence model at or above its
 * threshold, and a second model that only ADDS to the first.
 *
 * The second model exists because the frozen one learned on the default cut.
 * `figureEdges` and `pairedParentheses` give birth to cells it never saw: they
 * are read right and it does not serve them. This one learned on that cut, on
 * the cells the frozen model leaves and no sum proves, from what the frozen
 * model reads plus what the row, the column and the text of the two
 * neighbours show: a value the cut went through leaves a trace at the edge
 * ("20" then ", 21"), and a cell that is no amount has a shape ("(1)",
 * "2024"). It is a logistic regression again, frozen, with no model file.
 *
 * It was measured with both options on and claims nothing without them: under
 * any other cut it stays silent, and a sure cell is a proven or confident one.
 *
 * One page nothing vouches for: the one whose rows hold two lines. A report
 * that prints two tables side by side, the quantity set against the name,
 * reads as rows that each carry a line of both. Every figure there is read
 * right and sits in the wrong line, which no sum and no model sees.
 */

import {
	CONFIDENT_ABOVE,
	cellConfidence,
	cellTraits,
	confidenceFrom,
	count,
	countNumbers,
	isOneNumber,
	median,
	type Reading,
	type Traits,
	type Weights
} from './confidence.js';
import { rowToCells } from './layout.js';

/**
 * At or above this, the second model serves a cell the first one left.
 *
 * The lowest threshold at which what it adds was, out of fold on the tables it
 * learned on, at least as often right as what the frozen model serves alone.
 */
const ADDED_ABOVE = 0.9949202799800405;

/** What the second model reads of a cell beyond the traits of the frozen one. */
interface Around {
	recut: number;
	rowMerged: number;
	rowProven: number;
	rowFilledShare: number | null;
	columnMerged: number | null;
	columnOneNumber: number | null;
	columnProven: number | null;
	digitsGap: number | null;
	nextOpensOnPunctuation: number;
	previousEndsOpen: number;
	opensOnPunctuation: number;
	endsOpen: number;
	columnOpensOnPunctuation: number | null;
	smallInteger: number;
	columnSmallIntegers: number | null;
	bracketedNote: number;
	year: number;
	leadingZero: number;
	threeDigits: number;
	shortDecimal: number;
	splitThousands: number;
	previousEndsOnDigit: number;
	previousHasLetters: number;
	firstNumber: number;
	numbersAfter: number;
	columnEmpty: number | null;
	emptyRight: number;
	emptyLeft: number;
}

const INTERCEPT = 2.401803003780379;

/**
 * The frozen second model: per trait, the mean and spread it was standardised
 * with, its weight, and the weight of its absence where an absence was seen.
 *
 * Learned by `npm run banc-confiance-coupe` of the truecopydev/corpus bench,
 * arm `complement-texte`: the weights, the intercept and the threshold are
 * those of its result file of 2026-11-29 on truecopy 2.0.28. The same bench
 * reads `Table.sure` and counts the cells where it parts from its own
 * instrument: none.
 */
const MODEL: Weights<Traits & Around> = {
	items: [1.5175754564650354, 1.0739784771280494, -0.4332600055139868],
	gapMin: [13.945066446967639, 22.71286794169311, 2.9922861146855215, -1.3477228846365032],
	gapMax: [20.672420787592984, 27.328588521318128, 1.0236072404209304, -1.3477228846365032],
	gapMinShare: [-252261.71100510246, 3858379.9830674394, 0.14348545719956388, -1.3477228846365032],
	gapMaxShare: [-251852.8572957451, 3858410.6566833504, 0.14338414470824523, -1.3477228846365032],
	columnWidth: [114.87605857850134, 71.49388795544607, -0.6398309686252583],
	columnWidthShare: [1.8634090219721557, 1.3023550310897154, -0.014182783211574096],
	rightMargin: [14.582986651642944, 28.379992232645478, 0.6831419532026269],
	opensOnly: [0.0009936653831822133, 0.03150679311336403, 0.004973166303668954],
	closesOnly: [0.0014904980747733202, 0.03857818671558459, 0.01843857926896634],
	unbalanced: [0.0024841634579555335, 0.04977943742017708, 0.01743722951968471],
	numbers: [1.162961122841883, 0.49793948883997535, 0.1526344460019226],
	oneNumber: [0.8165445286299838, 0.38703948299160157, -4.343565985805159],
	alone: [0.0050925350888088436, 0.07118006164073211, -0.2944440157333769],
	rowRank: [0.5459690844444433, 0.2927933537162744, 0.17605455013937907],
	columnRank: [0.3604255082691852, 0.2545555260669848, 0.25285892574378277],
	firstColumn: [0.05365793069183952, 0.22534142354594486, 0.25663661747644223],
	lastColumn: [0.05241584896286176, 0.22286414637704915, -0.34174073713012926],
	heightShare: [0.9933145367511155, 0.0558955780057866, -0.12309392269987714],
	recut: [0.9356601664389517, 0.24535732998709286, 1.4060342642174246],
	findings: [2.2538815054030557, 1.5992431682161439, -0.04399843090139248],
	thinColumn: [0.11601043348652341, 0.3202374319294702, -0.12717001300421266],
	pagesDisagree: [0.7965470127934418, 0.4025666021955671, 0.05394149198734597],
	characters: [5.8787728232517695, 5.60370641263432, 0.24388806040241093],
	digits: [3.7882250652092906, 2.8622132658235664, 0.8874083126558263],
	star: [0.0008694572102844367, 0.029473738385955527, 0.19452060791360104],
	percent: [0.0007452490373866601, 0.027289075492929898, 0.06846031120491046],
	leadingNote: [0.08073531238355484, 0.2724281955265996, 0.23057384940745185],
	rowMerged: [0.29685753322568625, 0.7816132048755388, 0.02955108714143118],
	rowProven: [0.9647248788970314, 1.5738351665558472, 0.14438130678285366],
	rowFilledShare: [0.9162656885409816, 0.1485768811775886, 0.35181126537351964],
	columnMerged: [
		0.11612694503345093, 0.25188985640394357, -0.1204990146266668, -0.00931514247569721
	],
	columnOneNumber: [
		0.8067782309864079, 0.3211556544062004, -0.5068620541754157, -0.00931514247569721
	],
	columnProven: [
		0.10210779444239183, 0.22650274999810074, -0.4029339114966698, -0.00931514247569721
	],
	digitsGap: [1.1877783599685616, 1.8331135199353374, 0.2058006118228776, -0.00931514247569721],
	nextOpensOnPunctuation: [0.0009936653831822133, 0.03150679311336467, 0.37205859189455603],
	previousEndsOpen: [0.048316979257235125, 0.21443518548196644, 0.24596154582272134],
	opensOnPunctuation: [0.0008694572102844367, 0.02947373838595463, 0.027913783194390262],
	endsOpen: [0.014656564401937647, 0.12017383043686608, 0.33306527694932136],
	columnOpensOnPunctuation: [
		0.001027248662521384, 0.01575172647458201, 0.27450736305118345, -1.2311357740257167
	],
	smallInteger: [0.29039870823500186, 0.45394636080761075, 0.6692397805151253],
	columnSmallIntegers: [
		0.22050930173444758, 0.3364613887741476, -0.6533911930967365, -1.2311357740257167
	],
	bracketedNote: [0.028940504285181964, 0.16763934948842826, 0.8345519347341519],
	year: [0.024965842752453112, 0.15602099040869544, 0.6008042983549892],
	leadingZero: [0.0011178735560799901, 0.033415923072583315, 0.29084751374465595],
	threeDigits: [0.03130045957023972, 0.17412851805759924, 0.5066914833227764],
	shortDecimal: [0.16805365793069185, 0.37391392858090106, 0.35091355636718863],
	splitThousands: [0.0691839523040616, 0.25376669018537884, 0.14542528736356614],
	previousEndsOnDigit: [0.02682896534591976, 0.16158332823775104, -0.021721750032367364],
	previousHasLetters: [0.37659918022605887, 0.4845330098962216, 0.7049139005066627],
	firstNumber: [0.6088684635449012, 0.4880037475730683, -0.2869522886812583],
	numbersAfter: [3.1151409762762388, 2.530947791394865, 0.07637064325644231],
	columnEmpty: [
		0.49304161257079765, 0.26673921341912715, 0.15541872181042798, 0.004147260853287551
	],
	emptyRight: [0.22456837659918022, 0.41729776039514604, 0.4580020936404917],
	emptyLeft: [0.27400322941249533, 0.44601060490086575, 0.5384463554186463]
};

const HAS_DIGIT = /\d/;
/** A cell that opens on the rest of a value: a comma, a closing bracket, a percent sign. */
const OPENS_ON_PUNCTUATION = /^[,;.:)%\]/]/;
/** A cell that stops before its value ends: a comma, an opening bracket, a sign. */
const ENDS_OPEN = /[,;([/+\-\u2212\u2013]$/;
const SMALL_INTEGER = /^\d{1,2}$/;
const THREE_DIGITS = /^\d{3}$/;
const BRACKETED_NOTE = /^\(\s*\d{1,2}\s*\)$/;
const YEAR = /^(?:19|20)\d\d$/;
const LEADING_ZERO = /^0\d/;
const SHORT_DECIMAL = /^\d{1,2}[.,]\d{1,2}$/;
const OPENS_ON_GROUP = /^\d{3}\b/;
const GROUP_HEAD = /^\d{1,3}$/;
const HAS_LETTER = /[a-zA-Z\u00c0-\u024f]/;
const ENDS_ON_DIGIT = /\d$/;
const THREE_LETTERS = /[a-zA-Z\u00c0-\u024f]{3}/;

/**
 * A cell that opens on an amount and goes on with a label:
 * "951 471 AMERICAN WATER WORKS", "20.000,00 MIKRON HOLDING".
 */
const NUMBER_THEN_LABEL = /^\(?[+\-\u2212]?([\d\s.,'\u2019]*\d)\)?\s+[a-zA-Z\u00c0-\u024f]{3}/;
/**
 * A number written as an amount: thousands set apart, or two decimals and
 * more. Narrower than `GROUPED` of sums.ts and `GROUPED_FIGURE` of
 * confidence.ts on purpose, and not to be merged with them: "2024", "31" and
 * "12" open a date, a year or a note far more often than a line.
 */
const SET_APART = /^\d{1,3}(?:[\s.,'\u2019]\d{3})+(?:[.,]\d+)?$/;
const TWO_DECIMALS = /^\d+[.,]\d{2,}$/;

const opensOnAmount = (cell: string): boolean => {
	const number = NUMBER_THEN_LABEL.exec(cell)?.[1];
	return number !== undefined && (SET_APART.test(number) || TWO_DECIMALS.test(number));
};
/**
 * That many such cells in one column and the page is read as two lines a row.
 *
 * One is a sentence that happens to open on a figure. Two in the same column
 * is a layout: on the tables the second model learned on, the rule silences 4
 * pages out of 4 386 and 81 served cells out of 126 783.
 */
const GLUED_CELLS = 2;

/** Whether the rows of a page hold two lines each: an amount set against a label, down a column. */
export function holdsTwoLines(cells: string[][]): boolean {
	const glued = new Map<number, number>();
	for (const row of cells)
		row.forEach((cell, c) => {
			if (opensOnAmount(cell.trim())) glued.set(c, (glued.get(c) ?? 0) + 1);
		});
	return [...glued.values()].some((inColumn) => inColumn >= GLUED_CELLS);
}

const part = (some: number, of: number): number | null => (of ? some / of : null);
const share = (cells: string[], test: (cell: string) => boolean): number | null =>
	part(cells.filter(test).length, cells.length);
const digitsOf = (cell: string): number => count(cell, /\d/g);

/** What a figure shows its neighbours. */
interface Card {
	merged: boolean;
	one: boolean;
	proven: boolean;
	digits: number;
}

const isCard = (card: Card | null | undefined, at: number, but: number): card is Card =>
	Boolean(card) && at !== but;

/** What the row and the column of each figure of a page show, by `[row][cell]`. */
function neighbourhood(cells: string[][], proven: boolean[][]) {
	const cards = cells.map((row, r) =>
		row.map((cell, c): Card | null =>
			HAS_DIGIT.test(cell)
				? {
						merged: countNumbers(cell) >= 2,
						one: isOneNumber(cell),
						proven: proven[r][c],
						digits: digitsOf(cell)
					}
				: null
		)
	);
	const filled = cells.map((row) => row.filter((cell) => cell.trim() !== '').length);
	const fullest = Math.max(...filled);
	return (r: number, c: number, ownDigits: number) => {
		const inRow = cards[r].filter((other, at): other is Card => isCard(other, at, c));
		const inColumn = cards
			.map((row) => row[c])
			.filter((other, at): other is Card => isCard(other, at, r));
		const digits = median(inColumn.map((other) => other.digits));
		return {
			rowMerged: inRow.filter((other) => other.merged).length,
			rowProven: inRow.filter((other) => other.proven).length,
			rowFilledShare: part(filled[r], fullest),
			columnMerged: part(inColumn.filter((other) => other.merged).length, inColumn.length),
			columnOneNumber: part(inColumn.filter((other) => other.one).length, inColumn.length),
			columnProven: part(inColumn.filter((other) => other.proven).length, inColumn.length),
			digitsGap: digits === null ? null : Math.abs(ownDigits - digits)
		};
	};
}

/** What the text of a cell says of its shape, its neighbours set aside. */
const shapeOf = (text: string) => ({
	opensOnPunctuation: Number(OPENS_ON_PUNCTUATION.test(text)),
	endsOpen: Number(ENDS_OPEN.test(text)),
	smallInteger: Number(SMALL_INTEGER.test(text)),
	bracketedNote: Number(BRACKETED_NOTE.test(text)),
	year: Number(YEAR.test(text)),
	leadingZero: Number(LEADING_ZERO.test(text)),
	threeDigits: Number(THREE_DIGITS.test(text)),
	shortDecimal: Number(SHORT_DECIMAL.test(text))
});

/** What the two row neighbours show at the edge of a cell. */
const edgesOf = (text: string, left: string, right: string) => ({
	nextOpensOnPunctuation: Number(OPENS_ON_PUNCTUATION.test(right)),
	previousEndsOpen: Number(ENDS_OPEN.test(left)),
	splitThousands: Number(
		THREE_DIGITS.test(right) ||
			THREE_DIGITS.test(left) ||
			(OPENS_ON_GROUP.test(right) && GROUP_HEAD.test(text))
	),
	previousEndsOnDigit: Number(ENDS_ON_DIGIT.test(left) && HAS_LETTER.test(left)),
	previousHasLetters: Number(THREE_LETTERS.test(left)),
	emptyRight: Number(right === ''),
	emptyLeft: Number(left === '')
});

/** What the text of a figure, of its row and of its column shows, by `[row][cell]`. */
function wording(cells: string[][]) {
	const texts = cells.map((row) => row.map((cell) => cell.trim()));
	return (r: number, c: number) => {
		const row = texts[r];
		const column = texts.filter((_, at) => at !== r).map((other) => other[c] ?? '');
		const filled = column.filter((text) => text !== '');
		return {
			...shapeOf(row[c]),
			...edgesOf(row[c], row[c - 1] ?? '', row[c + 1] ?? ''),
			columnOpensOnPunctuation: share(filled, (text) => OPENS_ON_PUNCTUATION.test(text)),
			columnSmallIntegers: share(filled, (text) => SMALL_INTEGER.test(text)),
			columnEmpty: share(column, (text) => text === ''),
			firstNumber: Number(!row.slice(0, c).some((text) => HAS_DIGIT.test(text))),
			numbersAfter: row.slice(c + 1).filter((text) => HAS_DIGIT.test(text)).length
		};
	};
}

/**
 * The confidence of the second model for every cell of a reading, laid out
 * like `pages`. `null` exactly where the frozen model gives `null`.
 */
export function addedConfidence(reading: Reading, proven: boolean[][][]): (number | null)[][][] {
	const traits = cellTraits(reading);
	return reading.pages.map((cells, p) => {
		const around = neighbourhood(cells, proven[p]);
		const words = wording(cells);
		const page = reading.document.pages[p];
		return cells.map((row, r) => {
			const recut = rowToCells(page.rows[r], reading.boundaries[p]);
			return row.map((cell, c) => {
				const frozen = traits[p][r][c];
				if (!frozen) return null;
				return confidenceFrom(INTERCEPT, MODEL, {
					...frozen,
					recut: Number(recut[c] === cell),
					...around(r, c, digitsOf(cell)),
					...words(r, c)
				});
			});
		});
	});
}

/**
 * Which cells a reading can be acted on without a second look, laid out like
 * `pages`: proven by a sum, served by the frozen model, or, when `onNewCut`
 * says the reading was cut with `figureEdges` and `pairedParentheses`, served
 * by the second model.
 * A page whose rows hold two lines has no sure cell, whoever vouched for it.
 */
export function sureCells(
	reading: Reading,
	proven: boolean[][][],
	{ onNewCut }: { onNewCut: boolean }
): boolean[][][] {
	const vouched = served(reading, proven, onNewCut);
	return vouched.map((rows, p) =>
		holdsTwoLines(reading.pages[p]) ? rows.map((cells) => cells.map(() => false)) : rows
	);
}

/**
 * The same answer for a reading `numberEdges` split, laid out like its pages.
 *
 * The split parts a quantity from its name and touches nothing else, so a
 * cell it left whole keeps what the models say of it on the cut they read:
 * `welded`, the reading before the split. The two halves of a split cell are
 * cells no model learned on, and only a sum makes them sure.
 *
 * A page whose rows hold two lines stays silent, judged on the cells as cut.
 * One page is judged after the split instead: the one `sideBySide` unfolded,
 * where the amount set against a label is no longer a second table but the
 * quantity the split has just parted. A sum found after the split vouches as
 * it did before this existed, so this only ever adds a cell.
 */
export function sureCellsAcrossSplit(
	welded: Reading & { proven: boolean[][][] },
	split: { pages: string[][][]; proven: boolean[][][]; unfolded: boolean[] },
	onNewCut: boolean
): boolean[][][] {
	const models = served(welded, welded.proven, onNewCut);
	return split.pages.map((cells, p) => {
		const before = welded.pages[p];
		// Per column of the split page, the column it was before the split, or null for a half.
		const from = partedColumns(before, cells).flatMap((isParted, c) =>
			isParted ? [null, null] : [c]
		);
		const silent = holdsTwoLines(split.unfolded[p] ? cells : before);
		const sumsSilent = holdsTwoLines(cells);
		return cells.map((row, r) =>
			row.map((_, c) => {
				const origin = from[c];
				// A quantity whose name was handed to the next column is a cell no model read.
				const kept =
					origin !== null && (models[p][r][origin] ?? false) && before[r][origin] === row[c];
				return (split.proven[p][r][c] && !sumsSilent) || (kept && !silent);
			})
		);
	});
}

/**
 * Which columns of a page the split parted in two, read off the two layouts.
 *
 * Exact, not a guess. The split parts a column only where two rows or more
 * open on a figure and go on with a label, and on those rows the first half
 * is shorter than the cell it came from: a parted column never reads as
 * whole. A column left whole holds the same text on every row, so it never
 * reads as parted, and each column is found where the ones before it end.
 * When no column is parted the split returns the page as it was, and a
 * parted column widens it: equal widths are a page left alone.
 */
function partedColumns(before: string[][], after: string[][]): boolean[] {
	const columns = Math.max(0, ...before.map((row) => row.length));
	if (Math.max(0, ...after.map((row) => row.length)) === columns)
		return new Array<boolean>(columns).fill(false);
	const parted: boolean[] = [];
	let at = 0;
	for (let c = 0; c < columns; c++) {
		const whole = before.every((row, r) => (row[c] ?? '') === after[r][at]);
		parted.push(!whole);
		at += whole ? 1 : 2;
	}
	return parted;
}

/** The cells a sum proves or a model serves, laid out like `pages`. */
function served(reading: Reading, proven: boolean[][][], onNewCut: boolean): boolean[][][] {
	const frozen = cellConfidence(reading);
	const added = onNewCut ? addedConfidence(reading, proven) : null;
	return proven.map((rows, p) =>
		rows.map((cells, r) =>
			cells.map(
				(held, c) =>
					held ||
					(frozen[p][r][c] ?? 0) >= CONFIDENT_ABOVE ||
					(added?.[p][r][c] ?? 0) >= ADDED_ABOVE
			)
		)
	);
}
