import { describe, expect, it } from 'vitest';
import {
	accentFree,
	decimalMarkOf,
	findNumbers,
	isOnlyNumber,
	numberToken,
	readDate,
	readDecimal,
	readLeadingDate,
	readNumber,
	wellGrouped,
	type Notation
} from './notation.js';

const FRENCH: Notation = {
	dateOrder: 'DMY',
	months: { janv: 0, fevr: 1, mars: 2, avr: 3, mai: 4, juin: 5 }
};
const AMERICAN: Notation = { dateOrder: 'MDY' };

describe('readNumber', () => {
	it('reads the two conventions', () => {
		expect(readNumber('1 234,56')).toBe(1234.56);
		expect(readNumber('1.234,56')).toBe(1234.56);
		expect(readNumber('1,234.56')).toBe(1234.56);
		expect(readNumber('12,00')).toBe(12);
	});

	it('does not take every dot for a thousands separator', () => {
		// Measured: every dot removed turned this into 2 780 050 - a hundred times
		// over, on a document where the figure is compared against a legal
		// threshold. Three digits behind is a group of thousands; one or two can
		// only be a decimal.
		expect(readNumber('27800.50')).toBe(27800.5);
		expect(readNumber('27.800')).toBe(27800);
		expect(readNumber('1.2')).toBe(1.2);
		expect(readNumber('1.234')).toBe(1234);
	});

	it('reads four digits behind a mark as decimals, because thousands come in threes', () => {
		// Measured on a share buyback filing, where the weighted average daily
		// price is printed to four, five or six decimals: `24,9000` came back as
		// two hundred and forty-nine thousand, and `159,9567` as one and a half
		// million. A thousands group is exactly three digits, so a run of four
		// behind the mark cannot be one, and neither can five or six. The rule this
		// file already stated one field over - "used once before anything but three
		// digits it is the decimal mark itself" - was written the other way round
		// here.
		expect(readNumber('24,9000')).toBe(24.9);
		expect(readNumber('77,482934')).toBe(77.482934);
		expect(readNumber('159,9567')).toBe(159.9567);
		expect(readNumber('17.0494')).toBe(17.0494);
		// Three digits behind stays a group of thousands: only the document can
		// say otherwise, which is what the `decimal` argument is for.
		expect(readNumber('27.800')).toBe(27800);
		expect(readNumber('27,800', ',')).toBe(27.8);
		// And a token carrying the mark twice is a date or a version, which does not
		// vote: read as a decimal, 31.12.2025 would come out as 3112.2025, which
		// looks far more like an amount than the 31122025 it gives. Measured on a
		// consumer's 404 431 tokens, that guard is what kept 1 154 dates still.
		expect(readNumber('31.12.2025')).toBe(31122025);
		expect(readNumber('01.01.2025')).toBe(1012025);
		// One or two digits behind still read as a decimal whatever the token
		// carries, which is what a version string has always done here.
		expect(readNumber('1.4.1')).toBe(14.1);
		// A mark with nothing behind it is a cell edge, not a decimal point: what
		// comes before it is the whole number.
		expect(readNumber('12,')).toBe(12);
	});

	it('does not read a lone zero in front of a mark as a group of thousands', () => {
		// Measured on a fidelity premium the document prints as `0,280 euro par
		// action`. Three digits behind the mark is exactly what a thousands group
		// looks like, so counting alone returned two hundred and eighty - a
		// thousandfold error that closes every arithmetic it enters. No group of
		// thousands begins with a zero, which settles it without counting.
		expect(readNumber('0,280')).toBe(0.28);
		expect(readNumber('0.280')).toBe(0.28);
		expect(readNumber('0,000000')).toBe(0);
		// And it changes nothing where the leading digits are not a lone zero.
		expect(readNumber('1,280')).toBe(1280);
		expect(readNumber('10,280')).toBe(10280);
	});

	it('takes the decimal mark the document settled, instead of counting', () => {
		// `1,234` is one thousand two hundred and thirty-four in Luxembourg and one
		// point two three four in Paris. Five characters do not decide that; the
		// document does.
		expect(readNumber('1,234', ',')).toBe(1.234);
		expect(readNumber('1,234', '.')).toBe(1234);
		expect(readNumber('48,275,477.16', '.')).toBe(48275477.16);
		expect(readNumber('3 775 881 779,64', ',')).toBe(3775881779.64);
	});

	it('reads all three ways a document writes a minus', () => {
		expect(readNumber('-12,00')).toBe(-12);
		expect(readNumber('12,00-')).toBe(-12);
		// The accounting negative. Read as a positive, it moves money the wrong way.
		expect(readNumber('(123,45)')).toBe(-123.45);
		expect(readNumber('+12,00')).toBe(12);
	});

	/*
	 * A PARENTHESIS THAT NEVER CLOSES OPENED A PHRASE, and the figure inside it
	 * is positive. `numberToken` takes the opening bracket so the accounting
	 * negative survives; left in the body when nothing closes it, it reached
	 * `parseFloat` as `(185.74`, which is NaN - so the number vanished, and a
	 * consumer read that as the document not carrying it at all.
	 */
	it('reads a figure whose bracket never closes, and keeps it positive', () => {
		expect(readNumber('(185,74')).toBe(185.74);
		expect(readNumber('(1 030,30')).toBe(1030.3);
	});

	/*
	 * BRACKETS ARE A SIGN ONLY ON A PAGE THAT USES THEM AS ONE. An address
	 * prints `(75016)` and a footnote `(1)`; read as accounting, both came out
	 * negative. The caller says which page it holds, and the default stays the
	 * accounting one so that no reading moves under an existing consumer.
	 */
	it('reads brackets as punctuation when the caller says the page uses them that way', () => {
		expect(readNumber('(75016)')).toBe(-75016);
		expect(readNumber('(75016)', null, 'sign')).toBe(-75016);
		expect(readNumber('(75016)', null, 'punctuation')).toBe(75016);
		expect(readNumber('(1)', undefined, 'punctuation')).toBe(1);
		expect(readNumber('(1 234,56)', ',', 'punctuation')).toBe(1234.56);
		// A minus is still a minus: only the brackets stop carrying a sign.
		expect(readNumber('(-12,00)', ',', 'punctuation')).toBe(-12);
		expect(readNumber('(12,00)-', ',', 'punctuation')).toBe(-12);
		expect(readNumber('(185,74', ',', 'punctuation')).toBe(185.74);
	});

	it('reads through what a typesetter puts inside a number', () => {
		expect(readNumber('1 234,56')).toBe(1234.56);
		expect(readNumber('1 234,56')).toBe(1234.56);
		expect(readNumber("1'234.56")).toBe(1234.56);
		expect(readNumber('1 234,56 €')).toBe(1234.56);
	});

	it('says null rather than guess', () => {
		expect(readNumber('')).toBeNull();
		expect(readNumber('   ')).toBeNull();
		expect(readNumber('no figure here')).toBeNull();
		expect(readNumber('-')).toBeNull();
	});

	it('refuses a run of digits too long to be a number', () => {
		// A damaged extraction glues digits together until they stop being a
		// quantity. Infinity is not a reading, it is a failure with a value.
		expect(readNumber('1'.repeat(400))).toBeNull();
	});
});

