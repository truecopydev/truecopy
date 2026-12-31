/*
 * The door: the only way from bytes to rows.
 *
 * What lives here forces, and it forces for a reason no interface can match -
 * there is no other route. A size cap, a page cap, a deadline, the engine
 * released, the engine loaded on demand, and the legacy build so that the whole
 * chain can be exercised outside a browser.
 *
 * No byte leaves the process.
 */

import type { Document, PositionedItem, TextPage } from './document.js';
import { documentFrom, documentFromText, pageFrom } from './layout.js';
import { SAME_ROW_TOLERANCE } from './same-row.js';
import { documentFromDocx, documentFromOdt } from './office.js';
import { looksLikeArchive, UnreadableArchive } from './zip.js';

/**
 * Why a document could not be opened. Named, never only worded: this library
 * says which rule broke and the application writes the sentence in its own
 * voice. A message alone would force an application speaking anything but
 * English to keep a copy of this whole file.
 */
export type Unreadable =
	| 'empty'
	| 'too-big'
	/** A PDF carrying no text at all: a scan, a photo. */
	| 'no-text'
	/** The deadline ran out. */
	| 'too-slow'
	/**
	 * Bytes that are not text and not a document this library opens: an image, a
	 * program, an archive that is not a `.docx` or a `.odt`, a spreadsheet.
	 *
	 * It exists because of what used to happen instead. Anything that was not a
	 * PDF was decoded as text, so a `.docx` - a ZIP - came back as eleven hundred
	 * rows of mojibake, confidently, with no doubt raised anywhere. A reading
	 * that cannot be trusted is refused, and a container is refused before it is
	 * read, not after a reader has found columns in it.
	 */
	| 'binary'
	/**
	 * There is no PDF engine to read with: `pdfjs-dist` is not installed and
	 * none was passed in `options.pdfjs`.
	 *
	 * Named apart from `not-opened` because the two send whoever reads them in
	 * opposite directions. Under one message the answer is "install the
	 * engine"; under the other it is "find the password of a file that has
	 * none". A caller told the wrong one looks for a lock that does not exist,
	 * and an agent told the wrong one writes that the document is protected.
	 */
	| 'no-engine'
	/** The engine would not open it: password-protected, damaged. */
	| 'not-opened';

/** A document this reader will not open. The `reason` is for the code, the
 *  message for whoever has no application to write the sentence for them. */
export class UnreadableDocument extends Error {
	readonly reason: Unreadable;

	/*
	 * `reason` and not `cause`: Error already has a `cause`, and it means the
	 * error underneath this one. Two meanings on one name is how a catch block
	 * ends up reading the wrong thing.
	 */
	constructor(reason: Unreadable, message: string, options?: ErrorOptions) {
		super(message, options);
		this.reason = reason;
	}
}

export interface Limits {
	/** Past this it is not the document expected: refuse rather than freeze the tab. */
	maximumBytes: number;
	maximumPages: number;
	/**
	 * A read that never returns leaves the screen on "reading the file..." for
	 * ever, with no button, no message and no way out - the one state from which
	 * a person cannot even fall back on typing it in.
	 */
	deadlineMilliseconds: number;
}

/**
 * What protects a browser tab, and nothing beyond it.
 *
 * 20 MB, 40 pages and 30 seconds are sized for a file a person just dropped on
 * a page and is waiting on. They are deliberately too small for an ingestion:
 * two consumers reading annual reports settled on 80 to 200 MB and 600 to 2000
 * pages, and a script that keeps these defaults refuses its own corpus with
 * `too-large`. Raise them explicitly rather than reading a refusal as an
 * unreadable document.
 */
export const DEFAULT_LIMITS: Limits = {
	maximumBytes: 20 * 1024 * 1024,
	maximumPages: 40,
	deadlineMilliseconds: 30_000
};

