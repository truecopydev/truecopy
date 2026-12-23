/*
 * How a document writes a number and a date.
 *
 * Notation is not domain. That `1 234,50` and `1,234.50` are the same quantity,
 * that `(123,45)` is negative and `123,45-` is too, that `25/01` is a day before
 * a month in one country and after it in another - none of that says anything
 * about banks, careers or invoices. It says how the page was typeset.
 *
 * Two defects live here, both pinned by tests below, both the kind that passes
 * every test written by whoever caused it:
 *
 *   - reading every dot as a thousands separator turns `27800.50` into
 *     2 780 050, a hundred times over, on figures a person acts upon;
 *   - bounding the run of spaces after an opening parenthesis too tightly makes
 *     the match start later and drop the parenthesis, turning an accounting
 *     negative into a positive amount in silence.
 *
 * What this file never does is decide what a number means. It does not know an
 * amount from a quantity. It reads what is written, says null when it cannot,
 * and leaves the meaning to the caller.
 */

/** The notation a document is written in. */
export interface Notation {
	/**
	 * Which of the first two numbers of a delimited date is the day. There is no
	 * reading of `01/02/2026` that is right everywhere, and no amount of cleverness
	 * makes one: it is stated, or it is guessed.
	 */
	dateOrder: 'DMY' | 'MDY';
	/**
	 * Month names to their index, 0 for January. Accent-free and lower-case: the
	 * lookup normalises what it is given, so `Janv.` finds `janv`.
	 *
	 * Data and not code, like everything else that varies by market - see
	 * `pattern.ts`. A profile served by a backend can carry these.
	 */
	months?: Record<string, number>;
	/**
	 * Read a date only where the page writes one whole. On: a date written with
	 * its year that makes no calendar day is refused, never re-read without its
	 * year against `yearWhenMissing`; and a digit glued to either end of a date
	 * keeps it from being one.
	 *
	 * Off, which is the default, the reading is the one it has always been:
	 * `29/02/2025` on a statement read against 2024 comes back as 29 February
	 * 2024, `2026-01-250` as 25 January 2026, and `112/05/2026` as 12 May. Each
	 * is a date the page does not state, in a period the page does not name,
	 * and each is well formed, so nothing downstream can see it. An option and
	 * not a new default because it moves a reading, and a shared reading layer
	 * never does that on its own (AGENTS.md, "Changing a reading").
	 */
	strictDates?: boolean;
}

/**
 * Spaces a typesetter puts inside a number, written as escapes.
 *
 * A narrow no-break space is invisible in a source file, and a rule written
 * with the literal character cannot be reviewed - the reader sees a space and
 * has no way to know which one. U+202F is what a French PDF puts between
 * thousands, U+00A0 what an HTML export puts there.
 */
const AROUND_NUMBER = " \\t\\u00A0\\u202F\\u2009'";

/**
 * Blanks that may GROUP thousands - the same list, minus the tab.
 *
 * A TAB NEVER GROUPS, IT DELIMITS. No typesetter puts a tab between two groups
 * of thousands; an export puts one between two COLUMNS. Grouping across it
 * welds a column to its neighbour, and the welded value is well formed, so
 * every arithmetic it enters closes and nothing downstream can see it.
 *
 * Measured on a pension record on 2026-08-13: a tab between four quarters and
 * a 23 000 EUR salary read as the single number 4 230. The year then showed
 * zero quarters for a full year of work, and the site called it a CERTAIN
 * anomaly with a letter of claim ready to send. A 39-line career produced 24
 * of them.
 *
 * The consumer hardened its OWN pattern that day and this library never
 * learned it, so the other consumers kept the defect - including
 * `cite.carriesNumber`, the check that exists to catch a model inventing a
 * figure.
 */
const GROUPS_THOUSANDS = " \\u00A0\\u202F\\u2009'\\u2019";

/** The symbols a page sets against a figure, on either side of it. */
const CURRENCY = '\u20AC$\u00A3\u00A5';

/** Every way a page prints a minus: the hyphen, U+2212 and, glued to its figure, the en dash. */
const SIGNS = '-\\u2212\\u2013';

/** Latin letters by range: the source of `numberToken` must also compile without the `u` flag. */
const LETTERS = 'A-Za-z\\u00C0-\\u024F';

/**
 * What may open a number: a sign, a bracket, blanks.
 *
 * A currency symbol is taken only BEHIND a sign or a bracket: `-$2,500.00` and
 * `($2,568.51)` lost theirs when the match started at the digits. `$500`
 * still starts at its digits.
 *
 * An en dash is a sign only where nothing it could join stands before it and
 * its figure follows at once: `10\u201320` is a range, `Rent \u2013 750` a heading.
 */