describe('readDecimal', () => {
	it('writes the number out exactly, whatever the notation', () => {
		expect(readDecimal('1 234,50')).toBe('1234.5');
		expect(readDecimal('1,234.50')).toBe('1234.5');
		expect(readDecimal('(123,45)')).toBe('-123.45');
		expect(readDecimal('123,45-')).toBe('-123.45');
		expect(readDecimal('0,280')).toBe('0.28');
		expect(readDecimal('007')).toBe('7');
		expect(readDecimal('12,00 €')).toBe('12');
		expect(readDecimal('1,234', ',')).toBe('1.234');
		expect(readDecimal('1,234', '.')).toBe('1234');
		expect(readDecimal('(75016)', null, 'punctuation')).toBe('75016');
	});

	it('keeps the digits a number loses', () => {
		expect(readDecimal('9007199254740993')).toBe('9007199254740993');
		expect(readDecimal('9007199254740992')).toBe('9007199254740992');
		expect(readNumber('9007199254740993')).toBe(readNumber('9007199254740992'));
		expect(readDecimal('123456789012345678,90')).toBe('123456789012345678.9');
	});

	it('refuses what readNumber refuses, and reads what it reads', () => {
		expect(readDecimal('')).toBeNull();
		expect(readDecimal('abc')).toBeNull();
		expect(readDecimal('abc12')).toBeNull();
		expect(readDecimal('-')).toBeNull();
		expect(readDecimal('.5')).toBe('0.5');
		expect(readDecimal('-0,00')).toBe('0');
		expect(readDecimal('12abc')).toBe('12');
		expect(readDecimal('1.4.1')).toBe('14.1');
	});
});