export interface OpenOptions extends Partial<Limits> {
	/**
	 * Read a raised ordinal or footnote marker as part of its line, instead of
	 * as a line of its own. Off unless asked for.
	 *
	 * A superscript's baseline sits a few points above the line it belongs to,
	 * which is more than the tolerance that groups items into rows: it became a
	 * row of its own, and rows come out top to bottom, so it was emitted BEFORE
	 * the words it belongs to - "er Resultat du 1 semestre 2026". On, it joins
	 * that line and lands where the page prints it.
	 *
	 * It moves row text, so it arrives as a knob and not as a new default: a
	 * reader whose patterns learned the split form keeps it until its own bench
	 * says otherwise. A source with no glyph geometry - a paste, a CSV, a .docx -
	 * reports no height and is unaffected.
	 */
	superscripts?: boolean;
	/**
	 * Space the text of a row as the page printed it. Off unless asked for.
	 *
	 * An engine breaks a line into items wherever glyph spacing changes, and a
	 * page of prose has no columns, so a boundary found there can fall between
	 * two items of one number. A dividend release set justified read
	 * "un dividende de 1\t4,30 euros" for a printed 14,30, and "20\t25le
	 * paiement" for "2025 le paiement". On, the gap decides first: items that
	 * touch are joined whatever the cut says, items printed apart keep the tab
	 * between two columns and take a space inside one.
	 *
	 * It is meant for prose. Two columns set so tight that their figures touch
	 * would be joined as well, so a table is still read from its cells, which
	 * this does not move. It changes `document.text` and the text of a row, so
	 * it arrives as a knob and not as a new default. A source with no measured
	 * width - a paste, a CSV, a .docx - reads as before.
	 */
	measuredText?: boolean;
	/**
	 * Place each item where the page DISPLAYS it, with the page's own rotation
	 * applied, instead of where its content stream wrote it. Off unless asked
	 * for.
	 *
	 * A landscape table is often printed sideways on a portrait page that
	 * carries `/Rotate 90`: every viewer turns it upright, and a reader sees
	 * rows. The text content does not: its coordinates are the content stream's,
	 * so a whole column of the displayed table shares one baseline and comes
	 * back as ONE item, and the rows of the page are its columns. Measured on
	 * the fee annexes of a life-insurance contract: 199 such pages, 11 283
	 * holdings, not one row that held its own figures; the same pages with the
	 * rotation applied, 968 rows of 973 did.
	 *
	 * On, `x` and `y` are read in the displayed frame, `y` still rising up the
	 * page, and `width` and `height` of the page already were. A page that
	 * carries no rotation reads exactly as before, to the same numbers. It
	 * moves every coordinate of a rotated page, so it arrives as a knob: a
	 * reader whose patterns learned the welded column keeps it until its own
	 * bench says otherwise. An engine that reports no `transform` on its
	 * viewport leaves the items where they were.
	 */
	rotatedPages?: boolean;
	/**
	 * Where the pdf.js worker lives, when the caller wants one.
	 *
	 * The caller supplies it and this library never resolves it, because every
	 * bundler spells that resolution differently - Vite wants an import with a
	 * `?url` suffix, webpack wants `new URL(..., import.meta.url)`, a plain page
	 * wants a path it can serve. Picking one here would lock every caller into
	 * that bundler for the sake of one line.
	 *
	 * Left out, pdf.js runs inline on the calling thread: slower on a long
	 * document, correct everywhere, and the only thing that works in Node - which
	 * is what makes the whole chain testable outside a browser.
	 */
	workerSrc?: string;
	/**
	 * The pdf.js module to read with. Left out, the legacy build is imported on
	 * demand.
	 *
	 * It is an option because the two builds answer to two different masters. The
	 * legacy one runs in Node, so the chain from real bytes to a parsed row can be
	 * tested; the modern one is smaller - measured at over a hundred kilobytes
	 * brotli in one bundle - which decides it for a reader under a byte budget.
	 * Neither choice is right for both, so neither is made here.
	 */
	pdfjs?: PdfEngine;
	/**
	 * Which pages to open at all. Left out, every page up to `maximumPages`.
	 *
	 * `maximumPages` cuts at the END and only there, which is the wrong end of a
	 * long document: an annual report prints its portfolio from page 313 to page
	 * 1427, and reading the first 40 pages of it reads a cover, a letter and an
	 * auditor's opinion. Opening the engine on a page is what a reading costs -
	 * measured at 99 % of it on a 381-page report - so a page nobody wants is
	 * better not opened than opened and dropped.
	 *
	 * The pages that are kept keep the number the document gives them: a finding
	 * about page 313 says 313, whether or not page 312 was opened. `maximumPages`
	 * then counts the pages OPENED, so it still bounds the work.
	 */
	keepPage?: (pageNumber: number) => boolean;
	/**
	 * Where pdf.js finds its standard font pack, and its character maps.
	 *
	 * The interface could not carry these, so no reader could pass them, which is
	 * a gap worth closing on its own. What it is NOT is a repair for garbled
	 * text, and that deserves saying because the warning invites the mistake.
	 *
	 * MEASURED, on 125 real annual reports: pdf.js prints `Ensure that the
	 * standardFontDataUrl API parameter is provided` on every one of them, three
	 * come back with genuinely broken text (`difOciqe e defa..abqe` where the page
	 * prints a French sentence), and passing the pack changes **not one character
	 * of any of them**. The corruption is a subsetted font whose `ToUnicode` map
	 * is absent or wrong: the glyphs are embedded, their mapping to characters is
	 * not, and a pack of STANDARD fonts has nothing to say about a custom one.
	 *
	 * So this silences a warning and serves a document that really does use an
	 * unmapped standard font. It does not rescue a document like those three, and
	 * nothing here can: that text is lost at the source.
	 *
	 * The URL is the caller's to resolve, for the same reason as `workerSrc`: the
	 * pack ships inside `pdfjs-dist` and every bundler spells the path
	 * differently. Nothing here guesses one.
	 *
	 *     // Node
	 *     const url = new URL('./node_modules/pdfjs-dist/standard_fonts/', import.meta.url).href;
	 *     await openDocument(file, { pdfjs, standardFontDataUrl: url });
	 */
	standardFontDataUrl?: string;
	/** Where pdf.js finds its character maps, for a document written in a CJK
	 *  encoding. Same reasoning as `standardFontDataUrl`, and `cMapPacked` is
	 *  true for the maps `pdfjs-dist` ships. */
	cMapUrl?: string;
	cMapPacked?: boolean;
}