const OPENING = [
	`(?:[-\\u2212]|(?<![${LETTERS}\\d)%${CURRENCY}])\\u2013(?=[(\\d${CURRENCY}]))[ \\u00A0]?[${CURRENCY}][${AROUND_NUMBER}]{0,2}`,
	`\\([${AROUND_NUMBER}]{0,12}[${SIGNS}]?[${CURRENCY}][${AROUND_NUMBER}]{0,12}`,
	`(?<![${LETTERS}\\d)%${CURRENCY}])\\u2013(?=[\\d(])\\(?`,
	`[-+\\u2212]?\\(?[${AROUND_NUMBER}]{0,12}`
].join('|');

/**
 * A token that could be a number.
 *
 * The lookarounds keep a match from starting or ending inside another number.
 * Without them a date glued to a figure - `30/05/2026 300,00` on a flattened
 * line with no column boundary - reads as `026 300,00`, and a rate written
 * `0,000000 %` yields a bogus `0,00`.
 *
 * A GROUPED NUMBER CLOSES ON A NON-DIGIT, and that is the second half of the
 * same defect. A group of thousands is followed by another group or by
 * nothing - never by loose digits. Without the guard, a single space between
 * two columns made `4 19000` match `4 190` and leave `00` behind: a number
 * nobody wrote, and a column silently eaten. Same document family, same day,
 * same consumer as the tab above.
 *
 * The guard sits on the GROUPED branch only. The plain branch must stay open,
 * or a bare `1234` would stop matching.
 *
 * The run of spaces after an opening parenthesis is bounded, and generously so.
 * Unbounded, the scan goes quadratic on every line of every document. Bounded
 * tightly, it is worse than quadratic: past the bound the match simply starts
 * later and drops the parenthesis, which silently flips the sign. Twelve is far
 * beyond any real gap and still bounded.
 */
export function numberToken(decimals?: number): RegExp {
	const fraction = decimals === undefined ? `(?:[.,]\\d+)?` : `[.,]\\d{${decimals}}(?!\\d)`;
	const grouped = `\\d{1,3}(?:[${GROUPS_THOUSANDS}.,]\\d{3})+(?!\\d)`;
	const number = `(?:${grouped}|\\d+)${fraction}`;
	// A unit inside the brackets keeps the sign only where the cell holds nothing
	// else: `(12.5%)` alone is a negative, `up (12.5%) on the year` is an aside.
	const alone = `(?<=^\\s*)\\([${AROUND_NUMBER}]{0,12}${number}[${AROUND_NUMBER}]{0,2}[%${CURRENCY}][${AROUND_NUMBER}]{0,2}\\)(?=\\s*$)`;
	return new RegExp(`(?<![\\d.,/])(?:${alone}|(?:${OPENING})${number}\\)?[-\\u2212]?)`);
}

/** U+2212, the typographic minus that typeset statements print in place of the
 *  hyphen. Ignored, `\u2212123,45` read as a credit of 123,45. */
const MINUS_SIGN = '\u2212';

/** The en dash, which many statements print for a minus in front of a figure. */
const EN_DASH = '\u2013';

/**
 * The unit a figure is written with, taken off before its sign is looked for.
 *
 * `(20,54) \u20AC` and `20,54- \u20AC` end on their unit, so neither bracket nor
 * minus was seen: the first read as nothing at all, the second as positive.
 */
const UNIT_BEHIND = new RegExp(`([-\\d)\\u2212])(?:\\s*[%${CURRENCY}]|\\s+[A-Z]{3})$`);
const UNIT_AHEAD = new RegExp(`^[${CURRENCY}]\\s*(?=[${SIGNS}(\\d])`);
const withoutUnit = (text: string): string =>
	text.replace(UNIT_BEHIND, '$1').replace(UNIT_AHEAD, '');

/**
 * Peel the sign off a token.
 *
 * Parentheses, a trailing minus and a leading minus each mark it negative; a
 * leading plus is dropped. All three forms appear on real documents, and two of
 * them are easy to read as no sign at all.
 *
 * A PARENTHESIS THAT NEVER CLOSES IS PUNCTUATION, NOT A SIGN, and that is the
 * whole of the second branch. `numberToken` takes an opening parenthesis into
 * the token so the accounting negative survives; when the closing one is not in
 * the token, the parenthesis opened a phrase rather than wrapping a figure:
 *
 *     1 516 388 206 € (185,74 €/part)      token: `(185,74`
 *
 * Left in the body it reached `parseFloat`, which reads `(185.74` as NaN, so
 * `readNumber` returned null and `findNumbers` dropped the figure entirely. A
 * consumer then read that as *the document does not carry this number* -
 * measured on 24 values across 14 quarterly reports, all of them the standard
 * French way of printing a per-share value beside its total.
 *
 * It is dropped rather than refused because the accounting form this library
 * reads closes tight around its digits - `(123,45)`, `(    123,45)`, tested
 * below - and never around a unit. What sits between the digits and the closing
 * parenthesis is prose, and prose does not carry a sign.
 */
