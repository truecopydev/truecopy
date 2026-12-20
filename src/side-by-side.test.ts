import { describe, expect, it } from 'vitest';
import type { PositionedItem, TextPage } from './document.js';
import { pageFrom } from './layout.js';
import { unfolded, unfoldingOf } from './side-by-side.js';
import { readTable } from './table.js';

const item = (text: string, x: number, y: number): PositionedItem => ({
	text,
	x,
	y,
	width: text.length * 5,
	height: 8
});

/** One line of an inventory: name, currency, value, weight, from `x` on. */
const line = (x: number, y: number, name: string, value: string, weight: string) => [
	item(name, x, y),
	item('USD', x + 150, y),
	item(value, x + 190, y),
	item(weight, x + 240, y)
];

const header = (x: number, y: number) => [
	item('Name', x + 10, y),
	item('Currency', x + 150, y),
	item('Value', x + 190, y),
	item('% NAV', x + 240, y)
];

const LEFT = [
	['680 541 AECOM', '55 239 451', '1,90'],
	['118 634 CHEMED CORP', '43 219 161', '1,49'],
	['380 805 CINTAS CORPORATION', '60 980 030', '2,10'],
	['315 501 ECOLAB INC', '70 522 647', '2,43']
];
const RIGHT = [
	['62 895 FPT CORP', '229 115', '0,97'],
	['9 000 AIRTAC GROUP', '266 441', '1,13'],
	['21 000 CHROMA ATE INC', '518 921', '2,20']
];

/** Two inventories side by side, 280 apart, the right one a few points off the left baselines. */
function twoTables(): TextPage {
	const items = [
		item('SOME FUND - Securities portfolio', 150, 800),
		...header(30, 760),
		...header(310, 760),
		...LEFT.flatMap(([name, value, weight], at) => line(30, 740 - 12 * at, name, value, weight)),
		...RIGHT.flatMap(([name, value, weight], at) => line(310, 741 - 12 * at, name, value, weight))
	];
	return pageFrom(1, 595, 842, items);
}

/** One table whose two groups of columns repeat their labels under a single label column. */
function oneTable(): TextPage {
	const labels = ['Goodwill', 'Software', 'Buildings', 'Equipment'];
	const items = [
		...[200, 330].flatMap((x) => [item('Gross', x, 760), item('Net', x + 60, 760)]),
		...labels.flatMap((label, at) => [
			item(label, 30, 740 - 12 * at),
			...[200, 260, 330, 390].map((x) => item(`${String(at + 1)}00`, x, 740 - 12 * at))
		])
	];
	return pageFrom(1, 595, 842, items);
}

const asFile = (page: TextPage): File =>
	new File(
		[page.rows.map((row) => row.items.map((cell) => cell.text).join('\t')).join('\n')],
		'page.tsv',
		{ type: 'text/tab-separated-values' }
	);