describe('findNumbers', () => {
	it('never starts a match inside another number', () => {
		// A date glued to a figure on a flattened line: without the lookarounds
		// this reads "026 300,00" and returns 26300.
		const found = findNumbers('30/05/2026 300,00', 2);
		expect(found.map((one) => one.value)).toEqual([300]);
	});

	// Codex audit of 2026-11-11 (angle 1): U+2212 was dropped, a debit read as a credit.
	it('reads the typographic minus sign as a minus, leading or trailing', () => {
		expect(readNumber('\u2212123,45')).toBe(-123.45);
		expect(readNumber('123,45\u2212')).toBe(-123.45);
		expect(findNumbers('Solde \u2212123,45 EUR', 2).map((one) => one.value)).toEqual([-123.45]);
		expect(findNumbers('Solde \u22121 234,56', 2)[0].raw).toBe('\u22121 234,56');
	});

	// Free-voice review of #138: a bracketed figure followed by a minus kept its
	// closing bracket and read a hundred times too large.
	it('reads a bracketed figure followed by a minus at its own size', () => {
		expect(readNumber('(123,45)-')).toBe(-123.45);
		expect(readNumber('(123,45)\u2212')).toBe(-123.45);
		expect(readNumber('(12)-', undefined, 'punctuation')).toBe(-12);
		expect(readNumber('(12-)')).toBe(-12);
		expect(findNumbers('x (123,45)- y', 2).map((one) => one.value)).toEqual([-123.45]);
	});

	it('leaves a rate alone rather than reading a bogus figure out of it', () => {
		expect(findNumbers('0,000000 %', 2)).toEqual([]);
	});

	it('does not go quadratic on a wide gap after an opening bracket', () => {
		// Bounded, but generously: past a tight bound the match starts later and
		// drops the bracket, which flips the sign in silence.
		expect(readNumber('(    123,45)')).toBe(-123.45);
		expect(findNumbers('(  123,45)', 2)[0].value).toBe(-123.45);
	});

	/*
	 * THE FORM A FRENCH FINANCIAL DOCUMENT USES FOR A PER-SHARE VALUE.
	 *
	 * The total, then the same figure per share between brackets with its unit.
	 * The token stops before the closing bracket, so the figure used to read as
	 * NaN and disappear from the line - the total was found, the per-share value
	 * was not. Measured on 24 values across 14 quarterly reports.
	 */
	it('finds a figure that a phrase between brackets carries', () => {
		const found = findNumbers('1 516 388 206 € (185,74 €/part)');
		expect(found.map((one) => one.value)).toEqual([1516388206, 185.74]);
	});

	it('reads every figure on a line, in order, with where it sits', () => {
		const found = findNumbers('2018 worked 4 quarters, 28 500,00 paid');
		expect(found.map((one) => one.value)).toEqual([2018, 4, 28500]);
		expect(found[0].index).toBe(0);
	});

	it('narrows to figures written with a fixed number of decimals', () => {
		expect(findNumbers('2018 worked 4 quarters, 28 500,00 paid', 2)).toHaveLength(1);
	});

	it('drops a token that matches the shape but holds no number', () => {
		expect(findNumbers('1'.repeat(400))).toEqual([]);
	});

	/*
	 * A COLUMN BOUNDARY IS NOT A THOUSANDS SEPARATOR.
	 *
	 * Both cases come from one pension record, on 2026-08-13. Read as single
	 * numbers they were well formed, so every arithmetic downstream closed and
	 * nothing could see the mistake: the year showed zero quarters for a full
	 * year of work, and the site called it a CERTAIN anomaly with a letter of
	 * claim ready to send. 24 of them on a 39-line career.
	 */
	it('never groups thousands across a tab, which delimits columns', () => {
		const line = `2018\t4\t23000`;
		expect(findNumbers(line).map((one) => one.value)).toEqual([2018, 4, 23000]);
	});

	it('closes a grouped number on a non-digit, so loose digits start a new one', () => {
		// `4 19000` is not a French number: a group of thousands is followed by
		// another group or by nothing. It read as 4 190 and left `00` behind.
		expect(findNumbers('4 19000').map((one) => one.value)).toEqual([4, 19000]);
	});

	it('still groups a number the document really wrote that way', () => {
		// The guard must not cost a real grouping - this is the reading the two
		// rules above have to leave untouched.
		expect(findNumbers('a total of 1 358 522 euros')[0].value).toBe(1358522);
		expect(findNumbers('28 500,00 paid', 2)[0].value).toBe(28500);
	});
});