const endsWithMinus = (text: string): boolean => text.endsWith('-') || text.endsWith(MINUS_SIGN);

function stripSign(text: string, brackets: Brackets = 'sign'): { negative: boolean; body: string } {
	// A trailing minus OUTSIDE the brackets comes off first: left on, `(123,45)-`
	// kept its closing bracket in the body and read -12345.
	const figure = withoutUnit(text);
	const outside = endsWithMinus(figure);
	let body = outside ? figure.slice(0, -1) : figure;
	let negative = outside;
	if (/^\(.*\)$/.test(body)) {
		negative ||= brackets === 'sign';
		body = withoutUnit(body.slice(1, -1).trim());
	} else if (body.startsWith('(')) {
		body = body.slice(1);
	}
	if (endsWithMinus(body)) {
		negative = true;
		body = body.slice(0, -1);
	}
	if (['-', MINUS_SIGN, EN_DASH].some((sign) => body.startsWith(sign))) {
		negative = true;
		body = body.slice(1);
	}
	if (body.startsWith('+')) body = body.slice(1);
	return { negative, body };
}

/** A group of thousands is exactly three digits, always. Any other run behind a
 *  mark makes that mark the decimal one. */
const THOUSANDS_GROUP = 3;

/**
 * Rewrite the separators into something `parseFloat` reads.
 *
 * The dot is not always a thousands separator, and the rule that decides is
 * counting: a group of thousands is exactly three digits, so one or two digits
 * behind the last separator can only be a decimal. `27.800` is twenty-seven
 * thousand eight hundred; `27800.50` is twenty-seven thousand eight hundred and
 * fifty centimes; `1.2` is one point two, not twelve.
 */
function normaliseSeparators(text: string): string {
	const lastComma = text.lastIndexOf(',');
	const lastDot = text.lastIndexOf('.');

	// Both present: the rightmost one is the decimal separator.
	if (lastComma >= 0 && lastDot >= 0) {
		return lastComma > lastDot ? text.replace(/\./g, '').replace(',', '.') : text.replace(/,/g, '');
	}
	const last = Math.max(lastComma, lastDot);
	if (last < 0) return text;

	/*
	 * A group of thousands never begins with a zero - the rule `wellGrouped`
	 * states one field over - so a separator with nothing but zeros in front of it
	 * is the decimal one, whatever follows it. Counting alone cannot see this:
	 * three digits behind the mark is exactly what a thousands group looks like,
	 * so `0,280` came back as two hundred and eighty. A thousandfold error, on a
	 * figure a person acts upon, and silent - the value is well formed and closes
	 * every arithmetic it enters. Measured on a fidelity premium of 0,280 euro
	 * per share, printed that way by the document itself.
	 */
	const ahead = text.slice(0, last);
	if (/^0*$/.test(ahead)) return `${ahead}.${text.slice(last + 1)}`;

	/*
	 * A thousands group is exactly three digits, so only a run of exactly three
	 * behind the mark can be one. One or two is a decimal, and so is four or
	 * more: no notation groups thousands by four. This half of the file used to
	 * say "anything but one or two digits is a thousands mark", which read
	 * `24,9000` as two hundred and forty-nine thousand - a weighted average price
	 * printed to four decimals by the form that carries it, and a defect a
	 * consumer met on a buyback filing.
	 *
	 * `decidedBy`, one field over, already stated the rule the right way round:
	 * "used once before anything but three digits it is the decimal mark itself".
	 * The two halves now agree.
	 *
	 * Three stays a thousands mark: `27.800` is twenty-seven thousand eight
	 * hundred, and only the document can say otherwise - which is what the
	 * `decimal` argument is for.
	 */
	/*
	 * Four digits or more behind the mark, and one mark only.
	 *
	 * A token carrying the same mark twice is a date or a version - `31.12.2025`,
	 * `1.0.1` - and `decidedBy` says one field over that neither votes. Read as a
	 * decimal, that date comes out as `3112.2025`, which looks far more like an
	 * amount than the `31122025` it used to give, and making a misread PLAUSIBLE
	 * is the one thing this library exists not to do. Measured on a consumer's
	 * 404 431 number tokens: with the guard, not one reading moves that was not
	 * the defect itself.
	 *
	 * One or two digits behind keeps reading as a decimal whatever the token
	 * carries, which is what `1.4.1` -> 14.1 has always done.
	 */
	// Split rather than match: there is always a mark here, so a nullable result
	// would be a branch no input can take.
	const marks = text.split(/[.,]/).length - 1;
	const behind = text.length - last - 1;
	const decimal =
		(behind >= 1 && behind < THOUSANDS_GROUP) || (behind > THOUSANDS_GROUP && marks === 1);
	if (!decimal) return text.replace(/[.,]/g, '');
	return `${text.slice(0, last).replace(/[.,]/g, '')}.${text.slice(last + 1)}`;
}

