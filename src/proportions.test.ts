import { describe, expect, it } from 'vitest';
import { provenProportions, withProportions } from './proportions.js';
import { readTable } from './table.js';

/*
 * A percentage of the net assets is proven by the amount of its row once the
 * rows of the page agree on what the net assets are. The page below is the
 * shape of a fund inventory: quantity, name, value, share.
 */
const NET_ASSETS = 48_765_432;
const VALUES = [1_204_500, 987_654, 2_450_000, 310_775, 5_120_300, 76_420, 1_999_999];
const grouped = (n: number) => n.toLocaleString('en-US');
const rounded = (value: number) => ((100 * value) / NET_ASSETS).toFixed(2);
const cut = (value: number) => (Math.floor((10000 * value) / NET_ASSETS) / 100).toFixed(2);
const inventory = (share: (value: number) => string, values = VALUES): string[][] =>
	values.map((value, i) => [`${(i + 1) * 100}`, `HOLDING ${i}`, grouped(value), share(value)]);
/** Everything is held but the shares, as after the sums of a page. */
const amountsHeld = (rows: string[][]): boolean[][] => rows.map((row) => row.map((_, c) => c < 3));
const proportions = (rows: string[][], held = amountsHeld(rows)) =>
	provenProportions([rows], [held]);

describe('provenProportions', () => {
	it('proves the share of every row once the rows agree on the whole', () => {
		const [found, ...others] = proportions(inventory(rounded));
		expect(others).toEqual([]);
		expect(found).toMatchObject({ page: 0, column: 3, of: 2, rounding: 'nearest' });
		expect(found.rows).toEqual([0, 1, 2, 3, 4, 5, 6]);
		expect(found.whole[0]).toBeLessThanOrEqual(NET_ASSETS);
		expect(found.whole[1]).toBeGreaterThanOrEqual(NET_ASSETS);
	});

	it('reads shares that are cut after the second decimal, not rounded', () => {
		expect(proportions(inventory(cut))[0]).toMatchObject({
			rounding: 'down',
			rows: [0, 1, 2, 3, 4, 5, 6]
		});
	});

	it('proves nothing from rows that meet only on a rounding edge', () => {
		const rows = ['1.00', '1.00', '1.00', '1.01', '1.01'].map((share, i) => [
			`${(i + 1) * 100}`,
			`HOLDING ${i}`,
			'201,000',
			share
		]);
		expect(proportions(rows)).toEqual([]);
	});

	it('leaves out the one share a misread digit moved, and keeps the others', () => {
		const rows = inventory(rounded);
		rows[2][3] = '5.92';
		expect(proportions(rows)[0].rows).toEqual([0, 1, 3, 4, 5, 6]);
	});

	it('reads a percent sign after the share, and a decimal comma', () => {
		const rows = inventory((value) => `${rounded(value).replace('.', ',')} %`);
		expect(proportions(rows)[0].rows).toHaveLength(7);
	});

	it('proves nothing from an amount nothing vouches for', () => {
		const rows = inventory(rounded);
		expect(
			proportions(
				rows,
				rows.map((row) => row.map(() => false))
			)
		).toEqual([]);
		const held = amountsHeld(rows);
		held[1][2] = false;
		expect(proportions(rows, held)[0].rows).toEqual([0, 2, 3, 4, 5, 6]);
	});

	it('proves nothing under five rows that agree', () => {
		expect(proportions(inventory(rounded, VALUES.slice(0, 4)))).toEqual([]);
	});

	it('proves nothing on a page where more than one row in five disagrees', () => {
		const rows = inventory(rounded);
		rows[0][3] = '9.99';
		rows[1][3] = '8.88';
		expect(proportions(rows)).toEqual([]);
	});

	it('proves nothing from a share with one decimal, a share of zero or an amount under three digits', () => {
		expect(proportions(inventory((value) => ((100 * value) / NET_ASSETS).toFixed(1)))).toEqual([]);
		const rows = inventory(rounded, [...VALUES, 99, 1_000]);
		expect(rows[8][3]).toBe('0.00');
		expect(proportions(rows)[0].rows).toEqual([0, 1, 2, 3, 4, 5, 6]);
	});

	it('keeps the way of rounding more rows agree with', () => {
		// Ten shares cut after the second decimal: eight of them read as rounded too.
		const exact = [1.231, 2.402, 0.553, 3.104, 4.011, 0.872, 1.673, 2.224, 1.118, 0.337];
		const rows = exact.map((share, i) => [
			`${i}`,
			`HOLDING ${i}`,
			grouped(Math.round(share * 500_000)),
			(Math.floor(share * 100) / 100).toFixed(2)
		]);
		expect(proportions(rows)[0]).toMatchObject({ rounding: 'down', rows: [...exact.keys()] });
		// Every share a little over its second decimal: both ways hold, and rounding is tried first.
		const either = exact.map((share, i) => {
			const over = Math.floor(share * 100) / 100 + 0.002;
			return [`${i}`, `HOLDING ${i}`, grouped(Math.round(over * 500_000)), over.toFixed(2)];
		});
		expect(proportions(either)[0]).toMatchObject({ rounding: 'nearest', rows: [...exact.keys()] });
	});

	it('reads a page whose rows are not all as wide, and two rows that say the same', () => {
		const rows = [...inventory(rounded), ['Notes'], inventory(rounded)[0]];
		expect(proportions(rows)[0].rows).toEqual([0, 1, 2, 3, 4, 5, 6, 8]);
	});

	it('keeps the first of two columns of amounts that hold the shares alike', () => {
		const rows = inventory(rounded).map((row) => [row[2], ...row]);
		const held = rows.map((row) => row.map((_, c) => c < 4));
		expect(provenProportions([rows], [held]).map(({ column, of }) => [column, of])).toEqual([
			[4, 0]
		]);
	});

	it('does not take a column of prices for the amounts', () => {
		const rows = inventory(rounded).map((row, i) => [...row, `${(i + 3) * 7}.25`]);
		const held = rows.map((row) => row.map((_, c) => c !== 3));
		expect(provenProportions([rows], [held]).map(({ column, of }) => [column, of])).toEqual([
			[3, 2]
		]);
	});
});