describe('isOnlyNumber', () => {
	it('tells a cell of figures from prose quoting one', () => {
		expect(isOnlyNumber('1 234,56')).toBe(true);
		expect(isOnlyNumber('  12,00  ')).toBe(true);
		expect(isOnlyNumber('paid 12,00')).toBe(false);
		expect(isOnlyNumber('12,00 EUR')).toBe(false);
		expect(isOnlyNumber('')).toBe(false);
		expect(isOnlyNumber('TOTAL')).toBe(false);
	});

	it('holds the caller to the number of decimals it asked for', () => {
		expect(isOnlyNumber('12', 2)).toBe(false);
		expect(isOnlyNumber('12,00', 2)).toBe(true);
	});
});

describe('numberToken', () => {
	it('is a pattern the caller can compose with', () => {
		expect(numberToken(2).test('12,00')).toBe(true);
		expect(numberToken(2).test('12')).toBe(false);
	});
});

describe('readDate', () => {
	it('reads the order it was told, and never guesses one', () => {
		expect(readDate('01/02/2026', FRENCH)?.getMonth()).toBe(1);
		expect(readDate('01/02/2026', AMERICAN)?.getMonth()).toBe(0);
	});

	it('takes a two-digit year for this century', () => {
		expect(readDate('25/01/24', FRENCH)?.getFullYear()).toBe(2024);
	});

	it('reads a delimited year the text layer broke across a space', () => {
		// Same run the named-month path already repairs: a page prints
		// `12/05/2026` and the text layer hands over `12/05/202 6`. Read as
		// `{2,4}` it yielded the year 202 - a confident date off by eighteen
		// centuries, on the shape every statement and invoice goes through.
		expect(readDate('12/05/202 6', FRENCH)?.getFullYear()).toBe(2026);
		expect(readDate('12/05/2 0 2 6', FRENCH)?.getFullYear()).toBe(2026);
	});

	it('refuses three contiguous digits, which are no year anyone writes', () => {
		expect(readDate('12/05/202', FRENCH)).toBeNull();
		expect(readDate('12-05-202', FRENCH)).toBeNull();
		expect(readDate('1/2/999 VIREMENT', FRENCH)).toBeNull();
		// And a run gathered across a space is held to the same plausible band
		// the named-month path uses: `12/05/1 234,56` is a day, a month and an
		// amount, and 1234 is a calendar year that no statement row means.
		expect(readDate('12/05/1 234,56', FRENCH)).toBeNull();
	});

	it('refuses a day that rolls over into the next month', () => {
		// A 31st in a 30-day month is a misread, and JavaScript would happily
		// return the 1st of the month after.
		expect(readDate('31/04/2026', FRENCH)).toBeNull();
		expect(readDate('32/01/2026', FRENCH)).toBeNull();
		expect(readDate('01/13/2026', FRENCH)).toBeNull();
		expect(readDate('no date here', FRENCH)).toBeNull();
	});
});