describe('two tables side by side', () => {
	it('finds the gutter between the two prints of the header', () => {
		const unfolding = unfoldingOf(twoTables());
		expect(unfolding?.shift.x).toBe(280);
		expect(unfolding?.split).toBeGreaterThan(30 + 240 + 25);
		expect(unfolding?.split).toBeLessThanOrEqual(310);
	});

	it('moves the right table under the left one, column over column', () => {
		const { page } = unfolded(twoTables());
		const names = page.rows.map((row) => row.items[0].text);
		const printed = [...LEFT.map(([name]) => name), 'Name', ...RIGHT.map(([name]) => name)];
		expect(names.slice(2)).toEqual(printed);
		for (const row of page.rows.slice(2)) expect(row.items).toHaveLength(4);
		expect(Math.max(...page.rows.flatMap((row) => row.items.map((cell) => cell.x)))).toBe(270);
	});

	it('parts before a right holding whose quantity is wider than any on the left', () => {
		const page = twoTables();
		const wide = line(305, 705, '1 162 895 FPT CORP', '229 115', '0,97');
		const summary = [item('Total net assets', 296, 693), item('100,00', 550, 693)];
		const wider = pageFrom(1, 595, 842, [...page.items, ...wide, ...summary]);
		expect(unfoldingOf(page)?.split).toBe(308);
		expect(unfoldingOf(wider)?.split).toBe(294);
		const moved = unfolded(wider).page.rows.map((row) => row.items[0].text);
		expect(moved.slice(-2)).toEqual(['1 162 895 FPT CORP', 'Total net assets']);
	});

	it('keeps on the left a mark printed after a weight, short of the right table', () => {
		const page = twoTables();
		const marked = pageFrom(1, 595, 842, [...page.items, item('*', 297, 740)]);
		expect(unfoldingOf(marked)?.split).toBe(308);
		const first = unfolded(marked).page.rows.find((row) => row.items[0].text === LEFT[0][0]);
		expect(first?.items.map((cell) => cell.text).at(-1)).toBe('*');
	});

	it('leaves one table with repeated column groups alone', () => {
		const page = oneTable();
		expect(unfoldingOf(page)).toBeNull();
		expect(unfolded(page).page).toBe(page);
	});

	it('leaves a page with no second table under the repeated header alone', () => {
		const page = pageFrom(1, 595, 842, [
			...header(30, 760),
			...header(310, 760),
			...LEFT.flatMap(([name, value, weight], at) => line(30, 740 - 12 * at, name, value, weight))
		]);
		expect(unfoldingOf(page)).toBeNull();
	});

	it('needs the labels of a header, not one word or one year said again', () => {
		const body = [
			...LEFT.flatMap(([name, value, weight], at) => line(30, 740 - 12 * at, name, value, weight)),
			...RIGHT.flatMap(([name, value, weight], at) => line(310, 740 - 12 * at, name, value, weight))
		];
		const repeated = (texts: string[]) =>
			[30, 310].flatMap((x) => texts.map((text, at) => item(text, x + 10 + 60 * at, 760)));
		for (const texts of [
			['2025', '2024', '2023'],
			['Reserves', 'Reserves', 'Reserves'],
			['Name', 'Value']
		])
			expect(unfoldingOf(pageFrom(1, 595, 842, [...repeated(texts), ...body]))).toBeNull();
	});

	it('needs the two prints of the header to be the same distance apart, label for label', () => {
		const page = twoTables();
		const skewed = page.items.map((cell) =>
			cell.y === 760 && cell.text === 'Value' && cell.x > 300 ? { ...cell, x: cell.x + 9 } : cell
		);
		expect(unfoldingOf(pageFrom(1, 595, 842, skewed))).toBeNull();
	});

	it('leaves a page whose rows open far right of where a second table would', () => {
		const page = pageFrom(1, 595, 842, [
			...header(30, 760),
			...header(310, 760),
			...LEFT.flatMap(([name, value, weight], at) => line(130, 740 - 12 * at, name, value, weight))
		]);
		expect(unfoldingOf(page)).toBeNull();
	});

	it('leaves a repeated header nothing is printed under alone', () => {
		expect(
			unfoldingOf(pageFrom(1, 595, 842, [...header(30, 760), ...header(310, 760)]))
		).toBeNull();
	});

	it('reads the unfolded page as one table, and says which page moved', async () => {
		const at = (line: string, column: number, text: string) => line.padEnd(column) + text;
		const half = (start: number, line: string, cells: string[]) =>
			[0, 30, 36, 50].reduce((out, column, k) => at(out, start + column, cells[k]), line);
		const HEAD = ['Name', 'Cur', 'Value', 'Weight'];
		const cells = ([name, value, weight]: string[]) => [name, 'USD', value, weight];
		const lines = [
			half(60, half(0, '', HEAD), HEAD),
			...LEFT.map((left, k) => {
				const line = half(0, '', cells(left));
				return RIGHT[k] ? half(60, line, cells(RIGHT[k])) : line;
			})
		];
		const file = new File([lines.join('\n')], 'page.txt', { type: 'text/plain' });
		const across = await readTable(file);
		expect(across.pages[0]).toHaveLength(5);
		const table = await readTable(file, { sideBySide: true });
		expect(table.sideBySide?.[0]).toMatchObject({ split: 58, shift: { x: 60 } });
		expect(table.pages[0]).toEqual([HEAD, ...LEFT.map(cells), HEAD, ...RIGHT.map(cells)]);
		expect(table.document.pages[0].rows).toHaveLength(9);
		expect(table.document.pages[0].rows[5].text).toBe('Name\tCur\tValue\tWeight');
	});

	it('parts a spreadsheet between two cells, and skips a row of separators', async () => {
		const lines = [
			'Nom;Valeur;Poids;Nom;Valeur;Poids',
			'AECOM;55 239 451;1,90;FPT;229 115;0,97',
			'CHEMED;43 219 161;1,49;AIRTAC;266 441;1,13',
			';;;;;',
			'CINTAS;60 980 030;2,10;CHROMA;518 921;2,20',
			'ECOLAB;70 522 647;2,43;;;'
		];
		const file = new File([lines.join('\n')], 'p.csv', { type: 'text/csv' });
		const table = await readTable(file, { sideBySide: true });
		expect(table.sideBySide?.[0]).toMatchObject({ split: 2.5, shift: { x: 3 } });
		expect(table.pages[0]).toEqual([
			['Nom', 'Valeur', 'Poids'],
			['AECOM', '55 239 451', '1,90'],
			['CHEMED', '43 219 161', '1,49'],
			['CINTAS', '60 980 030', '2,10'],
			['ECOLAB', '70 522 647', '2,43'],
			['Nom', 'Valeur', 'Poids'],
			['FPT', '229 115', '0,97'],
			['AIRTAC', '266 441', '1,13'],
			['CHROMA', '518 921', '2,20']
		]);
	});

	it('is off unless asked for', async () => {
		const file = asFile(oneTable());
		const plain = await readTable(file);
		expect(plain.sideBySide).toBeUndefined();
		const asked = await readTable(file, { sideBySide: true });
		expect(asked.sideBySide).toEqual([null]);
		expect(asked.pages).toEqual(plain.pages);
	});
});
