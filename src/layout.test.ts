import { describe, expect, it } from 'vitest';
import {
	boundariesFromAnchors,
	boundariesFromRecurrence,
	cellsOf,
	columnAt,
	columnBoundaries,
	documentFrom,
	documentFromText,
	pageFrom,
	placeOf,
	placesOf,
	rowToCells,
	rowsFrom,
	splitLeadingFigures
} from './layout.js';
import type { PositionedItem } from './document.js';

const item = (text: string, x: number, y: number, width = text.length * 5): PositionedItem => ({
	text,
	x,
	y,
	width
});

describe('leading figures', () => {
	const holdings = [
		['Services financiers', '', ''],
		['240.000,00 ABC ARBITRAGE', 'EUR', '1.243.200,00'],
		['1.600.000,00 ABG SUNDAL COLLIER HOLDING', 'NOK', '1.005.524,37'],
		['115.000,00 ALANTRA PARTNERS SA', 'EUR', '1.167.250,00'],
		['3 710 818 ALS LTD', 'AUD', '46 392 835'],
		['', '', '17.780.855,42']
	];

	it('splits the column where a figure opens the cell one space before a word', () => {
		expect(splitLeadingFigures(holdings)).toEqual([
			['', 'Services financiers', '', ''],
			['240.000,00', 'ABC ARBITRAGE', 'EUR', '1.243.200,00'],
			['1.600.000,00', 'ABG SUNDAL COLLIER HOLDING', 'NOK', '1.005.524,37'],
			['115.000,00', 'ALANTRA PARTNERS SA', 'EUR', '1.167.250,00'],
			['3 710 818', 'ALS LTD', 'AUD', '46 392 835'],
			['', '', '', '17.780.855,42']
		]);
	});

	it('leaves a column alone when the pattern does not recur', () => {
		const prose = [
			['12 apples were counted', '1'],
			['the rest of the text', '2'],
			['and more of it', '3'],
			['and the last line', '4'],
			['and one past that', '5'],
			['and the end', '6'],
			['and the end again', '7'],
			['and still the end', '8'],
			['and the very end', '9'],
			['and nothing after', '10'],
			['and nothing at all', '11'],
			['and that is it', '12'],
			['so it ends here', '13'],
			['the last one', '14']
		];
		expect(splitLeadingFigures(prose)).toEqual(prose);
	});

	it('keeps a ragged row rectangular, and a token that is not a number out of the pattern', () => {
		const cells = [
			['240.000,00 ABC', 'a'],
			['575.000,00 NEKKAR', 'b'],
			['1..2 NOT A NUMBER'],
			['36.000,00 TECHNOTRANS SE']
		];
		expect(splitLeadingFigures(cells)).toEqual([
			['240.000,00', 'ABC', 'a'],
			['575.000,00', 'NEKKAR', 'b'],
			['', '1..2 NOT A NUMBER', ''],
			['36.000,00', 'TECHNOTRANS SE', '']
		]);
	});

	it('keeps a number in groups whole, and a lone number on the figure side', () => {
		const cells = [
			['1 358 522', 'a'],
			['240.000,00 ABC', 'b'],
			['575.000,00 NEKKAR', 'c']
		];
		expect(splitLeadingFigures(cells)).toEqual([
			['1 358 522', '', 'a'],
			['240.000,00', 'ABC', 'b'],
			['575.000,00', 'NEKKAR', 'c']
		]);
	});
	it('splits on a doubled, no-break or thin space as on a plain one', () => {
		const cells = [
			['240 ABC'],
			['240\u00A0ABC'],
			['240\u202FABC'],
			['240  ABC'],
			['240\u00A0000,00\u00A0ABC']
		];
		expect(splitLeadingFigures(cells)).toEqual([
			['240', 'ABC'],
			['240', 'ABC'],
			['240', 'ABC'],
			['240', 'ABC'],
			['240\u00A0000,00', 'ABC']
		]);
	});

	it('keeps a quantity followed by an all-number reference whole, on the label side', () => {
		const cells = [['240 ABC'], ['575 NEKKAR'], ['240 1234']];
		expect(splitLeadingFigures(cells)).toEqual([
			['240', 'ABC'],
			['575', 'NEKKAR'],
			['', '240 1234']
		]);
	});

	const foldedNames = [
		['Obligations', '', ''],
		['2 000 000 ALDERNE 3,625% 25-03/09/2032', 'EUR', '1 989 400'],
		['NORDHAVN FINANCE 2,625% 25-', '', ''],
		['1 500 000', 'EUR', '1 489 100'],
		['05/11/2029', '', ''],
		['BANQUE COOPERATIVE DU LITTORAL', '', ''],
		['5 000 000', 'EUR', '4 343 300'],
		['OUEST 0,625% 20-21/02/2031', '', ''],
		['6 000 000 VALMORE 2,100% 22-07/04/2032', 'EUR', '5 501 300'],
		['COMPAGNIE DES VERRIERES', '', ''],
		['3 000 000', 'EUR', '3 031 600'],
		['3,250% 24-09/08/2029', '', ''],
		['HOLDING DES QUAIS 3,375% 25-', '', ''],
		['8 500 000', 'EUR', '8 568 900'],
		['21/04/2029', '', ''],
		['9 700 000 TERRANE SE 3,125% 25-25/09/2031', 'EUR', '9 570 900']
	];

	it('splits a column whose names fold over three lines, the quantity alone on the middle one', () => {
		const cells = splitLeadingFigures(foldedNames);
		expect(cells[1]).toEqual(['2 000 000', 'ALDERNE 3,625% 25-03/09/2032', 'EUR', '1 989 400']);
		expect(cells[2]).toEqual(['', 'NORDHAVN FINANCE 2,625% 25-', '', '']);
		expect(cells[3]).toEqual(['1 500 000', '', 'EUR', '1 489 100']);
		expect(cells[4]).toEqual(['', '05/11/2029', '', '']);
	});

	it('asks for three cells that open on a figure and carry on with a name', () => {
		const twoNamed = foldedNames.slice(0, -1);
		expect(splitLeadingFigures(twoNamed)).toEqual(twoNamed);
	});

	it('counts a bare quantity whose folded name sits in the next column', () => {
		const cells = [
			['2 050 000', 'REPUBLIQUE DE SYLDAVIE 5,125% 24-', 'USD'],
			['', '18/09/2034', ''],
			['1 245 000', 'REPUBLIQUE DE SYLDAVIE 5,500% 23-', 'USD'],
			['', '04/04/2053', ''],
			['2 430 000', 'REPUBLIQUE DE SYLDAVIE 5,500% 24-', 'USD'],
			['', '18/03/2054', ''],
			['2 350 000', 'REPUBLIQUE DE SYLDAVIE 5,750% 22-', 'USD'],
			['', '16/11/2032', ''],
			['1 500 000 BORDURIE 3,000% 20-14/02/2031', '', 'USD'],
			['1 800 000 BORDURIE 3,000% 22-27/02/2027', '', 'USD'],
			['2 050 000 BORDURIE 3,625% 22-27/03/2032', '', 'USD']
		];
		expect(splitLeadingFigures(cells)[8]).toEqual([
			'1 500 000',
			'BORDURIE 3,000% 20-14/02/2031',
			'',
			'USD'
		]);
	});

	/** Ten folded holdings the cut already reads in two columns, then three printed on one line. */
	const namesNextDoor = [
		...Array.from({ length: 10 }, (_, i) => [
			['', `REPUBLIQUE DE SYLDAVIE ${String(i)},125% 24-`, '', ''],
			[`${String(i + 1)} 050 000`, '', 'USD', `${String(i + 1)} 989 400`],
			['', `18/09/203${String(i)}`, '', '']
		]).flat(),
		['1 500 000 BORDURIE 3,000% 20-14/02/2031', '', 'USD', '1 489 100'],
		['1 800 000 BORDURIE 3,000% 22-27/02/2027', '', 'USD', '1 790 200'],
		['2 050 000 BORDURIE 3,625% 22-27/03/2032', '', 'USD', '2 043 300']
	];

	it('hands a name to the names column next door, and adds no column', () => {
		const cells = splitLeadingFigures(namesNextDoor);
		expect(cells[30]).toEqual(['1 500 000', 'BORDURIE 3,000% 20-14/02/2031', 'USD', '1 489 100']);
		expect(cells[32]).toEqual(['2 050 000', 'BORDURIE 3,625% 22-27/03/2032', 'USD', '2 043 300']);
		expect(cells.slice(0, 30)).toEqual(namesNextDoor.slice(0, 30));
	});

	it('hands nothing over when a name already stands beside one of the quantities', () => {
		const taken = namesNextDoor.map((row, r) =>
			r === 31 ? [row[0], 'voir note', row[2], row[3]] : row
		);
		expect(splitLeadingFigures(taken)).toEqual(taken);
	});

	it('hands nothing over for two holdings on one line', () => {
		const two = namesNextDoor.slice(0, -1);
		expect(splitLeadingFigures(two)).toEqual(two);
	});

	it('leaves note references among bare note numbers alone', () => {
		const notes = [
			['Ventas', '24 y 30', '1 200'],
			['Aprovisionamientos', '24', '900'],
			['Gastos de personal', '24 y 27', '300'],
			['Amortizaciones', '9', '120'],
			['Otros gastos', '24 y 25', '80'],
			['Resultado financiero', '26', '15'],
			['Impuestos', '22', '40'],
			['Resultado', '7 et 19', '45'],
			...Array.from({ length: 8 }, (_, i) => [`Linea ${String(i)}`, String(10 + i), '5'])
		];
		expect(splitLeadingFigures(notes)).toEqual(notes);
	});

	it('leaves two dated headings over a column of amounts alone', () => {
		const amounts = [
			['', '31 décembre'],
			['', '2024 retraité'],
			['Produits', '1 200'],
			['Charges', '900'],
			['Résultat', '300'],
			['Impôts', '40'],
			['Net', '260']
		];
		expect(splitLeadingFigures(amounts)).toEqual(amounts);
	});

	it('leaves two street numbers in a column of names alone', () => {
		const names = [
			['12 rue Victor Hugo'],
			['14 avenue Pasteur'],
			...Array.from({ length: 12 }, (_, i) => [`Name number ${String(i)}`])
		];
		expect(splitLeadingFigures(names)).toEqual(names);
	});

	it('reads a signed quantity, a name opening on digits and a name in parentheses', () => {
		const cells = [
			['240.000,00 ABC ARBITRAGE'],
			['-240 ABC'],
			['+12,00 DEF'],
			['240 3M'],
			['240 (ABC)'],
			['1 358 (522)']
		];
		expect(splitLeadingFigures(cells)).toEqual([
			['240.000,00', 'ABC ARBITRAGE'],
			['-240', 'ABC'],
			['+12,00', 'DEF'],
			['240', '3M'],
			['240', '(ABC)'],
			['', '1 358 (522)']
		]);
	});
});