describe('readDate under strictDates', () => {
	const STRICT: Notation = { ...FRENCH, strictDates: true };

	it('reads a date closed on both sides exactly as before', () => {
		expect(readDate('le 12/05/2026 VIREMENT', STRICT)?.getDate()).toBe(12);
		expect(readDate('12/05/202 6', STRICT)?.getFullYear()).toBe(2026);
		expect(readDate('25/01/26 1 234,56', STRICT)?.getFullYear()).toBe(2026);
	});

	it('refuses a date glued to a digit on either side', () => {
		// A loose match picks `12/05/2026` out of `112/05/2026` and reads 12 May
		// out of a run nobody wrote as a date.
		expect(readDate('112/05/2026', FRENCH)?.getDate()).toBe(12);
		expect(readDate('112/05/2026', STRICT)).toBeNull();
		expect(readDate('12/05/20261', STRICT)).toBeNull();
	});
});

describe('readLeadingDate under strictDates', () => {
	const STRICT: Notation = { ...FRENCH, strictDates: true };

	it('refuses a date whose written year makes no day, instead of re-reading it without the year', () => {
		// Loose: the delimited shape yields no day, the day-month shape then
		// reads `29/02` alone against the fallback year and builds a date the
		// page never wrote, ten characters short of the year it printed.
		const loose = readLeadingDate('29/02/2025 PRIME', FRENCH, 2024);
		expect(loose?.date.getFullYear()).toBe(2024);
		expect(loose?.length).toBe(5);
		expect(readLeadingDate('29/02/2025 PRIME', STRICT, 2024)).toBeNull();
		expect(readLeadingDate('2025-02-29 PRIME', STRICT, 2024)).toBeNull();
	});

	it('refuses a digit glued to the end of a date', () => {
		expect(readLeadingDate('2026-01-250 PRIME', FRENCH)?.date.getDate()).toBe(25);
		expect(readLeadingDate('2026-01-250 PRIME', STRICT)).toBeNull();
		expect(readLeadingDate('2026-01-250 PRIME', STRICT, 2024)).toBeNull();
		expect(readLeadingDate('12/05/20261 PRIME', STRICT, 2024)).toBeNull();
	});

	it('reads every whole date as before, year written or not', () => {
		expect(readLeadingDate('29/02/2024 PRIME', STRICT)?.length).toBe(10);
		expect(readLeadingDate('2026-01-25 GROCERIES', STRICT)).toMatchObject({ length: 10 });
		expect(readLeadingDate('25/01 GROCERIES', STRICT, 2026)?.date.getMonth()).toBe(0);
		expect(readLeadingDate('1er janv. 2026 GROCERIES', STRICT)?.length).toBe(14);
		expect(readLeadingDate('32/01 GROCERIES', STRICT, 2026)).toBeNull();
	});
});