/**
 * What this library needs of a PDF engine, and nothing more.
 *
 * Structural on purpose: both pdf.js builds satisfy it without knowing this
 * type exists, and so would another engine. Naming the module would have made
 * a hard dependency out of an optional one.
 */
export interface PdfEngine {
	/**
	 * `data` is what this library needs. The two font parameters are optional
	 * here and passed through untouched: pdf.js reads them, nothing in this file
	 * does, and an engine that ignores them still satisfies this type.
	 */
	getDocument(source: {
		data: Uint8Array;
		standardFontDataUrl?: string;
		cMapUrl?: string;
		cMapPacked?: boolean;
	}): {
		promise: Promise<PdfFile>;
		destroy(): Promise<void>;
	};
	GlobalWorkerOptions: { workerSrc: string };
}

interface PdfFile {
	numPages: number;
	getPage(pageNumber: number): Promise<PdfPage>;
}

interface PdfPage {
	getViewport(parameters: { scale: number }): {
		width: number;
		height: number;
		/** The page-to-device matrix, when the engine has one; pdf.js does. */
		transform?: number[];
	};
	getTextContent(): Promise<{ items: unknown[] }>;
	cleanup(): void;
}

/** Anything a cancel may return that settles later. */
const isThenable = (value: unknown): value is PromiseLike<unknown> =>
	typeof (value as { then?: unknown } | null)?.then === 'function';