describe('columns', () => {
	it('finds no boundary on an empty page', () => {
		expect(columnBoundaries([])).toEqual([]);
		expect(columnBoundaries([item('   ', 10, 10)])).toEqual([]);
	});

	it('opens a column where the spread of x leaves a gap', () => {
		expect(columnBoundaries([item('a', 50, 700), item('b', 52, 680), item('c', 300, 700)])).toEqual(
			[176]
		);
	});

	it('cuts halfway between anchors the caller already trusts', () => {
		// A header row gives the x of each label; the cut goes between them.
		expect(boundariesFromAnchors([50, 150, 300])).toEqual([100, 225]);
		// Out of order, because a header row is read left to right on the page and
		// not always in the order the engine hands the items over.
		expect(boundariesFromAnchors([300, 50, 150])).toEqual([100, 225]);
	});

	it('cuts nowhere when there is nothing to cut between', () => {
		expect(boundariesFromAnchors([])).toEqual([]);
		expect(boundariesFromAnchors([120])).toEqual([]);
	});

	it('cuts a whole page into cells', () => {
		const page = pageFrom(1, 595, 842, [
			item('2018', 50, 700),
			item('worked', 150, 700),
			item('2019', 50, 680),
			item('worked', 150, 680)
		]);
		expect(cellsOf(page)).toEqual([
			['2018', 'worked'],
			['2019', 'worked']
		]);
	});

	it("cuts against the reader's own boundaries when it has some", () => {
		const page = pageFrom(1, 595, 842, [item('2018', 50, 700), item('worked', 150, 700)]);
		// One boundary opens two columns, and it sits past everything on the page:
		// the whole row lands in the first, and the second is empty rather than
		// absent - a cell a reader asked for exists, even when nothing fell in it.
		expect(cellsOf(page, [900])).toEqual([['2018 worked', '']]);
	});

	it('places an x in its column', () => {
		expect(columnAt(10, [100, 200])).toBe(0);
		expect(columnAt(150, [100, 200])).toBe(1);
		expect(columnAt(900, [100, 200])).toBe(2);
	});
});

