import { describe, expect, it } from 'vitest';
import type { Document, PositionedItem } from './document.js';
import { partedByFigures } from './figure-split.js';
import { addedConfidence, holdsTwoLines, sureCells, sureCellsAcrossSplit } from './sure.js';
import { readTable, type Finding } from './table.js';
import { pdfWithText } from './kit.js';
import type { PdfEngine } from './open.js';

/*
 * The second model, pinned to the reference it was measured with.
 *
 * Its weights were learned and judged outside this repository, by a bench that
 * computes the same traits from a reading. Every expected number below comes
 * from that reference, on the readings written here: a port that drifts from
 * it by one trait is a different model wearing the measured one's figures.
 */
interface Case {
	cut: number[];
	cells: string[][];
	proven: boolean[][];
	findings?: Finding[];
	expected: (number | null)[][];
}

/** One item per filled cell, a figure set flush right in its column: the layout the reference was given. */
const itemsOf = ({ cut, cells }: Case): PositionedItem[][] => {
	const edges = [10, ...cut, 500];
	return cells.map((row) =>
		row.flatMap((cell, c) => {
			if (cell.trim() === '') return [];
			const width = 5 * cell.length;
			const flushRight = Math.max(edges[c] + 1, edges[c + 1] - 6 - width);
			const x = /\d/.test(cell) && c > 0 ? flushRight : edges[c] + 2;
			return [{ text: cell, x, y: 0, width, height: 10 }];
		})
	);
};

const reading = (
	page: Case
): { pages: string[][][]; boundaries: number[][]; findings: Finding[]; document: Document } => {
	const rows = itemsOf(page);
	return {
		pages: [page.cells],
		boundaries: [page.cut],
		findings: page.findings ?? [],
		document: {
			pages: [
				{
					pageNumber: 1,
					width: 595,
					height: 842,
					items: rows.flat(),
					rows: rows.map((items) => ({ y: 0, items, text: '' })),
					columnBoundaries: []
				}
			],
			text: '',
			origin: 'pdf',
			name: 'table.pdf'
		}
	};
};

const ACCOUNTS: Case = {
	cut: [200, 260, 330, 400],
	cells: [
		['Revenue', '4', '12 345', '11 208', '2024'],
		['Cost of sales', '', '(8 120)', '(7 615)', '(1)'],
		['Gross margin', '', '4 225', '3 593', '05'],
		['Staff costs 2', '5.3', '453', '988', '3 (1 200'],
		['Other income', '20', ', 21 7', '312 4', '1 2'],
		['Total', '', '16 570', '14 801', '12,5 %']
	],
	proven: [
		[false, false, true, true, false],
		[false, false, true, true, false],
		[false, false, true, true, false],
		[false, false, false, false, false],
		[false, false, false, false, false],
		[false, false, false, false, false]
	],
	expected: [
		[null, 0.996303218600805, 0.8789960044787536, 0.9947810346118957, 0.9224686894955398],
		[null, null, 0.9498930301990993, 0.9989188989614347, 0.935587796522354],
		[null, null, 0.8872156385611664, 0.9973986362574213, 0.03966165020799328],
		[
			0.0003758124788654227, 0.9960126701932872, 0.5364303831485251, 0.9681159784731531,
			0.00046028572547573976
		],
		[
			null,
			0.0009862046401777347,
			0.0043619580487693765,
			0.007722992085260838,
			0.004383136056520742
		],
		[null, null, 0.8433709634093972, 0.9962041016524933, 0.9853633254476197]
	]
};

const SINGLE: Case = {
	cut: [200],
	cells: [['Net income', '1 234']],
	proven: [[false, false]],
	expected: [[null, 0.9999025326675093]]
};

const RAGGED: Case = {
	cut: [200, 300],
	cells: [
		['Assets', '100 200', '300'],
		['Note 12', '7'],
		['Equity', '(45', '600)']
	],
	proven: [
		[false, false, false],
		[false, false],
		[false, false, false]
	],
	expected: [
		[null, 0.9852827476386897, 0.9627596458938968],
		[0.0004536666965475611, 0.9868216315339509],
		[null, 0.006595154120100477, 0.0069982470158355126]
	]
};