/**
 * Bound a promise in time. The timer is always cleared, even when the read wins
 * the race: a forgotten timer keeps the process awake and fails tests long
 * after they passed.
 *
 * `onExpire` runs when the deadline is reached. Refusing only stops the
 * WAITING: the work goes on unless something stops it, and a caller that
 * retries piles up engines that never end. Pass what cancels the work.
 *
 * The refusal is settled BEFORE the cancel runs. A cancel that settles the work
 * at once would otherwise win the race with the work's own error, and the
 * caller would read "aborted" where the answer is `too-slow`. A cancel that
 * throws, or that returns a promise which rejects, rides on the refusal as its
 * `cause` and never escapes: under Node an unhandled rejection ends the process.
 */
export async function withDeadline<T>(
	work: Promise<T>,
	milliseconds = DEFAULT_LIMITS.deadlineMilliseconds,
	onExpire?: () => unknown
): Promise<T> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	const tooLong = new Promise<never>((_, reject) => {
		timer = setTimeout(() => {
			const refusal = new UnreadableDocument('too-slow', 'This document does not finish opening.');
			reject(refusal);
			const blame = (failure: unknown): void => {
				Object.defineProperty(refusal, 'cause', { value: failure, configurable: true });
			};
			try {
				// Any thenable, not only a native promise: a cancel from another
				// promise library rejects just as unhandled.
				const stopping = onExpire?.();
				if (isThenable(stopping)) Promise.resolve(stopping).catch(blame);
			} catch (failure) {
				blame(failure);
			}
		}, milliseconds);
	});
	try {
		return await Promise.race([work, tooLong]);
	} finally {
		clearTimeout(timer);
	}
}

/**
 * A pdf.js text content into positioned items. Pure, and exported on purpose:
 * it is the one step between the engine and this library's own data, so a test
 * driving a real engine over real bytes calls it to prove the chain joins up.
 *
 * Items with no text are dropped here rather than downstream. An empty fragment
 * has an x, and an x it has no business voting with: it would open a column of
 * nothing.
 */
export function positionedItems(items: unknown[], frame?: DisplayedFrame): PositionedItem[] {
	const placed: PositionedItem[] = [];
	for (const raw of items) {
		if (typeof raw !== 'object' || raw === null || !('str' in raw)) continue;
		const item = raw as {
			str: string;
			transform: number[];
			width?: number;
			height?: number;
		};
		if (item.str.trim() === '') continue;
		// transform = [a, b, c, d, e, f]; e is x, f is the baseline.
		/*
		 * The height only appears when the engine reported one. Writing a zero
		 * instead would change the SHAPE of every item a caller ever compared,
		 * and a consumer asserting an exact item goes red for a field it has no
		 * use for - measured on one when this was added. A paste, a CSV and a
		 * .docx carry no glyph box and keep exactly the item they had.
		 */
		const scale = frame ? scaleOf(frame) : 1;
		const height = (item.height ?? 0) * scale;
		const [x, y] =
			frame && !isUpright(frame)
				? displayedOrigin(item.transform, frame)
				: originOf(item.transform, scale);
		placed.push({
			text: item.str,
			x,
			y,
			width: (item.width ?? 0) * scale,
			...(height > 0 ? { height } : {})
		});
	}
	return placed;
}

/**
 * The frame a page is displayed in: the engine's page-to-device matrix and the
 * displayed height, which turns device rows (counted downwards) back into
 * baselines that rise up the page as every other item's does.
 */
export interface DisplayedFrame {
	transform: number[];
	height: number;
}

const originOf = (transform: number[], scale = 1): [number, number] => [
	transform[4] * scale,
	transform[5] * scale
];