describe('rows', () => {
	it('groups by baseline, top of the page first', () => {
		const rows = rowsFrom([item('lower', 50, 600), item('upper', 50, 700)], []);
		expect(rows.map((row) => row.text)).toEqual(['upper', 'lower']);
	});

	it('tolerates the slight drift of one printed row', () => {
		expect(rowsFrom([item('A', 50, 700), item('B', 200, 701.4)], [])).toHaveLength(1);
	});

	it('drops the blank items a PDF sows between cells', () => {
		const page = pageFrom(1, 595, 842, [
			item('2019', 50, 700),
			item('  ', 120, 700),
			item('4', 400, 700)
		]);
		expect(page.rows[0].text).toBe('2019\t4');
	});

	it('separates two columns, and does not separate two halves of one cell', () => {
		// The two opposite traps, held together. "2013" and "0 trim." are two
		// columns whose items happen to touch on this row; "28" and "500" are one
		// amount cut in two.
		const page = pageFrom(1, 595, 842, [
			item('2013', 50, 700, 20),
			item('0 trim.', 70, 700, 30),
			item('28', 300, 700, 10),
			item('500', 311, 700, 15),
			item('2014', 50, 680, 20),
			item('4 trim.', 120, 680, 30),
			item('27', 300, 680, 10),
			item('800', 311, 680, 15)
		]);
		expect(page.rows.map((row) => row.text)).toEqual([
			'2013\t0 trim.\t28500',
			'2014\t4 trim.\t27800'
		]);
	});

	it('does not cut between two groups of a thousand', () => {
		// The same trap a fraction of a point wide, which is where a PDF really
		// sets it: "1 358 522" drawn as three items, 0.4 point apart. The rows
		// agree on the right edge of "358" and nothing is printed across it, so
		// only the gutter test can refuse the cut - and it can only refuse it if
		// its window opens at the cut itself.
		const page = pageFrom(1, 595, 842, [
			item('Paris', 50, 700, 30),
			item('1', 300, 700, 5),
			item('358', 305.4, 700, 14),
			item('522', 319.8, 700, 14),
			item('Lyon', 50, 680, 25),
			item('2', 300, 680, 5),
			item('417', 305.4, 680, 14),
			item('468', 319.8, 680, 14)
		]);
		expect(boundariesFromRecurrence(page.rows).filter((at) => at > 300 && at < 334)).toEqual([]);
		expect(page.rows[0].text).toBe('Paris' + '\t' + '1358522');
	});

	/*
	 * An engine hands a cell over as several items, and nothing in them says
	 * which were printed apart. A filing prints "1 207 773 393" as five items:
	 * the thousands separators are real gaps, the break inside "207" is not.
	 * One space between all of them reads "1 2 07 773 393", a number no reader
	 * can parse and no check can catch - every digit is there, in order.
	 */
	it('spaces a cell as the page printed it, when asked', () => {
		const chiffres = [
			item('1', 187.1, 700, 6.72),
			item('2', 197.6, 700, 6.72),
			item('07', 204.3, 700, 13.32),
			item('773', 221.3, 700, 20.03),
			item('393', 245, 700, 20.16)
		];
		const page = pageFrom(1, 595, 842, chiffres);
		expect(rowToCells(page.rows[0], [], true)).toEqual(['1 207 773 393']);
		// Off, the reading does not move: the knob exists so a consumer adopts
		// it when its own bench is green, not the day it upgrades.
		expect(rowToCells(page.rows[0], [], false)).toEqual(['1 2 07 773 393']);
	});

	it('keeps a word space that the page really printed', () => {
		const page = pageFrom(1, 595, 842, [
			item('de droits de', 453.2, 700, 66.71),
			item('vote', 523.4, 700, 24.47)
		]);
		expect(rowToCells(page.rows[0], [], true)).toEqual(['de droits de vote']);
	});

	/*
	 * A row with no geometry has no gaps to measure: a paste, a CSV, an OCR
	 * line handed over whole. One space is the only thing left to say, and the
	 * knob must not turn it into none.
	 */
	it('spaces items one apart when there is nothing to measure', () => {
		const page = pageFrom(1, 595, 842, [item('deux', 50, 700, 0), item('mots', 50, 700, 0)]);
		expect(rowToCells(page.rows[0], [], true)).toEqual(['deux mots']);
	});

	/*
	 * An accounts table hangs the ")" of a negative past the flush-right edge of
	 * its figures, so the ")" starts after its column ends and the cut hands it
	 * to the next one. The geometry is the shape a browser prints: "(" and ")"
	 * are items of their own, touching the figure.
	 */
	const negatives = () =>
		pageFrom(1, 595, 842, [
			item('Operating costs', 40, 700, 70),
			item('(', 300, 700, 4),
			item('1,234', 304, 700, 30),
			item(')', 334, 700, 4),
			item('(', 350, 700, 4),
			item('5,678', 354, 700, 30),
			item(')', 384, 700, 4)
		]).rows[0];

	it('keeps a hanging closing parenthesis with the figure it closes, when asked', () => {
		expect(rowToCells(negatives(), [150, 320], false, true)).toEqual([
			'Operating costs',
			'( 1,234 )',
			'( 5,678 )'
		]);
		// Off, the reading does not move: a consumer adopts the knob when its
		// own bench is green.
		expect(rowToCells(negatives(), [150, 320])).toEqual([
			'Operating costs',
			'( 1,234',
			') ( 5,678 )'
		]);
	});

	it('leaves a parenthesis that closes nothing, or is printed apart, where it falls', () => {
		// The cell on the left has no parenthesis open - a stray ")" opening it
		// does not count as one: the hanging ")" is not its own.
		const closesNothing = pageFrom(1, 595, 842, [
			item(')', 296, 700, 4),
			item('1,234', 304, 700, 30),
			item(')', 334, 700, 4)
		]).rows[0];
		expect(rowToCells(closesNothing, [320], false, true)).toEqual([') 1,234', ')']);
		// A parenthesis the cell already closed is not left open either.
		const closed = pageFrom(1, 595, 842, [item('(1,234)', 300, 700, 34), item(')', 334, 700, 4)])
			.rows[0];
		expect(rowToCells(closed, [320], false, true)).toEqual(['(1,234)', ')']);
		// A space clear of the figure: the page printed it apart.
		const apart = pageFrom(1, 595, 842, [
			item('(', 300, 700, 4),
			item('1,234', 304, 700, 30),
			item(')', 340, 700, 4)
		]).rows[0];
		expect(rowToCells(apart, [320], false, true)).toEqual(['( 1,234', ')']);
		// More than a bracket: a note mark is text, not a hanging bracket.
		const note = pageFrom(1, 595, 842, [
			item('(', 300, 700, 4),
			item('1,234', 304, 700, 30),
			item(') a', 334, 700, 12)
		]).rows[0];
		expect(rowToCells(note, [320], false, true)).toEqual(['( 1,234', ') a']);
	});

	it('cuts a row against boundaries it is given', () => {
		const page = pageFrom(1, 595, 842, [item('2019', 50, 700), item('4', 400, 700)]);
		expect(rowToCells(page.rows[0], [200])).toEqual(['2019', '4']);
	});

	it('assembles a document from its pages', () => {
		const page = pageFrom(1, 595, 842, [item('one row', 50, 700)]);
		expect(documentFrom([page], 'pdf', 'x.pdf')).toMatchObject({
			text: 'one row',
			origin: 'pdf'
		});
	});

	it('makes a document of plain text: one page, one row per line', () => {
		const document = documentFromText('a\nb', 'paste.txt');
		// A paste was never paginated. One page per line would announce
		// "19 page(s)" of a nineteen-line file and make every per-page count
		// meaningless.
		expect(document.pages).toHaveLength(1);
		expect(document.pages[0].rows.map((row) => row.text)).toEqual(['a', 'b']);
	});

	it('does not make a row out of a blank line', () => {
		// Kept, they would count in every denominator and drag a column's fill
		// rate under the threshold that says a cut invented it.
		const document = documentFromText('a\n\n   \nb\n', 'paste.txt');
		expect(document.pages[0].rows.map((row) => row.text)).toEqual(['a', 'b']);
	});

	it('orders the rows of a paste the way a page orders its own', () => {
		const document = documentFromText('first\nsecond', 'paste.txt');
		const [first, second] = document.pages[0].rows;
		expect(first.y).toBeGreaterThan(second.y);
	});

	it('cuts a pasted table by the character its columns start at', () => {
		/*
		 * The same engine that reads a page. A pasted table lines its columns up
		 * with spaces, so the character a field starts at is a left edge exactly
		 * as a PDF's x is - and the cut votes on the left edges that come back,
		 * whichever ruler measured them.
		 */
		const document = documentFromText(
			['2018   4 trimestres   28 500,00', '2019   4 trimestres   29 100,00'].join('\n'),
			'colle.txt'
		);
		const page = document.pages[0];
		expect(page.rows[0].items.map((item) => [item.text, item.x])).toEqual([
			['2018', 0],
			['4 trimestres', 7],
			['28 500,00', 22]
		]);
		expect(rowToCells(page.rows[0], page.columnBoundaries)).toEqual([
			'2018',
			'4 trimestres',
			'28 500,00'
		]);
	});

	it('keeps a single space inside a field', () => {
		// `28 500,00` and `VIR SEPA LOYER` are one value each. Splitting on any
		// whitespace would turn one amount into two numbers.
		const [row] = documentFromText('VIR SEPA LOYER  750,00', 'x.txt').pages[0].rows;
		expect(row.items.map((item) => item.text)).toEqual(['VIR SEPA LOYER', '750,00']);
	});

	it('treats a tab as a separator too', () => {
		const [row] = documentFromText('a\tb\tc', 'x.txt').pages[0].rows;
		expect(row.items.map((item) => item.text)).toEqual(['a', 'b', 'c']);
	});

	it('finds no column in a line that lines nothing up', () => {
		// Prose is one field. The row comes back whole, and the reading says so
		// rather than inventing a column.
		const document = documentFromText('a sentence, with commas, and no columns', 'x.txt');
		expect(document.pages[0].columnBoundaries).toEqual([]);
		expect(document.pages[0].rows[0].items).toHaveLength(1);
	});

	it('ignores the indentation a line starts with', () => {
		const [row] = documentFromText('    2018   4', 'x.txt').pages[0].rows;
		expect(row.items.map((item) => [item.text, item.x])).toEqual([
			['2018', 4],
			['4', 11]
		]);
	});

	describe('a file written with a delimiter', () => {
		const cells = (text: string) => {
			const page = documentFromText(text, 'x.csv').pages[0];
			return page.rows.map((row) => rowToCells(row, page.columnBoundaries));
		};

		it('cuts a CSV on the grid its delimiter implies', () => {
			// x is the field's index: a CSV lines nothing up, so the character a
			// field starts at says nothing about which column it is in.
			expect(cells('date,libelle,montant\n02/05/2026,CARTE AMAZON,12.40')).toEqual([
				['date', 'libelle', 'montant'],
				['02/05/2026', 'CARTE AMAZON', '12.40']
			]);
		});

		it('reads a semicolon and a pipe as well', () => {
			expect(cells('a;b\nc;d')).toEqual([
				['a', 'b'],
				['c', 'd']
			]);
			expect(cells('a|b\nc|d')).toEqual([
				['a', 'b'],
				['c', 'd']
			]);
		});

		it('leaves an empty field empty without losing the column', () => {
			expect(cells('a,b,c\n,b,c')).toEqual([
				['a', 'b', 'c'],
				['', 'b', 'c']
			]);
		});

		it('does not call an aligned paste a CSV because its amounts hold commas', () => {
			/*
			 * The trap this rule exists for. Every French amount holds a comma, so
			 * counting commas finds exactly one on every line of this paste - and
			 * cutting on it would turn 12,40 into two columns.
			 */
			expect(
				cells('02/05/2026   CARTE AMAZON     12,40\n03/05/2026   VIR SEPA         750,00')
			).toEqual([
				['02/05/2026', 'CARTE AMAZON', '12,40'],
				['03/05/2026', 'VIR SEPA', '750,00']
			]);
		});

		it('lets a tab override alignment, because a tab is never punctuation', () => {
			// Two spaces inside a field would have opened a column had this been
			// read as aligned. The tab says otherwise, and wins.
			expect(cells('a  b\tc\nd  e\tf')).toEqual([
				['a b', 'c'],
				['d e', 'f']
			]);
		});

		it('refuses to split a file that quotes its fields', () => {
			/*
			 * A quoted field may hold the delimiter itself, and splitting anyway
			 * shifts every column after it. Half-parsing a quoted CSV is the
			 * plausible-but-wrong reading this library exists to prevent.
			 */
			expect(cells('nom,note\n"Durand, Jean",12')).toEqual([['nom,note'], ['"Durand, Jean",12']]);
		});

		it('does not take one line for a pattern', () => {
			expect(cells('a,b,c')).toEqual([['a,b,c']]);
		});

		it.each([
			[
				'a header naming fewer columns',
				'item,price\na,1,234.50\nb,2,345.10\nc,3,456.20\nd,4,111.00\ne,5,222.00'
			],
			[
				'decimals under such a header',
				'label,amount\nRent,750,00\nPower,91,32\nTrain,68,00\nFood,12,40\nPhone,9,99'
			],
			['a name one space before its cents', 'RENT 750,00\nPOWER 91,32\nTRAIN 68,00']
		])('leaves whole the rows whose commas sit in the figures: %s', (_, text) => {
			const [page] = documentFromText(text, 'a.csv').pages;
			expect(page.rows.map((row) => row.items.map((item) => item.text))).toEqual(
				text.split('\n').map((line) => [line])
			);
			expect(page.unit).toBe('characters');
		});

		it.each([
			['figures alone', '1,20\n3,45\n5,60'],
			['a header as wide as its rows', 'item,qty,price\na,1,234.50\nb,2,345.10'],
			[
				'a title over the header',
				'Statement, May\nday,label,amount\n1,Rent,750.00\n2,Power,91.32\n3,Train,68.00'
			],
			['a header over cents', 'flat,area\nFlat 12,45\nFlat 13,50']
		])('still cuts on the comma: %s', (_, text) => {
			expect(documentFromText(text, 'a.csv').pages[0].unit).toBe('index');
		});

		it('does not take a delimiter whose count changes from line to line', () => {
			// What makes a delimiter real is what makes a column real: it recurs,
			// the same number of times, line after line.
			expect(cells('a,b\nc,d,e\nf\ng,h,i,j')).toEqual([['a,b'], ['c,d,e'], ['f'], ['g,h,i,j']]);
		});
	});

	it('gives back a row that has no geometry rather than an empty cell', () => {
		/*
		 * Cut by x, a row with no positioned items would come back as one empty
		 * cell per line: not uncut - empty. That is a table of the right shape
		 * holding nothing, the one outcome this library exists to prevent.
		 */
		const row = { y: 0, items: [], text: 'date,libelle,montant' };
		expect(rowToCells(row, [])).toEqual(['date,libelle,montant']);
		// And the width contract holds: as many cells as the cut asks for.
		expect(rowToCells(row, [100, 200])).toEqual(['date,libelle,montant', '', '']);
	});
});