const WIDE: Case = {
	cut: [200, 240, 380],
	cells: [
		['Revenue', '4', '12 345', '11 208'],
		['Cost of sales', '', '(8 120)', '(7 615)'],
		['Gross margin', '5', '4 225', '3 593'],
		['Total', '', '16 570', '14 801']
	],
	proven: [
		[false, false, false, true],
		[false, false, false, true],
		[false, false, false, true],
		[false, false, false, true]
	],
	findings: [
		{ code: 'blank-page', message: 'b', page: 1 },
		{ code: 'blank-page', message: 'b', page: 1 },
		{ code: 'pages-disagree', message: 'd' },
		{ code: 'thin-column', message: 't', page: 1, column: 2 }
	],
	expected: [
		[null, 0.9984551530583999, 0.9971057819515181, 0.9993642958686138],
		[null, null, 0.9988037030164708, 0.9998587113757155],
		[null, 0.9976951277602569, 0.9969660318685066, 0.9993335273946032],
		[null, null, 0.994587299714593, 0.999358344366717]
	]
};

/** Twelve decimals: the reference and the port add the same terms in another order. */
const rounded = (rows: (number | null)[][]): (number | null)[][] =>
	rows.map((row) => row.map((value) => (value === null ? null : Number(value.toFixed(12)))));

const scored = (page: Case): (number | null)[][] =>
	rounded(addedConfidence(reading(page), [page.proven])[0]);

describe('addedConfidence', () => {
	it('scores a page of accounts as the reference does, cut values and notes included', () => {
		expect(scored(ACCOUNTS)).toEqual(rounded(ACCOUNTS.expected));
	});

	it('scores a figure that has no neighbour in its column', () => {
		expect(scored(SINGLE)).toEqual(rounded(SINGLE.expected));
	});

	it('scores rows of unequal length', () => {
		expect(scored(RAGGED)).toEqual(rounded(RAGGED.expected));
	});

	it('scores a wide column under findings', () => {
		expect(scored(WIDE)).toEqual(rounded(WIDE.expected));
	});
});

describe('sureCells', () => {
	it('adds the cell the frozen model left, on the new cut only', () => {
		const onNewCut = sureCells(reading(WIDE), [WIDE.proven], { onNewCut: true });
		const onDefaultCut = sureCells(reading(WIDE), [WIDE.proven], { onNewCut: false });
		// "(8 120)": the frozen model stays under its threshold, the second one serves it.
		expect(onNewCut[0][1]).toEqual([false, false, true, true]);
		expect(onDefaultCut[0][1]).toEqual([false, false, false, true]);
		expect(onNewCut[0][0]).toEqual([false, true, true, true]);
	});

	it('leaves a cell no model serves and no sum proves', () => {
		const [sure] = sureCells(reading(ACCOUNTS), [ACCOUNTS.proven], {
			onNewCut: true
		});
		expect(sure[0]).toEqual([false, true, true, true, true]);
		expect(sure[4]).toEqual([false, true, false, false, false]);
	});
});

/** Two portfolio tables printed side by side: each row read carries a line of both. */
const SIDE_BY_SIDE: Case = {
	cut: [200, 240, 300, 340, 440],
	cells: [
		[
			'240.000,00 ABC ARBITRAGE',
			'EUR',
			'1.243.200,00',
			'0,74',
			'450.000,00 TESMEC SPA',
			'194.625,00'
		],
		[
			'115.000,00 ALANTRA PARTNERS',
			'EUR',
			'1.167.250,00',
			'0,69',
			'23.000,00 WASHTEC AG',
			'890.100,00'
		],
		['Total', '', '2.410.450,00', '1,43', '', '1.084.725,00']
	],
	proven: [
		[false, false, true, true, false, true],
		[false, false, true, true, false, true],
		[false, false, true, true, false, true]
	],
	expected: []
};