describe('readLeadingDate', () => {
	it('reads an ISO date and says how much of the line it took', () => {
		expect(readLeadingDate('2026-01-25 GROCERIES', FRENCH)).toMatchObject({ length: 10 });
	});

	it('counts the spaces it skipped, so the caller strips the right slice', () => {
		const found = readLeadingDate('   25/01/2026 GROCERIES', FRENCH);
		expect(found?.length).toBe(13);
	});

	it('dates a row that carries no year against the one the document states', () => {
		const found = readLeadingDate('25/01 GROCERIES', FRENCH, 2026);
		expect(found?.date.getFullYear()).toBe(2026);
		expect(found?.date.getMonth()).toBe(0);
	});

	it('refuses a row with no year when nothing says which year it is', () => {
		expect(readLeadingDate('25/01 GROCERIES', FRENCH)).toBeNull();
	});

	it('refuses a yearless row whose day does not exist either', () => {
		expect(readLeadingDate('32/01 GROCERIES', FRENCH, 2026)).toBeNull();
	});

	it('does not hunt for a day and month in a line that starts with neither', () => {
		expect(readLeadingDate('GROCERIES 25/01', FRENCH, 2026)).toBeNull();
	});

	it('reads a day carrying the ordinal a document glues to the first of a month', () => {
		// `1er janvier` in French, `1st January` in English. The suffix belongs to
		// the day and is never a month, so reading it is not guessing - and
		// refusing it loses a date the page states plainly.
		expect(readLeadingDate('1er janv. 2026 GROCERIES', FRENCH)?.date.getDate()).toBe(1);
		expect(readLeadingDate('1er janv. 2026 GROCERIES', FRENCH)?.length).toBe(14);
		expect(readLeadingDate('1re janv. 2026', FRENCH)?.date.getDate()).toBe(1);
		expect(readLeadingDate('1ER JANV. 2026', FRENCH)?.date.getDate()).toBe(1);
		// Still nothing when the letters are a word rather than an ordinal: the
		// month table decides, and it has no entry for them.
		expect(readLeadingDate('1er mardi 2026', FRENCH)).toBeNull();
	});

	it('reads a year the text layer broke across spaces', () => {
		// `28 mai 202 6` came out of readTable on a real filing, from a page that
		// prints `28 mai 2026`. readNumber has always read through those spaces;
		// the date did not, which was an inconsistency rather than a policy.
		expect(readLeadingDate('28 mai 202 6', FRENCH)?.date.getFullYear()).toBe(2026);
		expect(readLeadingDate('28 mai 2 0 2 6', FRENCH)?.date.getFullYear()).toBe(2026);
		expect(readLeadingDate('28 mai 202 6', FRENCH)?.length).toBe(12);
	});

	it('refuses an amount a month name happens to precede', () => {
		// A statement row: a day, a month, and a sum. Its four digits make 1234,
		// which is a calendar year and never a date on such a page. Trusting a
		// repaired run as far as a whole one turns every amount printed after a
		// month name into a date, silently.
		expect(readLeadingDate('25 janv. 1 234,56', FRENCH)).toBeNull();
		expect(readLeadingDate('25 janv. 3 100,00', FRENCH)).toBeNull();
		// A contiguous year followed by an amount still reads, exactly as before.
		expect(readLeadingDate('25 janv. 2026 300,00', FRENCH)?.date.getFullYear()).toBe(2026);
	});

	it('keeps an amount out of a delimited two-digit year', () => {
		// The guard on the repair. The four-digit branch, tried first, gathers
		// `26 1 2` across the amount of `25/01/26 1 234,56`; the plausible band
		// then rejects that run and a date always read comes back null. The
		// two-digit branch goes first and closes on a non-digit, so it cannot.
		const found = readLeadingDate('25/01/26 1 234,56', FRENCH);
		expect(found?.date.getFullYear()).toBe(2026);
		expect(found?.length).toBe(8);
		expect(readLeadingDate('12/05/26 4 190', FRENCH)?.date.getFullYear()).toBe(2026);
	});

	it('takes the whole broken year, so the wording it hands back is clean', () => {
		// The length matters as much as the date: cut at 9 and the caller keeps
		// ` 6` at the head of the wording of the row.
		const found = readLeadingDate('12/05/202 6 GROCERIES', FRENCH);
		expect(found?.date.getFullYear()).toBe(2026);
		expect(found?.length).toBe(11);
		expect(readLeadingDate('12/05/202 GROCERIES', FRENCH)).toBeNull();
		expect(readLeadingDate('12/05/1 234,56 GROCERIES', FRENCH)).toBeNull();
	});

	it('reads a month written out, accents and full stop included', () => {
		expect(readLeadingDate('25 janv. 2026 GROCERIES', FRENCH)?.date.getMonth()).toBe(0);
		expect(readLeadingDate('25 févr 2026', FRENCH)?.date.getMonth()).toBe(1);
	});

	it('refuses a month name the notation does not carry', () => {
		expect(readLeadingDate('25 smarch 2026', FRENCH)).toBeNull();
		expect(readLeadingDate('25 janv. 2026', AMERICAN)).toBeNull();
	});

	it('refuses a named month that is not a day of it', () => {
		expect(readLeadingDate('32 janv 2026', FRENCH)).toBeNull();
	});

	it('says nothing when the line does not start with a date', () => {
		expect(readLeadingDate('GROCERIES 25/01/2026', FRENCH)).toBeNull();
		expect(readLeadingDate('99-99-9999', FRENCH)).toBeNull();
		expect(readLeadingDate('2026-13-01', FRENCH)).toBeNull();
	});
});