describe('where a reading came from', () => {
	/*
	 * A value that cannot be pointed at cannot be checked. Handed a list of
	 * figures, a person has to hunt through the document again; handed a place,
	 * they jump to it - and that difference is what makes a correction screen
	 * usable or abandoned.
	 */
	const page = pageFrom(1, 595, 842, [
		item('02/05/2026', 50, 700, 60),
		item('CARTE AMAZON', 150, 700, 90),
		item('12,40', 430, 700, 30),
		item('03/05/2026', 50, 680, 60),
		item('VIR LOYER', 150, 680, 70),
		item('750,00', 430, 680, 35)
	]);

	it('places a group of items from its leftmost edge to its rightmost', () => {
		expect(placeOf(page.rows[0].items, 1)).toEqual({ page: 1, x: 50, y: 700, width: 410 });
	});

	it('has no place for no items, rather than a rectangle of nothing', () => {
		expect(placeOf([], 1)).toBeNull();
	});

	it('lays places out exactly like the cells, so the two are read together', () => {
		const cells = cellsOf(page);
		const places = placesOf(page);
		expect(places).toHaveLength(cells.length);
		expect(places[0]).toHaveLength(cells[0].length);
		// cells[0][2] is the amount; places[0][2] is where to find it.
		expect(cells[0][2]).toBe('12,40');
		expect(places[0][2]).toEqual({ page: 1, x: 430, y: 700, width: 30 });
	});

	it('says null for a cell nothing fell into', () => {
		const sparse = pageFrom(1, 595, 842, [item('alone', 50, 700, 40), item('far', 430, 680, 20)]);
		const places = placesOf(sparse);
		// The second row has nothing in the first column, and no place for it.
		expect(places[1][0]).toBeNull();
		expect(places[1][1]).not.toBeNull();
	});

	it("cuts places against the reader's own boundaries, like the cells do", () => {
		expect(placesOf(page, [300])[0]).toHaveLength(2);
	});
});