/**
 * A frame that turns nothing: the plain flip of an unrotated page. Its offset
 * is the CropBox origin, which would shift every item of an ordinary page, so
 * such a page keeps the content stream's own numbers, at the frame's scale
 * only (1 unless a `/UserUnit` says otherwise, as on a turned page).
 */
const isUpright = ({ transform: [a, b, c, d] }: DisplayedFrame): boolean =>
	a > 0 && b === 0 && c === 0 && d < 0;

/** The frame's scale (a `/UserUnit`, a caller's own), applied to sizes as to positions. */
const scaleOf = ({ transform: [a, b] }: DisplayedFrame): number => Math.hypot(a, b);

/**
 * Where an item lands once the page is turned the way it is displayed.
 *
 * The two matrices compose as pdf.js's own `Util.transform` does, and the
 * device y, counted from the top, is folded back under the displayed height.
 * On an unrotated page the matrix is a plain flip, `[1, 0, 0, -1, 0, height]`,
 * and the fold undoes it exactly: the numbers come back untouched.
 */
function displayedOrigin(item: number[], frame: DisplayedFrame): [number, number] {
	const [a, b, c, d, e, f] = frame.transform;
	const x = a * item[4] + c * item[5] + e;
	const deviceY = b * item[4] + d * item[5] + f;
	return [x, frame.height - deviceY];
}

/** Folded into a quarter turn: a page turned by 90 leans no more than one upright. */
const leanOf = ([a, b]: number[]): number => {
	const degrees = (Math.atan2(b, a) * 180) / Math.PI;
	return degrees - 90 * Math.round(degrees / 90);
};

/**
 * The lean of a page's lines, or nothing when it moves no row.
 *
 * The median of its items, so a slanted watermark says nothing of the page.
 * Rows are cut on height alone: past the tolerance they are cut with, the end
 * of a line is read on the next one, every cell well formed.
 */
function slantOf(items: unknown[], placed: PositionedItem[]): number | undefined {
	const leans = items
		.filter((item) => /\S/.test(String((item as { str?: unknown }).str ?? '')))
		.map((item) => leanOf((item as { transform: number[] }).transform))
		.sort((one, other) => one - other);
	const lean = leans[Math.floor(leans.length / 2)] ?? 0;
	const left = placed.reduce((least, { x }) => Math.min(least, x), Infinity);
	const right = placed.reduce((most, { x }) => Math.max(most, x), -Infinity);
	const rise = Math.abs(Math.tan((lean * Math.PI) / 180)) * (right - left);
	return rise > SAME_ROW_TOLERANCE ? lean : undefined;
}

/**
 * Whether the bytes open on a PDF header, whatever the file is called.
 *
 * A download saved without its extension, or a Blob with no type, was refused
 * as an image, and an uncompressed PDF was read as a paste of its own source.
 */
const opensAsPdf = (data: ArrayBuffer): boolean =>
	new TextDecoder('latin1').decode(data.slice(0, 5)) === '%PDF-';

/** What a `.docx` says it is, when the browser knows. */
const WORD_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

/** And what a `.odt` says it is. */
const OPENDOCUMENT_TYPE = 'application/vnd.oasis.opendocument.text';

/**
 * Whether these bytes are text at all.
 *
 * A NUL byte is the test every tool that has to guess uses, and it is the right
 * one: no text encoding this decoder reads puts a NUL in the middle of a
 * sentence, and every binary format has one in its first kilobytes. The whole
 * prefix is scanned rather than the first bytes only, because a JPEG opens on
 * printable characters and a program often does too.
 */
function looksLikeText(bytes: Uint8Array): boolean {
	const prefix = bytes.subarray(0, 8192);
	return !prefix.includes(0);
}

/** The label to decode with, when the file says so itself. A byte order mark is
 *  the only self-declaration a plain text file carries, and decoding UTF-16 as
 *  UTF-8 is how a perfectly good export comes back as one NUL-riddled line. */