describe('decimalMarkOf', () => {
	/*
	 * The same question as the column cut, asked of numbers: what recurs over the
	 * document decides, never what one token looks like. Met on a real French
	 * report that prints its figures the English way - the reader had no way to
	 * know, and read every amount a thousand times too small.
	 */
	it('reads a run that carries both marks: the rightmost is the decimal one', () => {
		expect(decimalMarkOf('TOTAL ACTIF NET 48,275,477.16')).toBe('.');
		expect(decimalMarkOf('TOTAL 2.418.919.276,24')).toBe(',');
	});

	it('reads a mark repeated over groups of three as a thousands mark', () => {
		expect(decimalMarkOf('1.234.567 titres')).toBe(',');
	});

	it('reads a mark followed by anything but three digits as the decimal one', () => {
		expect(decimalMarkOf('27800.50')).toBe('.');
		expect(decimalMarkOf('quantite 5,0')).toBe(',');
	});

	it('says nothing when nothing in the text settles it', () => {
		// A lone `1,234` is unreadable by construction, and so is a page of them.
		expect(decimalMarkOf('1,234 puis 5,678')).toBeNull();
		// Whole numbers carry no mark at all, so they answer nothing either.
		expect(decimalMarkOf('page 12 sur 2026')).toBeNull();
		expect(decimalMarkOf('aucun chiffre ici')).toBeNull();
		expect(decimalMarkOf('')).toBeNull();
	});

	it('does not take a date or a version for a number', () => {
		// Groups that are not three digits long: the run is not a thousands
		// notation, and it votes for nothing rather than for the wrong mark.
		expect(decimalMarkOf('arrete au 31.12.2025')).toBeNull();
		expect(decimalMarkOf('truecopy 1.0.1')).toBeNull();
	});

	it('lets the document settle what the token could not', () => {
		// The two compose with no word in between, and a document that settled
		// nothing must not force the caller to write it differently.
		const page = 'TOTAL ACTIF NET 48,275,477.16 dont 1,234 parts';
		expect(readNumber('1,234', decimalMarkOf(page))).toBe(1234);
		expect(readNumber('27800.50', decimalMarkOf('nothing here settles it'))).toBe(27800.5);
	});
});