describe('the cut that keeps what comes back', () => {
	/*
	 * The spread of x over a whole page counts the letterhead, the address block
	 * and every word inside a description. Measured on a real statement, that
	 * proposes twelve columns where the table has five.
	 *
	 * What separates a column from furniture needs no knowledge of the document:
	 * a real column's left edge recurs.
	 */
	const table = (lines: [string, string, string][], top = 700) =>
		lines.flatMap(([a, b, c], i) => [
			item(a, 50, top - i * 20, 40),
			item(b, 150, top - i * 20, 60),
			item(c, 400, top - i * 20, 30)
		]);

	const LINES: [string, string, string][] = [
		['02/05', 'AMAZON', '12,40'],
		['03/05', 'LOYER', '750,00'],
		['05/05', 'SNCF', '68,00'],
		['09/05', 'EDF', '91,32'],
		['12/05', 'SALAIRE', '2400,00'],
		['15/05', 'BOULANGER', '7,90']
	];

	it('keeps the three columns of a clean table', () => {
		const page = pageFrom(1, 595, 842, table(LINES));
		expect(boundariesFromRecurrence(page.rows)).toHaveLength(2);
	});

	it('drops a band that appears once in the middle of the table', () => {
		// A label that drifted into the gap between two columns. The page-wide
		// spread would make a column of it; recurrence will not.
		const page = pageFrom(1, 595, 842, [...table(LINES), item('note', 250, 620, 30)]);
		const spread = page.columnBoundaries;
		const recurring = boundariesFromRecurrence(page.rows);
		expect(spread.length).toBeGreaterThan(recurring.length);
		expect(recurring).toHaveLength(2);
	});

	it('keeps a band that appears once at the edge, because a rare column is real', () => {
		// One credit on a statement of debits lives to the right of everything and
		// is a column; a lone x in the middle is a label.
		const page = pageFrom(1, 595, 842, [...table(LINES), item('2400,00', 520, 620, 30)]);
		expect(boundariesFromRecurrence(page.rows)).toHaveLength(3);
	});

	it('cuts nothing out of nothing', () => {
		expect(boundariesFromRecurrence([])).toEqual([]);
		expect(boundariesFromRecurrence(pageFrom(1, 595, 842, []).rows)).toEqual([]);
	});

	/*
	 * A COLUMN OF FIGURES IS SET FLUSH RIGHT, and its left edge never recurs: it
	 * moves with the digit count. Two such columns fall into ONE band as soon as
	 * the widest value of the second reaches back towards the first, and nothing
	 * in the left edges tells them apart afterwards. Measured on page 27 of a
	 * real property schedule, 72 rows: the right edges of its five figure columns
	 * come back on 62 to 65 rows each while the left edges of the same columns
	 * scatter over seven bands, none reaching 31. A surface and a price landed in
	 * one cell on 126 of that document's 233 rows.
	 */
	const FIGURES: [string, number, string, number][] = [
		['167', 20, '2 076 683', 78],
		['93', 15, '580 000', 60],
		['1157', 20, '1 520 000', 45],
		['12', 12, '2 160 000', 35],
		['82', 12, '1 222 929', 30]
	];

	const welded = FIGURES.flatMap(([surface, large, prix, largePrix], i) => [
		item('LABEL', 50, 700 - i * 20, 60),
		item(surface, 400 - large, 700 - i * 20, large),
		item(prix, 480 - largePrix, 700 - i * 20, largePrix)
	]);

	it('splits two flush-right columns that one wide value welded together', () => {
		const page = pageFrom(1, 595, 842, welded);
		const cut = boundariesFromRecurrence(page.rows);
		const cells = page.rows.map((row) => rowToCells(row, cut));
		expect(cells[0]).toEqual(['LABEL', '167', '2 076 683']);
		expect(cells.every((row) => row.length === 3)).toBe(true);
	});

	it('keeps the wider cells when right edges are declined', () => {
		/*
		 * The same page, the cut a caller pinned. A reader that learned to split a
		 * shared cell itself relies on the two figures arriving together; declining
		 * right edges is the cut exactly as it was before they were read, bands and
		 * boundaries included, never a third behaviour.
		 */
		const page = pageFrom(1, 595, 842, welded);
		const cut = boundariesFromRecurrence(page.rows, undefined, undefined, false);
		const cells = page.rows.map((row) => rowToCells(row, cut));
		expect(cells[0]).toEqual(['LABEL', '167 2 076 683']);
		expect(cells.every((row) => row.length === 2)).toBe(true);
	});

	it('cuts where the rows agree, not where the header overhangs', () => {
		/*
		 * TWO FLUSH-RIGHT COLUMNS, AND A HEADER WORD WIDER THAN THE FIGURES IT
		 * NAMES. Measured on page 13 of a property schedule: the first column's
		 * figures all end at 502, its two header words end at 508 and 511, and the
		 * second column's widest value starts at 511. Taking the far end of the
		 * right-edge cluster puts the cut at 511, where the second column is
		 * already printing, and the four conditions then refuse it - so the two
		 * columns stayed welded and every row carried both surfaces in one cell.
		 */
		const larges = new Set([0, 1]);
		const page = pageFrom(1, 595, 842, [
			...Array.from({ length: 20 }, (_, i) => {
				const large = 5 + (i % 8);
				const largeTotale = larges.has(i) ? 24 : 12;
				return [
					item('LIBELLE', 60, 700 - i * 14, 80),
					item('240', 502 - large, 700 - i * 14, large),
					item('310', 535 - largeTotale, 700 - i * 14, largeTotale)
				];
			}).flat(),
			item('Surface', 482, 730, 26),
			item('habitation', 478, 716, 33)
		]);
		const cut = boundariesFromRecurrence(page.rows);
		expect(cut).toContain(502);
		const cells = page.rows.map((row) => rowToCells(row, cut));
		expect(cells.at(-1)).toEqual(['LIBELLE', '240', '310']);
	});

	it('stops walking down once no column ends there', () => {
		/*
		 * The walk down the cluster is not a search for any gutter: it stops as
		 * soon as too few rows end at the candidate. Here the only edge that comes
		 * back is refused - the second column starts right after it - and the one
		 * below it is a single row's word end. A cut needs a column on each side,
		 * and one row is not a column.
		 */
		const page = pageFrom(1, 595, 842, [
			...Array.from({ length: 10 }, (_, i) => [
				item('LIBELLE', 60, 700 - i * 20, 80),
				item('455', 455 - (10 + i), 700 - i * 20, 10 + i),
				item('500', 500 - (30 + i), 700 - i * 20, 30 + i)
			]).flat(),
			item('x', 437, 700, 8)
		]);
		expect(boundariesFromRecurrence(page.rows)).toEqual([248]);
	});

	it('splits nothing when the ends of a column do not recur', () => {
		// A column of text ends at a different x on every row. There is no edge
		// that comes back, so there is nothing to cut on - which is the whole
		// reason the left edge was read alone for so long.
		const largeurs = [10, 30, 50, 70, 90];
		const page = pageFrom(
			1,
			595,
			842,
			largeurs.flatMap((large, i) => [
				item('TEXTE', 380, 700 - i * 20, large),
				item('1 000', 500 - (30 + i * 10), 700 - i * 20, 30 + i * 10)
			])
		);
		// The one boundary left is the left edges' own, between the two columns.
		expect(boundariesFromRecurrence(page.rows)).toEqual([405]);
	});

	it('cuts nothing where a row prints across the cut', () => {
		// Three section lines span both figure columns, exactly as a sub-total
		// does. A gutter that three rows out of eight walk through is not a
		// gutter.
		const page = pageFrom(1, 595, 842, [
			...welded,
			...[0, 1, 2].map((i) => item('Sous-total du secteur', 380, 600 - i * 20, 70))
		]);
		// Only the boundary the left edges already gave, in front of the figures.
		expect(boundariesFromRecurrence(page.rows)).toEqual([215]);
	});

	it('cuts nothing in front of a lone value', () => {
		// One row carries a figure to the right of the column; the others carry
		// nothing there. A value is not a column, so there is nothing to bound.
		const page = pageFrom(1, 595, 842, [
			...[10, 12, 14, 16, 18, 20, 12, 14].map((large, i) =>
				item('167', 400 - large, 700 - i * 20, large)
			),
			item('2 076 683', 405, 620, 40)
		]);
		expect(boundariesFromRecurrence(page.rows)).toEqual([]);
	});

	it('cuts nothing between two words of the same run', () => {
		// Short words, one gap apart, so the whole run is a single band and their
		// ends recur exactly as a column of figures would. What tells the two
		// apart is what comes next: a column starts a gap further on, a word does
		// not.
		const mots = ['ABC', 'DEF', 'GHI', 'JKL'];
		const page = pageFrom(
			1,
			595,
			842,
			[0, 1, 2, 3, 4].flatMap((ligne) =>
				mots.map((mot, rang) => item(mot, 50 + rang * 18, 700 - ligne * 20, 15))
			)
		);
		expect(boundariesFromRecurrence(page.rows)).toEqual([]);
	});

	it('keeps everything when nothing recurs enough to judge by', () => {
		// Asked for a support no band can reach, it says so by keeping them all
		// rather than by returning an empty cut: "I cannot tell" is not "no
		// columns".
		const page = pageFrom(1, 595, 842, table(LINES));
		expect(boundariesFromRecurrence(page.rows, 2).length).toBeGreaterThan(0);
	});
});