function encodingOf(bytes: Uint8Array): 'utf-8' | 'utf-16le' | 'utf-16be' | null {
	if (bytes[0] === 0xff && bytes[1] === 0xfe) return 'utf-16le';
	if (bytes[0] === 0xfe && bytes[1] === 0xff) return 'utf-16be';
	return looksLikeText(bytes) ? 'utf-8' : null;
}

/**
 * Which office format this archive says it is, or nothing.
 *
 * THE EXTENSION DECIDES, NOT THE ZIP SIGNATURE: `.xlsx`, `.pptx` and `.ods` are
 * the same container, and opening one of them as a text document would find no
 * body and say the file was damaged - which sends whoever reads that looking
 * for a repair that will never work.
 */
function officeFormatOf(file: File): 'docx' | 'odt' | null {
	if (file.type === WORD_TYPE || /\.docx$/i.test(file.name)) return 'docx';
	if (file.type === OPENDOCUMENT_TYPE || /\.odt$/i.test(file.name)) return 'odt';
	return null;
}

/** A word processing document, or the refusal that names what this really is. */
async function openOffice(bytes: Uint8Array, file: File, limits: Limits): Promise<Document> {
	const format = officeFormatOf(file);
	if (format === null) {
		throw new UnreadableDocument(
			'binary',
			'This file is an archive, not a document. Of the office formats I read .docx and .odt, and nothing else.'
		);
	}
	try {
		const read = format === 'docx' ? documentFromDocx : documentFromOdt;
		const document = await withDeadline(
			read(bytes, file.name, limits.maximumBytes),
			limits.deadlineMilliseconds
		);
		if (document.text.trim() === '') {
			throw new UnreadableDocument(
				'no-text',
				'This document carries no text: what it holds is most likely images.'
			);
		}
		return document;
	} catch (error) {
		if (error instanceof UnreadableDocument) throw error;
		if (error instanceof UnreadableArchive) {
			if (error.reason === 'entry-absent') {
				throw new UnreadableDocument(
					'binary',
					'This file is an archive with no word processing document in it.',
					{ cause: error }
				);
			}
			if (error.reason === 'entry-too-big') {
				throw new UnreadableDocument('too-big', 'This document holds more than expected.', {
					cause: error
				});
			}
		}
		throw new UnreadableDocument(
			'not-opened',
			'I could not open this document. If it is password-protected, save an unprotected copy.',
			{ cause: error }
		);
	}
}

/** Open a dropped file. The only path. The document carries the digest of the bytes it was read from. */
export async function openDocument(file: File, options: OpenOptions = {}): Promise<Document> {
	const limits = { ...DEFAULT_LIMITS, ...options };
	if (typeof file?.arrayBuffer !== 'function') {
		throw new TypeError(
			'truecopy reads a File, not a path or a buffer: in Node, new File([await readFile(path)], path).'
		);
	}
	if (file.size === 0) throw new UnreadableDocument('empty', 'This file is empty.');
	if (file.size > limits.maximumBytes) {
		const megabytes = Math.round(limits.maximumBytes / 1048576);
		throw new UnreadableDocument('too-big', `This file is over ${megabytes} MB.`);
	}
	const data = await file.arrayBuffer();
	// Before the engine sees the bytes: pdf.js may transfer the buffer to its worker and leave it empty.
	const digest = await sha256Hex(data);
	return { ...(await openBytes(data, file, limits, options)), digest };
}