describe('withProportions', () => {
	it('adds the proven shares to what was held and touches nothing else', () => {
		const rows = inventory(rounded);
		rows[2][3] = '5.92';
		const held = [amountsHeld(rows)];
		const cells = withProportions(held, provenProportions([rows], held));
		expect(cells[0].map((row) => row[3])).toEqual([true, true, false, true, true, true, true]);
		expect(cells[0].every((row) => row[0] && row[1] && row[2])).toBe(true);
		expect(held[0][0][3]).toBe(false);
	});
});

describe('readTable with proportions', () => {
	const total = VALUES.reduce((sum, value) => sum + value, 0);
	const text = [
		...VALUES.map((value, i) => `HOLDING ${i};${grouped(value)};${rounded(value)}`),
		`Total;${grouped(total)};${rounded(total)}`
	].join('\n');
	const file = () => new File([text], 'inventory.csv', { type: 'text/csv' });

	it('says nothing unless asked', async () => {
		const table = await readTable(file(), { sums: true, sure: true });
		expect(table.proportions).toBeUndefined();
		expect(table.proven?.some((rows) => rows.some((row) => row[2]))).toBe(false);
	});

	it('counts the shares a summed amount holds in proven and in sure', async () => {
		const plain = await readTable(file(), { sure: true });
		const table = await readTable(file(), { proportions: true, sure: true });
		expect(table.pages).toEqual(plain.pages);
		expect(table.sums).toEqual((await readTable(file(), { sums: true })).sums);
		expect(table.proportions).toHaveLength(1);
		expect(table.proportions?.[0]).toMatchObject({ column: 2, of: 1 });
		expect(table.proven?.[0].every((row) => row[1] && row[2])).toBe(true);
		expect(table.sure?.[0].every((row) => row[2])).toBe(true);
		const without = plain.sure?.[0].map((row) => row.slice(0, 2));
		expect(table.sure?.[0].map((row) => row.slice(0, 2))).toEqual(without);
	});

	it('leaves proven as the sums made it when only sums is asked, and adds to it with both', async () => {
		const sums = await readTable(file(), { sums: true });
		const both = await readTable(file(), { sums: true, proportions: true });
		expect(both.sums).toEqual(sums.sums);
		expect(sums.proven?.[0].some((row) => row[2])).toBe(false);
		expect(both.proven?.[0].every((row) => row[2])).toBe(true);
	});
});
