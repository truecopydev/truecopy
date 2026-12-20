/*
 * The split of a figure from the label printed after it, apart from the layout
 * so that which columns it parted can reach the table without becoming a name
 * of the public surface: `splitLeadingFigures` is what `truecopy/layout` offers.
 */
import { isOnlyNumber } from './notation.js';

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
	return partedByFigures(cells, minimumSupport).cells;
}

/**
 * `splitLeadingFigures`, with which of the columns it was given it parted in
 * two. Only the split knows: a column that handed its names to the next one
 * changes its text without parting, and read off the text it looks parted.
 */
export function partedByFigures(
	cells: string[][],
	minimumSupport = 0.15
): { cells: string[][]; parted: boolean[] } {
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
	const parted = Array.from({ length: columns }, (_, column) => split.has(column));
	if (split.size === 0 && handed.size === 0) return { cells, parted };
	const out = filledOut.map((texts) => {
		for (const column of handed) {
			const parts = leadingFigure(texts[column]);
			if (parts === null || !NAMED.test(parts.label)) continue;
			texts[column] = parts.figure;
			texts[column + 1] = parts.label;
		}
		return texts.flatMap((text, column) => (split.has(column) ? figureAndLabel(text) : [text]));
	});
	return { cells: out, parted };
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