/*
 * A raised ordinal used to become a row of its own, and rows come out top to
 * bottom, so it was emitted BEFORE the line it belongs to. Geometry measured on
 * an AMF filing: the line sits at y=619.8 with 16pt glyphs, the "er" at y=624.8
 * with 10.6pt ones, x increasing throughout.
 */
describe('superscripts', () => {
	const glyph = (
		text: string,
		x: number,
		y: number,
		height: number,
		width = text.length * 8
	): PositionedItem => ({ text, x, y, width, height });

	const ordinal = () => [
		glyph('Chiffre d’affaires du 1', 64.7, 619.8, 16),
		glyph('er', 208.4, 624.8, 10.6, 8),
		glyph('semestre 2026', 221, 619.8, 16)
	];

	it('reads a raised ordinal as its own row when not asked otherwise', () => {
		const rows = rowsFrom(ordinal(), []);
		expect(rows).toHaveLength(2);
		expect(rows[0].text).toBe('er');
	});

	it('folds the ordinal into the line it belongs to', () => {
		const rows = rowsFrom(ordinal(), [], true);
		expect(rows).toHaveLength(1);
		expect(rows[0].text).toBe('Chiffre d’affaires du 1er semestre 2026');
	});

	it('leaves a source without glyph geometry alone', () => {
		const flat = [item('Resultats du 1', 10, 100), item('er', 80, 103), item('semestre', 95, 100)];
		expect(rowsFrom(flat, [], true)).toHaveLength(rowsFrom(flat, [], false).length);
	});

	/* Height alone would swallow a footnote printed under the table. */
	it('does not fold a small line that sits outside its neighbour reach', () => {
		const rows = rowsFrom(
			[glyph('Total du tableau', 64, 619.8, 16), glyph('(1) note de bas', 400, 624.8, 8)],
			[],
			true
		);
		expect(rows).toHaveLength(2);
	});

	/* The rise alone would swallow the next line of a tightly-led paragraph. */
	it('does not fold a full-size line that merely sits close above', () => {
		const rows = rowsFrom(
			[glyph('Premiere ligne', 64, 624.8, 16), glyph('Seconde ligne', 64, 619.8, 16)],
			[],
			true
		);
		expect(rows).toHaveLength(2);
	});

	it('never folds downwards, so a line is not moved into its own footnote', () => {
		const rows = rowsFrom([glyph('La ligne', 64, 624.8, 16), glyph('e', 70, 619.8, 8)], [], true);
		expect(rows).toHaveLength(2);
	});

	/*
	 * The second shape, and it is a COLUMN defect rather than a row one: the "er"
	 * sits three points up, inside SAME_ROW_TOLERANCE, so it was in the row all
	 * along - and the cut put a boundary between "1" and it. Geometry measured on
	 * a Selectirente filing: the line ends at x=256.3 and the "er" starts at 256.5.
	 */
	it('spaces a superscript already in the row by the printed gap', () => {
		const items = [
			glyph('Chiffre d’affaires du 1', 159, 103.6, 10, 97.3),
			glyph('er', 256.5, 106.6, 6.5, 5.8),
			glyph('semestre 2026, le 13 juillet 2026', 265.9, 103.6, 10, 286.2)
		];
		const cut = columnBoundaries(items);
		expect(rowsFrom(items, cut).map((row) => row.text)).toEqual([
			'Chiffre d’affaires du 1	ersemestre 2026, le 13 juillet 2026'
		]);
		expect(rowsFrom(items, cut, true).map((row) => row.text)).toEqual([
			'Chiffre d’affaires du 1er semestre 2026, le 13 juillet 2026'
		]);
	});

	/* Too high to belong to the line: a header sitting above a small caption. */
	it('does not fold a small group that rises clear of the line', () => {
		const rows = rowsFrom(
			[glyph('note', 70, 640, 8), glyph('La ligne entiere', 64, 619.8, 16)],
			[],
			true
		);
		expect(rows).toHaveLength(2);
	});

	/* Within one row, a full-size item a hair above the baseline is not raised. */
	it('marks only the small glyphs of a row, not the merely uneven ones', () => {
		const items = [
			glyph('Montant', 40, 100, 10),
			glyph('exercice', 120, 102, 10),
			glyph('2', 200, 102.5, 6.5, 4)
		];
		const cut = columnBoundaries(items);
		const [ligne] = rowsFrom(items, cut, true);
		expect(ligne.text).toContain('Montant');
		expect(ligne.text).toContain('exercice');
	});

	/*
	 * A page can hand over geometry for some glyphs and not others - an engine
	 * reports no box for a substituted font. The row still has a baseline, and
	 * what carries no height is simply never taken for a superscript.
	 */
	it('reads a row whose geometry is only partly there', () => {
		const items = [
			glyph('Ligne', 40, 100, 10),
			item('sans', 90, 102, 5),
			glyph('fin', 120, 100, 10)
		];
		const cut = columnBoundaries(items);
		const [ligne] = rowsFrom(items, cut, true);
		expect(ligne.text).toContain('Ligne');
		expect(ligne.text).toContain('fin');
	});

	/* And the same mixture on the folding path, where the reach is measured. */
	it('folds against a line whose glyphs report different widths', () => {
		const rows = rowsFrom(
			[
				glyph('er', 100, 624.8, 6.5, 6),
				glyph('Le total du 1', 64, 619.8, 16, 200),
				glyph('.', 90, 619.8, 16, 2)
			],
			[],
			true
		);
		expect(rows).toHaveLength(1);
	});

	it('carries the option from the page down to its rows', () => {
		const page = pageFrom(1, 595, 842, ordinal(), true);
		expect(page.rows).toHaveLength(1);
		expect(documentFrom([page], 'pdf', 'depot.pdf').text).toBe(
			'Chiffre d’affaires du 1er semestre 2026'
		);
	});
});