/** Currency marks, every kind of space, and the Swiss apostrophe. None of them
 *  carries a digit, so none of them survives into the reading. */
const NOT_IN_NUMBER = /[€$£¥\s'\u2019]/g;

/** What a figure is made of once the rest is gone. Anything behind it is not a
 *  digit of it: counted as one, the `%` of `12,50 %` made a thousands group of
 *  `50%` and read 1250. */
const FIGURE = /^[\d.,]*\d/;

/** Which mark a document puts before its decimals. */
export type DecimalMark = ',' | '.';

/**
 * What a pair of brackets around a figure means on this document.
 *
 * `'sign'` is the accounting convention, and the default: `(1 234,56)` is a
 * negative. `'punctuation'` is every other document: `rue Bellini (75016)`
 * prints a postal code, `(1)` a footnote marker, and neither is below zero.
 *
 * A caller choice and never a guess, for the reason `DecimalMark` is one. The
 * two conventions print the same characters, and nothing in a token tells
 * them apart: measured on 270 quarterly reports, 4 176 figures closed in
 * brackets, 2 637 of them at the head of a cell, which is exactly where an
 * accounting negative sits too. A document is either the kind that writes its
 * negatives in brackets or the kind that writes its asides in them, and it is
 * the caller who knows which.
 *
 * A minus is a minus under both: `'punctuation'` only stops the brackets from
 * carrying a sign, so `(-12)` and `(12)-` still read negative.
 */
export type Brackets = 'sign' | 'punctuation';

/** The separators rewritten against a mark the caller already knows is the
 *  decimal one. Nothing is counted and nothing is guessed: the other mark groups
 *  thousands, whatever it looks like on this particular token. */
function normaliseAgainst(text: string, decimal: DecimalMark): string {
	const thousands = decimal === ',' ? '.' : ',';
	return text.split(thousands).join('').replace(decimal, '.');
}

/**
 * The number a token holds, or `null` when it holds none.
 *
 * Null and never a guess: on figures that a person will act upon, an honest
 * refusal costs a correction and a wrong reading costs a decision.
 *
 * `decimal` settles what a token alone cannot. `1,234` is one thousand two
 * hundred and thirty-four on a Luxembourg page and one point two three four on a
 * Paris one, and no amount of looking at those five characters decides which -
 * only the document does, through `decimalMarkOf`. Left out, the count below
 * decides, which is right far more often than not and is still a guess.
 *
 * `null` is accepted and means the same as leaving it out, so that the two
 * compose without a word in between: `readNumber(raw, decimalMarkOf(text))` is
 * the whole idea, and a document that settled nothing must not force the caller
 * to write it differently.
 *
 * `brackets` says what brackets around the figure mean, and is left out on an
 * accounting page: `readNumber('(75016)')` is -75016 there, and
 * `readNumber('(75016)', null, 'punctuation')` is the postal code.
 */
export function readNumber(
	raw: string,
	decimal?: DecimalMark | null,
	brackets?: Brackets
): number | null {
	const read = normalisedBody(raw, decimal, brackets);
	if (read === null) return null;
	const value = Number.parseFloat(read.normalised);
	if (!Number.isFinite(value)) return null;
	return read.negative ? -value : value;
}

/** The sign peeled off and the separators rewritten, or null when the token
 *  carries no digit: what `readNumber` and `readDecimal` share before one of
 *  them converts and the other does not. */
function normalisedBody(
	raw: string,
	decimal?: DecimalMark | null,
	brackets?: Brackets
): { negative: boolean; normalised: string } | null {
	if (!raw) return null;
	const { negative, body } = stripSign(raw.trim(), brackets);
	const digits = body.replace(NOT_IN_NUMBER, '');
	if (!/\d/.test(digits)) return null;
	const figure = FIGURE.exec(digits)?.[0] ?? digits;
	const normalised = decimal ? normaliseAgainst(figure, decimal) : normaliseSeparators(figure);
	return { negative, normalised };
}

/** What `parseFloat` reads of a string: the digits it starts with, and the
 *  fraction behind one dot. Letters after them are left where they are. */
const LEADING_DECIMAL = /^(\d*)(?:\.(\d*))?/;

/** A walk and not `/0+$/`: that pattern backtracks quadratically on a long
 *  run of zeros, and the linter is right to refuse it. */
const withoutTrailingZeros = (digits: string): string => {
	let end = digits.length;
	while (end > 0 && digits[end - 1] === '0') end -= 1;
	return digits.slice(0, end);
};

/**
 * The number a token holds, written out exactly, or `null` when it holds none.
 *
 * `readNumber` gives a `number`, and a `number` holds fifteen significant
 * digits: `9007199254740993` and `9007199254740992` both come back as the
 * second, and a check built on that equality certifies a figure the page does
 * not print. Sixteen digits is a card number, a reference, a transaction
 * identifier - exactly the figures a model is most tempted to retype.
 *
 * This reads the same token the same way and stops before the conversion: the
 * sign, the integer without its leading zeros, the fraction without its
 * trailing ones. `readDecimal('1 234,50') === '1234.5'`, and two tokens that
 * name the same quantity give the same text whatever their notation, which is
 * all an equality needs. What is not a number to `readNumber` is not one here
 * either.
 */
export function readDecimal(
	raw: string,
	decimal?: DecimalMark | null,
	brackets?: Brackets
): string | null {
	const read = normalisedBody(raw, decimal, brackets);
	if (read === null) return null;
	const match = LEADING_DECIMAL.exec(read.normalised) as RegExpExecArray;
	if (match[1] === '' && !match[2]) return null;
	const integer = match[1].replace(/^0+/, '');
	const fraction = withoutTrailingZeros(match[2] ?? '');
	const magnitude = fraction === '' ? integer || '0' : `${integer || '0'}.${fraction}`;
	return read.negative && magnitude !== '0' ? `-${magnitude}` : magnitude;
}

/** A run of digits and the marks inside it. Not `numberToken`: that one reads
 *  ONE number and stops at the second comma of `48,275,477.16`, which is exactly
 *  the token this question needs whole. */
const DIGIT_RUN = /\d[\d.,]*\d/g;

/**
 * What one run says about which mark is the decimal one, or null when it says
 * nothing.
 *
 * Both marks: the rightmost is the decimal one, in every notation there is. One
 * mark repeated: it groups thousands, but only if every group it cuts is exactly
 * three digits - `31.12.2025` is a date and `1.0.1` is a version, and neither
 * votes. One mark once: decimal, unless what follows is exactly three digits, in
 * which case the run is `1,234` and answers nothing at all.
 */
function markOf(run: string): DecimalMark | null {
	const groups = (mark: DecimalMark): string[] => run.split(mark).slice(1);
	const commas = groups(',');
	const dots = groups('.');
	if (commas.length > 0 && dots.length > 0) {
		return run.lastIndexOf(',') > run.lastIndexOf('.') ? ',' : '.';
	}
	if (commas.length > 0) return decidedBy(commas, ',', '.');
	if (dots.length > 0) return decidedBy(dots, '.', ',');
	return null;
}

/** What the groups one mark cuts say about it: repeated over threes it groups
 *  thousands, so the decimal mark is the other one; used once before anything
 *  but three digits it is the decimal mark itself; anything else says nothing. */
function decidedBy(cut: string[], mark: DecimalMark, other: DecimalMark): DecimalMark | null {
	const grouped = cut.every((group) => group.length === THOUSANDS_GROUP);
	if (cut.length > 1) return grouped ? other : null;
	return grouped ? null : mark;
}

/**
 * Which mark this document puts before its decimals, or `null` when nothing in
 * it settles the question.
 *
 * The same question as the column cut, asked of numbers: a page is read by what
 * RECURS on it, not by what one token looks like. A single `1,234` is unreadable
 * by construction, but a document that also writes `1.234,56` has answered, and
 * one that writes `1,234,567` has answered the other way.
 *
 * Three kinds of evidence, none of which knows what a number means:
 * a token carrying both marks (the rightmost is the decimal one), a mark used
 * more than once (it groups thousands), and a mark followed by anything but
 * three digits (a group of thousands is exactly three).
 *
 * `null` is an answer, and the honest one: a caller that gets it should read the
 * document's own words - a report translated into another language keeps its
 * figures and changes their punctuation, and guessing there corrupts them
 * silently.
 */
export function decimalMarkOf(text: string): DecimalMark | null {
	let comma = 0;
	let dot = 0;
	for (const match of text.matchAll(DIGIT_RUN)) {
		const mark = markOf(match[0]);
		if (mark === ',') comma += 1;
		if (mark === '.') dot += 1;
	}
	if (comma === dot) return null;
	return comma > dot ? ',' : '.';
}

/**
 * Whether a number is grouped the way its document groups thousands.
 *
 * `readNumber` throws the separators away, which is right for reading one number
 * and wrong for deciding where two of them meet. `000 106 236 000,00` reads as a
 * perfectly good hundred and six million, so a cut made there is well formed and
 * still wrong: it leaves `1 300` where the report prints `1 300 000`.
 *
 * That is the shape of a silent lie. The value would still close its sector, so
 * the arithmetic never catches it, and a quantity nothing cross-checks is
 * precisely where a wrong figure survives. Measured on a real fund report before
 * this existed.
 *
 * The rule is the one every typesetter follows and none writes down: the first
 * group is one to three digits and does not begin with a zero, and every group
 * after it is exactly three. One group alone passes whatever its length, because
 * a quantity is often printed with no separator at all.
 *
 * `mark` is the DECIMAL mark, which is what `decimalMarkOf` returns: the
 * thousands separator is a space in French notation and the other mark in
 * English, and both are handled from that one answer.
 */
export function wellGrouped(written: string, mark: DecimalMark): boolean {
	/*
	 * At most one decimal mark, and digits behind it. Looking only at what
	 * precedes the first one would call `1,300,000.00` well grouped under a
	 * French mark, seeing nothing but the `1` in front - a pass on exactly the
	 * ambiguity this exists to refuse.
	 */
	// The thousands separator follows from the decimal one: a space in French
	// notation, the other mark in English.
	const separator = mark === ',' ? '\\s' : ',';
	const grouped = new RegExp(`^-?\\d{1,3}(?:${separator}\\d{3})+$`);
	const fraction = mark === ',' ? /,\d+$/ : /\.\d+$/;
	const integer = written.trim().replace(fraction, '');
	// One expression rather than a walk over the groups, and not for brevity: a
	// walk leaves branches no input reaches, and a branch no test can reach is a
	// branch nobody has read.
	return (/^-?\d+$/.test(integer) || grouped.test(integer)) && !/^-?0\d/.test(integer);
}

export interface FoundNumber {
	value: number;
	raw: string;
	/** Where it starts, so a caller can strip it or judge what it sits next to. */
	index: number;
}

/** Every number on a line, in order. `decimals` narrows the search to figures
 *  written with exactly that many - which is how a page tells a sum of money
 *  from a reference number without knowing what money is. `decimal` is the mark
 *  the document settled (`decimalMarkOf`), read as `readNumber` reads it. */
export function findNumbers(
	text: string,
	decimals?: number,
	decimal?: DecimalMark | null
): FoundNumber[] {
	const token = new RegExp(numberToken(decimals).source, 'g');
	const found: FoundNumber[] = [];
	for (const match of text.matchAll(token)) {
		const value = readNumber(match[0], decimal);
		if (value !== null) found.push({ value, raw: match[0], index: match.index });
	}
	return found;
}

/** True when the whole cell is one number and nothing else. What tells a cell
 *  of a figures column from a cell of prose that happens to quote one. */
export function isOnlyNumber(text: string, decimals?: number): boolean {
	const trimmed = text.trim();
	if (trimmed === '') return false;
	const match = numberToken(decimals).exec(trimmed);
	return match !== null && match[0].length === trimmed.length;
}

/** A calendar date, or null when the three numbers do not make one. Rolling
 *  over - a 31st in a 30-day month - is a misread, never a date. */
function makeDate(year: number, monthIndex: number, day: number): Date | null {
	if (monthIndex < 0 || monthIndex > 11 || day < 1 || day > 31) return null;
	// Two digits are this century. Left alone they would be the nineteen
	// hundreds, which is what `new Date(24, ...)` means and nobody writes.
	const fullYear = year < 100 ? year + 2000 : year;
	const date = new Date(fullYear, monthIndex, day);
	// Rolling over is the tell: a 31st in a 30-day month comes back as the 1st.
	if (date.getMonth() !== monthIndex || date.getDate() !== day) return null;
	return date;
}

/**
 * Lower-case and stripped of its accents, so a table of month names does not
 * have to carry every spelling of the same word. NFD splits a letter from its
 * accent, and `\p{M}` is what an accent is.
 *
 * Exported because it is not only the month table's business. PDF producers
 * disagree about accents, so any label read out of a document has to be folded
 * before it is compared - the same typographic problem `decimalMarkOf` answers
 * one field over, and no more about a domain than that one is. `\p{M}` and not
 * a hand-written range: it covers the marks a Latin range misses, and does not
 * need extending for the next alphabet.
 *
 * What it deliberately does not do is fold anything but accents. The eszett,
 * the Turkish dotless i and the Nordic letters are DIFFERENT letters, and a
 * caller who needs one folded knows something about its language that this
 * library does not.
 */
export const accentFree = (text: string): string =>
	text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');

const dayMonth = (first: number, second: number, notation: Notation): [number, number] =>
	notation.dateOrder === 'MDY' ? [second, first] : [first, second];

/**
 * The year of a delimited date: two digits, or four - contiguous, or split by
 * the space a broken text layer leaves behind.
 *
 * `{2,4}` accepted THREE contiguous digits, and nobody writes a year that way.
 * What produces them is the run this file already describes one field over: a
 * text layer breaks a glyph run apart, so a page printing `12/05/2026` arrives
 * as `12/05/202 6` and the old pattern read the year 202 - a confident date off
 * by eighteen centuries, and a length that left ` 6` at the head of the wording
 * the caller keeps. The named-month path was taught to read across that space
 * and to hold what it gathers to a plausible band; the delimited path, which
 * every statement and every invoice goes through, was not.
 *
 * THE TWO-DIGIT BRANCH COMES FIRST AND CLOSES ON A NON-DIGIT. Let the four-digit
 * branch try first and `25/01/26 1 234,56` gathers `26 1 2` across the amount:
 * `yearOf` rejects that run and a date that has always been read comes back
 * null. The ordering is the safety of this alternation, not a matter of style.
 *
 * The blanks are the ones that may sit INSIDE a number, so the tab is not among
 * them - it delimits columns, and welding a year to the next column is the
 * defect `GROUPS_THOUSANDS` exists to refuse.
 */
const delimitedYear = (bounded: boolean): string =>
	`(\\d{2}(?!\\d)|\\d(?:[${GROUPS_THOUSANDS}]?\\d){3}${bounded ? '(?!\\d)' : ''})`;
const DELIMITED_YEAR = delimitedYear(false);

const delimitedShape = (bounded: boolean): string =>
	`(\\d{1,2})[/\\-.](\\d{1,2})[/\\-.]${bounded ? delimitedYear(true) : DELIMITED_YEAR}`;
const DELIMITED = new RegExp(delimitedShape(false));
/**
 * The same shape, closed on both sides. `112/05/2026` carries no date: the
 * run starts three digits before the one a loose match would pick, and reading
 * 12 May out of it is a date nobody wrote. The lookbehind is not a boundary on
 * the first digit alone - a date glued to a figure on a flattened line is the
 * defect `numberToken` describes, seen from the other side.
 */
const DELIMITED_BOUNDED = new RegExp(`(?<!\\d)${delimitedShape(true)}`);

/** A delimited date anywhere in the text, read in the notation's order. */
export function readDate(text: string, notation: Notation): Date | null {
	const match = (notation.strictDates ? DELIMITED_BOUNDED : DELIMITED).exec(text);
	return match ? delimitedDate(match, notation) : null;
}

/** The day a delimited match names, or null when its numbers make none. */
function delimitedDate(match: RegExpExecArray, notation: Notation): Date | null {
	const [day, month] = dayMonth(Number(match[1]), Number(match[2]), notation);
	const year = yearOf(match[3]);
	if (year === null) return null;
	return makeDate(year, month - 1, day);
}

export interface LeadingDate {
	date: Date;
	/** How much of the text the date took, so the caller can strip it and keep
	 *  what follows - which on a table line is the wording. */
	length: number;
}

const ISO = /^(\d{4})-(\d{2})-(\d{2})/;
const ISO_BOUNDED = /^(\d{4})-(\d{2})-(\d{2})(?!\d)/;
const LEADING_DELIMITED = new RegExp(`^${delimitedShape(false)}`);
const LEADING_DELIMITED_BOUNDED = new RegExp(`^${delimitedShape(true)}`);
const LEADING_DAY_MONTH = /^(\d{1,2})[/\-.](\d{1,2})(?!\d)/;
/**
 * `\p{L}` and not a range of Latin letters: a month name is a word, in
 * whichever alphabet the document is set in.
 *
 * The suffix is the ordinal a document glues to the first of a month: French
 * prints `1er janvier`, English `1st January`. It is a suffix on the day and
 * never a month, so reading it is not guessing - and refusing it silently loses
 * a date the page states plainly, which is the failure that costs most.
 *
 * Only the two alphabets whose ordinals were measured are here. The Spanish and
 * Portuguese `1º` is the same shape and is deliberately left out: nothing has
 * been read that carries it, and a pattern nobody has exercised is a pattern
 * nobody has checked.
 */
const LEADING_NAMED = new RegExp(
	`^(\\d{1,2})(?:er|re|st|nd|rd|th|e)?\\s{1,4}([\\p{L}.]{3,12})\\.?\\s{1,4}(\\d(?:[${AROUND_NUMBER}]?\\d){3})`,
	'iu'
);

/**
 * The year those four digits hold, or null when they are not one.
 *
 * A text layer breaks a glyph run apart. `28 mai 202 6` is what `readTable`
 * produced on a real filing, from a page that prints `28 mai 2026`, and reading
 * through those spaces is a rule this file already applies to numbers:
 * `IN_NUMBER` exists for it, and `readNumber('202 6')` has always returned 2026.
 * A date reading the same run as no year at all was an inconsistency rather than
 * a policy.
 *
 * Digits gathered ACROSS a space are held to a plausible band and contiguous
 * ones are not, and that asymmetry is the whole safety of this. `25 janv. 1
 * 234,56` is a statement row carrying an amount and no year at all: its four
 * digits make 1234, which is a calendar year and never a date on such a page.
 * Trusting a repaired run as far as a whole one turns every amount printed after
 * a month name into a date, silently, on exactly the documents a consumer of
 * this library reads most. Contiguous digits behave as they always did, so no
 * reading that was right can start coming back different.
 */
const yearOf = (written: string): number | null => {
	if (/^\d{2}$|^\d{4}$/.test(written)) return Number(written);
	const year = Number(written.replace(/\D/g, ''));
	return year >= 1900 && year <= 2099 ? year : null;
};

/** A date, and the text it took, or null when the shape matched but the numbers
 *  do not make a day. */
const dateOfLength = (date: Date | null, length: number): LeadingDate | null =>
	date === null ? null : { date, length };

function fromIso(text: string, notation: Notation): LeadingDate | null {
	const match = (notation.strictDates ? ISO_BOUNDED : ISO).exec(text);
	if (!match) return null;
	return dateOfLength(
		makeDate(Number(match[1]), Number(match[2]) - 1, Number(match[3])),
		match[0].length
	);
}

function fromDelimited(text: string, notation: Notation): LeadingDate | null {
	const match = (notation.strictDates ? LEADING_DELIMITED_BOUNDED : LEADING_DELIMITED).exec(text);
	if (!match) return null;
	return dateOfLength(delimitedDate(match, notation), match[0].length);
}

function fromDayMonth(text: string, notation: Notation, year: number): LeadingDate | null {
	const match = LEADING_DAY_MONTH.exec(text);
	if (!match) return null;
	const [day, month] = dayMonth(Number(match[1]), Number(match[2]), notation);
	return dateOfLength(makeDate(year, month - 1, day), match[0].length);
}

function fromNamedMonth(text: string, notation: Notation): LeadingDate | null {
	const match = LEADING_NAMED.exec(text);
	if (!match || !notation.months) return null;
	const month = notation.months[accentFree(match[2]).replace('.', '')];
	if (month === undefined) return null;
	const year = yearOf(match[3]);
	if (year === null) return null;
	return dateOfLength(makeDate(year, month, Number(match[1])), match[0].length);
}

/**
 * The date a line starts with, and how long it is.
 *
 * `yearWhenMissing` is what a document without years on its rows is read
 * against - a statement dates its rows by day and month and states the year
 * once, at the top. Left out, a row without a year is not a date, which is the
 * honest answer when nothing says which year it belongs to.
 */
export function readLeadingDate(
	text: string,
	notation: Notation,
	yearWhenMissing?: number
): LeadingDate | null {
	const trimmed = text.trimStart();
	const skipped = text.length - trimmed.length;
	const found = leadingIn(trimmed, notation, yearWhenMissing);
	return found ? { date: found.date, length: skipped + found.length } : null;
}

/**
 * The four shapes a line may start with, tried in order. A shape that matches
 * but yields no calendar date lets the next one try - except, under
 * `strictDates`, when the line opens on a year the page wrote.
 *
 * `29/02/2025` read against `yearWhenMissing` 2024 took that path: the
 * delimited shape matched, the 29th of February 2025 is no day, and the
 * day-month shape then matched `29/02` alone and built the 29th of February
 * 2024 - a date the page does not state, in a year it names otherwise, with
 * `length` stopping short of the year it never read. The page STATED its year;
 * refusing is the only honest reading left.
 */
function leadingIn(text: string, notation: Notation, year?: number): LeadingDate | null {
	const withYear = fromIso(text, notation) ?? fromDelimited(text, notation);
	if (withYear) return withYear;
	if (notation.strictDates && statesAYear(text)) return null;
	return (
		(year === undefined ? null : fromDayMonth(text, notation, year)) ??
		fromNamedMonth(text, notation)
	);
}

/** Whether the line opens on a date written with its year, well formed or not.
 *  The loose shapes on purpose: `2026-01-250` and `12/05/20261` name a year
 *  too, and a line that does is not one to read a day and a month off. */
const statesAYear = (text: string): boolean => ISO.test(text) || LEADING_DELIMITED.test(text);