/** Lowercase hex SHA-256, through Web Crypto: the same in a browser and in Node, with no dependency. */
async function sha256Hex(data: ArrayBuffer): Promise<string> {
	const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
	return Array.from(hash, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function openBytes(
	data: ArrayBuffer,
	file: File,
	limits: Limits,
	options: OpenOptions
): Promise<Document> {
	const looksLikePdf =
		file.type === 'application/pdf' || /\.pdf$/i.test(file.name) || opensAsPdf(data);
	if (!looksLikePdf) {
		const bytes = new Uint8Array(data);
		if (looksLikeArchive(bytes)) return openOffice(bytes, file, limits);
		const encoding = encodingOf(bytes);
		if (encoding === null) {
			throw new UnreadableDocument(
				'binary',
				'This file is not text: it is an image, a program, or a format I do not read.'
			);
		}
		return documentFromText(new TextDecoder(encoding).decode(bytes), file.name);
	}

	const run: PdfRun = { expired: false };
	try {
		const document = await withDeadline(
			pagesFromPdf(data, file.name, limits, options, run),
			limits.deadlineMilliseconds,
			() => {
				run.expired = true;
				// The refusal is already on its way; a destroy that fails on top of it has nobody left to tell.
				run.stop?.().catch(() => undefined);
			}
		);
		if (document.text.trim() === '') {
			throw new UnreadableDocument(
				'no-text',
				'This PDF carries no text: it is most likely a scan or a photo.'
			);
		}
		return document;
	} catch (error) {
		// Refusals already named (blank page, deadline) pass through as they are;
		// everything else is the engine saying no, for a reason it does not share.
		if (error instanceof UnreadableDocument) throw error;
		throw new UnreadableDocument(
			'not-opened',
			'I could not open this PDF. If it is password-protected, save an unprotected copy.',
			{ cause: error }
		);
	}
}

/**
 * The engine this library falls back on, or a refusal that names the reason.
 *
 * `pdfjs-dist` is a peer, not a dependency: a caller reading pastes and CSV
 * should not download a PDF engine, and a caller under a byte budget wants to
 * choose its build. The cost of that choice is this failure mode, and it has
 * to be told apart from a file that will not open - otherwise the message
 * sends people looking for a password on a document that has none.
 */
async function loadDefaultEngine(): Promise<PdfEngine> {
	try {
		return (await import('pdfjs-dist/legacy/build/pdf.mjs')) as PdfEngine;
	} catch (error) {
		/*
		 * Outside coverage, and it is the one honest way: this branch runs only
		 * when `pdfjs-dist` is absent, and it is present here - the suite reads
		 * real PDFs with it. Uninstalling it for the length of one test would
		 * take down every other PDF test in the file. The refusal it throws is
		 * covered instead by a test that builds it directly.
		 */
		/* v8 ignore next 5 */
		throw new UnreadableDocument(
			'no-engine',
			'No PDF engine: install pdfjs-dist, or pass one as the `pdfjs` option.',
			{ cause: error }
		);
	}
}

/** How many page numbers a PDF read walks before it lets a timer run. */
const YIELD_EVERY_PAGES = 4096;

function nextTurn(): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, 0));
}

/** What the deadline needs to stop a PDF read rather than walk away from it. */
interface PdfRun {
	expired: boolean;
	stop?: () => Promise<void>;
}

/** Destroy the loading task once, whichever of the deadline and the read gets there first. */
function stopperOf(task: { destroy(): Promise<void> }): () => Promise<void> {
	let stopping: Promise<void> | undefined;
	return () => (stopping ??= task.destroy());
}