describe('holdsTwoLines', () => {
	it('sees a column that sets an amount against a label, row after row', () => {
		expect(holdsTwoLines(SIDE_BY_SIDE.cells)).toBe(true);
		expect(
			holdsTwoLines([
				['9 000 AIRTAC INTERNATIONAL', 'TWD'],
				['(62 895) FPT CORP', 'VND']
			])
		).toBe(true);
		expect(
			holdsTwoLines([
				['951\u2019471 NESTLE SA-REG', 'CHF'],
				["12'300 ROCHE HOLDING", 'CHF']
			])
		).toBe(true);
		expect(
			holdsTwoLines([
				['9,000,000.00 ALIBABA GROUP 0% 25', 'USD'],
				['1.50 Legrand', 'EUR']
			])
		).toBe(true);
	});

	it('lets one sentence open on a figure', () => {
		expect(
			holdsTwoLines([
				['Capital', '47 651 459 actions au 31 decembre'],
				['Reserves', '1 200']
			])
		).toBe(false);
	});

	it('counts by column, not by page', () => {
		expect(
			holdsTwoLines([
				['1 000 euros', '', '12'],
				['', '2 229 millions', '14']
			])
		).toBe(false);
	});

	it('reads a date, a year, a note or a count as no amount', () => {
		expect(
			holdsTwoLines([
				['31 December 2024', '2024 restated'],
				['1 January 2024', '2023 restated'],
				['12 months ended', '5 years'],
				['Note 12 Trade receivables', '250 shares']
			])
		).toBe(false);
	});
});

describe('sureCells on a page whose rows hold two lines', () => {
	it('vouches for no cell, proven or served', () => {
		const [sure] = sureCells(reading(SIDE_BY_SIDE), [SIDE_BY_SIDE.proven], {
			onNewCut: true
		});
		expect(sure.flat()).toEqual(new Array(18).fill(false));
	});

	it('leaves the other pages of the reading as they were', () => {
		const both = reading(WIDE);
		const glued = reading(SIDE_BY_SIDE);
		both.pages.push(glued.pages[0]);
		both.boundaries.push(glued.boundaries[0]);
		both.document.pages.push(glued.document.pages[0]);
		const alone = sureCells(reading(WIDE), [WIDE.proven], { onNewCut: true });
		const sure = sureCells(both, [WIDE.proven, SIDE_BY_SIDE.proven], {
			onNewCut: true
		});
		expect(sure[0]).toEqual(alone[0]);
		expect(sure[1].flat().some(Boolean)).toBe(false);
	});
});

const KEPT = [false, false, false, true, true, false, false, true];
const NONE = new Array<boolean>(8).fill(false);
/** A page as `numberEdges` leaves it, with the columns it parted. */
const asSplit = (cells: string[][]) => {
	const { cells: parted, parted: columns } = partedByFigures(cells);
	return { pages: [parted], parted: [columns] };
};
/** The page of SIDE_BY_SIDE as `numberEdges` leaves it: columns 0 and 4 parted in two. */
const splitPage = (unfolded: boolean, proven: boolean[]) => ({
	...asSplit(SIDE_BY_SIDE.cells),
	proven: [[proven, proven, proven]],
	unfolded: [unfolded]
});
const gluedPage = () => ({ ...reading(SIDE_BY_SIDE), proven: [SIDE_BY_SIDE.proven] });