describe('wellGrouped', () => {
	it('accepts what a typesetter would write, and one group alone whatever its length', () => {
		expect(wellGrouped('1 300 000', ',')).toBe(true);
		expect(wellGrouped('106 236 000,00', ',')).toBe(true);
		// A quantity is often printed with no separator at all.
		expect(wellGrouped('1300000', ',')).toBe(true);
		expect(wellGrouped('1,300,000.00', '.')).toBe(true);
	});

	it('refuses a group that no number starts with', () => {
		/*
		 * The reason this exists. `readNumber` throws separators away, so
		 * `000 106 236 000,00` reads as a perfectly good hundred and six million
		 * and a cut made there leaves 1 300 where the report prints 1 300 000.
		 * The value still closes its sector, so no arithmetic catches it: a
		 * quantity nothing cross-checks is where a wrong figure survives.
		 */
		expect(wellGrouped('000 106 236 000,00', ',')).toBe(false);
		expect(wellGrouped('0300 000', ',')).toBe(false);
		expect(wellGrouped('1 30 000', ',')).toBe(false);
		expect(wellGrouped('12345 678', ',')).toBe(false);
	});

	it('reads the thousands mark off the decimal one it is given', () => {
		// French groups with a space and decimals with a comma; English does both
		// with the other pair, and one answer settles both.
		expect(wellGrouped('1,300,000.00', ',')).toBe(false);
		expect(wellGrouped('1 300 000,00', '.')).toBe(false);
	});

	it('says no to nothing at all, and to what is not a number', () => {
		expect(wellGrouped('', ',')).toBe(false);
		expect(wellGrouped('   ', ',')).toBe(false);
		expect(wellGrouped(',50', ',')).toBe(false);
		expect(wellGrouped('-', ',')).toBe(false);
		// A fraction that is not digits, and a mark used twice: neither is a
		// number, and calling either well grouped would pass exactly the ambiguity
		// this refuses. `1,300,000.00` belongs to the test above, which owns the
		// case of a mark reading the other notation's grouping.
		expect(wellGrouped('1 300,ab', ',')).toBe(false);
		expect(wellGrouped('1 300,00,00', ',')).toBe(false);
	});
});

describe('accentFree', () => {
	it('folds a label so two spellings of it compare equal', () => {
		// The case every consumer met: one PDF producer writes the accents, the
		// next one drops them, and the same prescribed heading has to be
		// recognised through both.
		expect(accentFree('Inventaire des actifs et passifs')).toBe(
			accentFree('INVENTAIRE DES ACTIFS ET PASSIFS')
		);
		expect(accentFree('Société')).toBe('societe');
		expect(accentFree('BALLAN-MIRÉ')).toBe('ballan-mire');
	});

	it('leaves everything that is not an accent alone', () => {
		// Punctuation, digits and spacing carry information a reader still needs,
		// and folding them here would decide something this library does not know.
		// The eszett is a letter, not an accented one: a caller who folds it to
		// `ss` knows something about German that this file does not.
		expect(accentFree('(en m2) 1 234,56')).toBe('(en m2) 1 234,56');
		expect(accentFree('Straße')).toBe('straße');
		expect(accentFree('')).toBe('');
	});
});

describe('the sign and the unit of a figure', () => {
	it.each([
		['12,50 %', 12.5],
		['2.47%', 2.47],
		['1,250 EUR', 1250],
		['45,20)', 45.2],
		['.500', 0.5],
		['12,50 EUR/part', 12.5],
		['1\u2019234.56', 1234.56],
		['(20,54) \u20AC', -20.54],
		['689 357,35- \u20AC', -689357.35],
		['(1,250) EUR', -1250],
		['$(500)', -500],
		['-$500', -500],
		['\u201320', -20],
		['12-mar', 12]
	])('reads %s', (raw, value) => {
		expect(readNumber(raw)).toBe(value);
		expect(readDecimal(raw)).toBe(String(value));
	});

	it.each([
		['Discount (45,20)', '(45,20)', -45.2],
		['Discount (of 45,20)', ' 45,20)', 45.2],
		['57\u2019451.77', '57\u2019451.77', 57451.77],
		['-$7,346.98', '-$7,346.98', -7346.98],
		['($2,568.51)', '($2,568.51)', -2568.51],
		['\u20131,071.41', '\u20131,071.41', -1071.41],
		['(12.5%)', '(12.5%)', -12.5],
		['up (12.5%) on the year', '(12.5', 12.5],
		['(185,74 \u20AC/part)', '(185,74', 185.74],
		['Rent \u2013 750', ' 750', 750],
		['$500', '500', 500]
	])('finds the figure of %s with its sign', (text, raw, value) => {
		expect(findNumbers(text)).toEqual([expect.objectContaining({ raw, value })]);
	});

	it('keeps an en dash between two figures a range', () => {
		expect(findNumbers('10\u201320').map(({ value }) => value)).toEqual([10, 20]);
	});

	it('gives a token whose source compiles without the u flag', () => {
		expect(numberToken().flags).toBe('');
	});
});