async function pagesFromPdf(
	data: ArrayBuffer,
	name: string,
	limits: Limits,
	options: OpenOptions,
	run: PdfRun
): Promise<Document> {
	/*
	 * The legacy build by default, and it is a deliberate choice: the modern one
	 * refuses to run outside a browser, which would make this function untestable.
	 * A caller under a byte budget passes the modern one in - see `pdfjs` on
	 * OpenOptions, where that trade is weighed.
	 */
	const pdfjs = options.pdfjs ?? (await loadDefaultEngine());
	// The engine may arrive after the deadline: a task created now would have
	// nobody left to destroy it, and every retry would add one.
	if (run.expired)
		throw new UnreadableDocument('too-slow', 'This document does not finish opening.');

	/*
	 * The worker exists only in a browser, and only when the caller resolved its
	 * URL for us. Outside one, pdf.js falls back to running inline on its own,
	 * which is exactly what a test wants - and that is why this line, and only
	 * this one, sits outside coverage.
	 */
	/* v8 ignore next */
	if (options.workerSrc !== undefined) pdfjs.GlobalWorkerOptions.workerSrc = options.workerSrc;

	// The loading task is kept, not just the document: the task is what carries
	// destroy(), and destroy() is what stops the worker.
	/*
	 * The font parameters go through only when the caller gave them. Passing
	 * `undefined` is not the same as leaving a key out for pdf.js: it takes the
	 * key as given and resolves it against its own base, which is a path that
	 * does not exist outside a browser.
	 */
	const task = pdfjs.getDocument({
		data: new Uint8Array(data),
		...(options.standardFontDataUrl === undefined
			? {}
			: { standardFontDataUrl: options.standardFontDataUrl }),
		...(options.cMapUrl === undefined ? {} : { cMapUrl: options.cMapUrl }),
		...(options.cMapPacked === undefined ? {} : { cMapPacked: options.cMapPacked })
	});
	const stop = stopperOf(task);
	run.stop = stop;
	try {
		const { pages, pagesUnread } = await readPages(await task.promise, limits, options, run);
		const document = documentFrom(pages, 'pdf', name);
		return pagesUnread === 0 ? document : { ...document, pagesUnread };
	} finally {
		await stop();
	}
}

/**
 * Open the pages a read wants, up to the cap, and count those the cap left.
 * The cap counts the pages OPENED, so it bounds the work whichever pages are
 * asked for. Skipping is what costs nothing: a page that is never opened is
 * never laid out, and that is the whole saving.
 */
async function readPages(
	pdf: PdfFile,
	limits: Limits,
	options: OpenOptions,
	run: PdfRun
): Promise<{ pages: TextPage[]; pagesUnread: number }> {
	const pages: TextPage[] = [];
	const wanted = options.keepPage ?? (() => true);
	let pagesUnread = 0;
	for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
		// A page count is whatever the file declares, so a skipping loop can
		// run long without awaiting anything: let the deadline in now and then.
		if (pageNumber % YIELD_EVERY_PAGES === 0) await nextTurn();
		if (run.expired) break;
		const full = pages.length >= limits.maximumPages;
		if (full && options.keepPage === undefined) {
			return { pages, pagesUnread: pdf.numPages - pageNumber + 1 };
		}
		if (!wanted(pageNumber)) continue;
		if (full) {
			pagesUnread += 1;
			continue;
		}
		pages.push(await textPageOf(pdf, pageNumber, options, run));
	}
	return { pages, pagesUnread };
}

function abandoned(page: PdfPage): never {
	page.cleanup();
	throw new UnreadableDocument('too-slow', 'This document does not finish opening.');
}

async function textPageOf(
	pdf: PdfFile,
	pageNumber: number,
	options: Pick<OpenOptions, 'superscripts' | 'rotatedPages' | 'measuredText'>,
	run: PdfRun
): Promise<TextPage> {
	// An engine whose cancel does not reject what is in flight still answers
	// after the refusal: each answer is checked before more work is asked of it.
	const page = await pdf.getPage(pageNumber);
	if (run.expired) return abandoned(page);
	const viewport = page.getViewport({ scale: 1 });
	const content = await page.getTextContent();
	if (run.expired) return abandoned(page);
	const frame =
		options.rotatedPages && viewport.transform
			? { transform: viewport.transform, height: viewport.height }
			: undefined;
	const items = positionedItems(content.items, frame);
	const text = pageFrom(
		pageNumber,
		viewport.width,
		viewport.height,
		items,
		options.superscripts ?? false,
		options.measuredText ?? false
	);
	const slant = slantOf(content.items, items);
	page.cleanup();
	return slant === undefined ? text : { ...text, slant };
}