describe('sureCellsAcrossSplit', () => {
	it('keeps the answer of a reading the split left whole', () => {
		const welded = { ...reading(WIDE), proven: [WIDE.proven] };
		const split = {
			pages: welded.pages,
			proven: [WIDE.proven],
			parted: welded.pages.map((page) => page[0].map(() => false)),
			unfolded: [false]
		};
		expect(sureCellsAcrossSplit(welded, split, true)).toEqual(
			sureCells(reading(WIDE), [WIDE.proven], { onNewCut: true })
		);
	});

	it('keeps to the sums found after the split on a page that was not unfolded', () => {
		expect(sureCellsAcrossSplit(gluedPage(), splitPage(false, NONE), true)).toEqual([
			[NONE, NONE, NONE]
		]);
		expect(sureCellsAcrossSplit(gluedPage(), splitPage(false, KEPT), true)).toEqual([
			[KEPT, KEPT, KEPT]
		]);
	});

	it('carries what vouched before the split onto an unfolded page, never onto a half of a split cell', () => {
		expect(sureCellsAcrossSplit(gluedPage(), splitPage(true, NONE), true)).toEqual([
			[KEPT, KEPT, KEPT]
		]);
	});

	it('lays a short row out like the split, which fills every row to the widest', () => {
		const short: Case = {
			...SIDE_BY_SIDE,
			cells: [...SIDE_BY_SIDE.cells.slice(0, 2), ['Total', '', '2.410.450,00']],
			proven: [...SIDE_BY_SIDE.proven.slice(0, 2), [false, false, true]]
		};
		const split = {
			...asSplit(short.cells),
			proven: [[NONE, NONE, NONE]],
			unfolded: [true]
		};
		const [sure] = sureCellsAcrossSplit({ ...reading(short), proven: [short.proven] }, split, true);
		expect(sure[2]).toEqual([false, false, false, true, false, false, false, false]);
	});

	it('finds a parted column whose rows are a bare figure but for two', () => {
		const mixed: Case = {
			cut: [200, 300],
			cells: [
				['240.000,00 ABC ARBITRAGE', '1.243.200,00', '0,74'],
				['115.000,00 ALANTRA PARTNERS', '1.167.250,00', '0,69'],
				['355.000,00', '2.410.450,00', '1,43']
			],
			proven: [
				[false, true, true],
				[false, true, true],
				[false, true, true]
			],
			expected: []
		};
		const { pages, parted } = asSplit(mixed.cells);
		expect(pages[0][2]).toEqual(['355.000,00', '', '2.410.450,00', '1,43']);
		expect(parted).toEqual([[true, false, false]]);
		const none = [false, false, false, false];
		const split = { pages, proven: [[none, none, none]], parted, unfolded: [true] };
		const [sure] = sureCellsAcrossSplit({ ...reading(mixed), proven: [mixed.proven] }, split, true);
		expect(sure).toEqual(new Array(3).fill([false, false, true, true]));
	});

	it('lets only a sum vouch for a quantity whose name was handed to the next column', () => {
		const handed: Case = {
			cut: [200, 300],
			cells: [['950 000 BORDURIE 3,650% 16-24/09/2031', '', '188 113']],
			proven: [[true, false, true]],
			expected: []
		};
		const pages = [[['950 000', 'BORDURIE 3,650% 16-24/09/2031', '188 113']]];
		const welded = { ...reading(handed), proven: [handed.proven] };
		const none = {
			pages,
			proven: [[[false, false, false]]],
			parted: [[false, false, false]],
			unfolded: [true]
		};
		expect(sureCellsAcrossSplit(welded, none, true)).toEqual([[[false, false, true]]]);
		const summed = { ...none, proven: [[[true, false, false]]] };
		expect(sureCellsAcrossSplit(welded, summed, true)).toEqual([[[true, false, true]]]);
	});

	it('follows the columns the split parted, not the text, when one column hands its names over and another parts', () => {
		const both: Case = {
			cut: [200, 300, 400],
			cells: [['950 000 BORDURIE 3,650% 16-24/09/2031', '', '12 ACME SA', '188 113']],
			proven: [[false, false, false, true]],
			expected: []
		};
		const pages = [[['950 000', 'BORDURIE 3,650% 16-24/09/2031', '12', 'ACME SA', '188 113']]];
		const welded = { ...reading(both), proven: [both.proven] };
		const split = {
			pages,
			proven: [[[false, false, false, false, false]]],
			parted: [[false, false, true, false]],
			unfolded: [true]
		};
		expect(sureCellsAcrossSplit(welded, split, true)).toEqual([
			[[false, false, false, false, true]]
		]);
	});

	it('stays silent on an unfolded page that still sets an amount against a label after the split', () => {
		const still = splitPage(true, NONE);
		still.pages[0][0][2] = '1.243.200,00 TESMEC SPA';
		still.pages[0][1][2] = '1.167.250,00 WASHTEC AG';
		expect(sureCellsAcrossSplit(gluedPage(), still, true)).toEqual([[NONE, NONE, NONE]]);
	});

	it('vouches for a half of a split cell that a sum proves', () => {
		const first = [true, ...NONE.slice(1)];
		const [sure] = sureCellsAcrossSplit(gluedPage(), splitPage(true, first), true);
		expect(sure[0]).toEqual([true, ...KEPT.slice(1)]);
	});
});