/*
 * Geometry measured on a dividend release of 24 April 2026, 12 point glyphs:
 * the halves of "14,30" and of "2025" touch, and the word space is 3 points.
 */
describe('measuredText', () => {
	const piece = (text: string, x: number, width: number): PositionedItem => ({
		text,
		x,
		y: 400,
		width,
		height: 12
	});
	const line = () => [
		piece('l’exercice 20', 70.94, 62.15),
		piece('25', 133.1, 12),
		piece('le paiement d’un dividende de 1', 148.1, 154.28),
		piece('4,30 euros par action.', 302.45, 103.68)
	];
	const cut = [133, 302.4];

	it('leaves the tab inside the number when not asked otherwise', () => {
		expect(rowsFrom(line(), cut)[0].text).toBe(
			'l’exercice 20\t25le paiement d’un dividende de 1\t4,30 euros par action.'
		);
	});

	it('reads the number and the word space as printed', () => {
		expect(rowsFrom(line(), cut, false, true)[0].text).toBe(
			'l’exercice 2025 le paiement d’un dividende de 14,30 euros par action.'
		);
	});

	it('keeps the tab between two columns printed apart', () => {
		const row = [piece('Resultat', 70, 48), piece('14,30', 300, 27), piece('6,05', 400, 21)];
		expect(rowsFrom(row, [200, 350], false, true)[0].text).toBe('Resultat\t14,30\t6,05');
	});

	it('does not weld two figures printed one over the other', () => {
		const row = [piece('Page 3 / 26', 200, 44), piece('25', 234.4, 8)];
		expect(rowsFrom(row, [230], false, true)[0].text).toBe('Page 3 / 26\t25');
	});

	it('adds no second space where an item already carries one', () => {
		const row = [piece('le solde ', 70, 45), piece('de', 118, 11)];
		expect(rowsFrom(row, [], false, true)[0].text).toBe('le solde de');
	});

	it('answers by the column alone where nothing was measured', () => {
		const row = [piece('a', 0, 0), piece('b', 0, 0), piece('c', 50, 0)];
		expect(rowsFrom(row, [40], false, true)[0].text).toBe('ab\tc');
	});
});