const at = (word: string, x: number, y: number) => ({ word, x, y });
/** A balance whose last row is the sum of the three above it, in both columns. */
const balance = (): File =>
	new File(
		[
			pdfWithText([
				at('Goodwill', 50, 700),
				at('1200', 330, 700),
				at('1100', 430, 700),
				at('Property', 50, 680),
				at('3400', 330, 680),
				at('3250', 430, 680),
				at('Inventories', 50, 660),
				at('560', 335, 660),
				at('610', 435, 660),
				at('Total', 50, 640),
				at('5160', 330, 640),
				at('4960', 430, 640)
			])
		],
		'table.pdf',
		{ type: 'application/pdf' }
	);

describe('readTable with sure', () => {
	it('lays the sure cells out like the pages, and moves no cell', async () => {
		const file = balance();
		const plain = await readTable(file);
		const table = await readTable(file, { sure: true });
		expect(table.pages).toEqual(plain.pages);
		expect(table.sure?.map((rows) => rows.map((cells) => cells.length))).toEqual(
			table.pages.map((rows) => rows.map((cells) => cells.length))
		);
		expect(table.sums).toBeUndefined();
		expect(table.confidence).toBeUndefined();
		expect(table.sure?.flat(2).some(Boolean)).toBe(true);
	});

	it('agrees with the sums and the confidence asked for beside it', async () => {
		const file = balance();
		const options = { figureEdges: true, pairedParentheses: true };
		const table = await readTable(file, { ...options, sure: true, sums: true, confidence: true });
		const proven = table.proven?.flat(2) ?? [];
		const sure = table.sure?.flat(2) ?? [];
		expect(proven.some(Boolean)).toBe(true);
		proven.forEach((held, at) => {
			if (held) expect(sure[at]).toBe(true);
		});
	});

	it('answers under numberEdges as it does without it, where no column is split', async () => {
		const file = balance();
		const options = { figureEdges: true, pairedParentheses: true, sure: true };
		const table = await readTable(file, { ...options, numberEdges: true });
		expect(table.sure).toEqual((await readTable(file, options)).sure);
	});
});

describe('three columns of whole numbers in one item', () => {
	it('are a figure to the model, and no cell is sure of them', async () => {
		const rows = [
			'18 454 303 755 481 365',
			'80 278 859 825 531 328',
			'471 383 281 807 405 739',
			'220 130 961 177 991 620',
			'975 837 221 044 789 337',
			'609 817 194 789 148 725'
		];
		const engine = {
			getDocument: () => ({
				destroy: () => Promise.resolve(),
				promise: Promise.resolve({
					numPages: 1,
					getPage: () =>
						Promise.resolve({
							getViewport: () => ({ width: 595, height: 842 }),
							cleanup: () => undefined,
							getTextContent: () =>
								Promise.resolve({
									items: rows.flatMap((figures, r) => [
										{
											str: `Line ${r}`,
											transform: [9, 0, 0, 9, 50, 700 - 15 * r],
											width: 30,
											height: 9
										},
										{
											str: figures,
											transform: [9, 0, 0, 9, 200, 700 - 15 * r],
											width: 102,
											height: 9
										}
									])
								})
						})
				})
			})
		} as unknown as PdfEngine;
		const { rows: read, sure } = await readTable(new File(['%PDF-'], 'a.pdf'), {
			pdfjs: engine,
			sure: true
		});
		expect(read.map((row) => row[1])).toEqual(rows);
		expect(sure?.[0].map((row) => row[1])).not.toContain(true);
	});
});
