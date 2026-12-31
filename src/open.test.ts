import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
	DEFAULT_LIMITS,
	UnreadableDocument,
	openDocument,
	positionedItems,
	withDeadline,
	type OpenOptions,
	type PdfEngine
} from './open.js';
import { readTable } from './table.js';
import { explainDocument } from './explain.js';
import { docxWithBody, docxWithText, odtWithText, pdfWithPages, pdfWithText } from './kit.js';

describe('withDeadline', () => {
	it('lets a read that finishes through', async () => {
		await expect(withDeadline(Promise.resolve('read'), 50)).resolves.toBe('read');
	});

	it('still refuses when the cancel it was given throws', async () => {
		// A throw inside the timer would escape the promise: the caller would wait
		// for ever, and under Node the process would end.
		const broken = new Error('cannot cancel');
		const refused = withDeadline(new Promise<string>(() => {}), 5, () => {
			throw broken;
		});
		await expect(refused).rejects.toMatchObject({ reason: 'too-slow', cause: broken });
	});

	it('answers too-slow even when the cancel settles the work at once', async () => {
		// The cancel rejects the work synchronously. Settled after it, the refusal
		// would lose the race to the work's own "aborted".
		const handle: { abort?: (reason: Error) => void } = {};
		const work = new Promise<string>((_, reject) => {
			handle.abort = reject;
		});
		const refused = withDeadline(work, 5, () => handle.abort?.(new Error('aborted')));
		await expect(refused).rejects.toMatchObject({ reason: 'too-slow' });
	});

	it('keeps a cancel that rejects later from escaping, and names it', async () => {
		const late = new Error('destroy failed');
		const refusal = await withDeadline(new Promise<never>(() => {}), 5, () =>
			Promise.reject(late)
		).catch((error: unknown) => error as UnreadableDocument);
		expect(refusal.reason).toBe('too-slow');
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(refusal.cause).toBe(late);
	});

	it('catches a cancel that returns a thenable rather than a native promise', async () => {
		const late = new Error('destroy failed');
		const thenable = { then: (_: unknown, reject: (reason: Error) => void) => reject(late) };
		const refusal = await withDeadline(new Promise<never>(() => {}), 5, () => thenable).catch(
			(error: unknown) => error as UnreadableDocument
		);
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(refusal.cause).toBe(late);
	});

	it('gives up on a read that never returns', async () => {
		// Without this bound the screen stays on "reading the file..." with no
		// button, no message and no way out.
		await expect(withDeadline(new Promise<string>(() => {}), 20)).rejects.toBeInstanceOf(
			UnreadableDocument
		);
	});
});

describe('openDocument', () => {
	it('refuses an empty file', async () => {
		await expect(openDocument(new File([], 'empty.pdf'))).rejects.toThrow(/empty/);
	});

	it('refuses an oversized file, and says the cap', async () => {
		const huge = new File(['x'], 'huge.pdf');
		Object.defineProperty(huge, 'size', { value: DEFAULT_LIMITS.maximumBytes + 1 });
		await expect(openDocument(huge)).rejects.toThrow(/20 MB/);
	});

	it('reads a text file without loading the PDF engine', async () => {
		const document = await openDocument(new File(['a\nb'], 'list.csv', { type: 'text/csv' }));
		expect(document.origin).toBe('text');
		// One page: a paste was never paginated. Two rows, and they keep their text.
		expect(document.pages).toHaveLength(1);
		expect(document.pages[0].rows.map((row) => row.text)).toEqual(['a', 'b']);
	});

	it('names the bytes it read with their SHA-256', async () => {
		const csv = await openDocument(new File(['abc'], 'abc.csv', { type: 'text/csv' }));
		// The published SHA-256 test vector for "abc".
		expect(csv.digest).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
	});

	it('hashes a PDF before the engine can take its buffer, the same bytes the same digest', async () => {
		const pdf = pdfWithText([{ word: 'Year', x: 50, y: 750 }]);
		const expected = createHash('sha256').update(pdf).digest('hex');
		const first = await openDocument(new File([pdf], 'a.pdf', { type: 'application/pdf' }));
		const again = await openDocument(new File([pdf], 'renamed.pdf', { type: 'application/pdf' }));
		// A digest taken after pdf.js transferred the buffer would be the hash of zero bytes.
		expect(first.digest).toBe(expected);
		expect(again.digest).toBe(expected);
	});

	it('extracts a real PDF, from the bytes to the rows', async () => {
		const pdf = pdfWithText([
			{ word: 'Year', x: 50, y: 750 },
			{ word: 'Qtr', x: 430, y: 750 },
			{ word: '2018', x: 50, y: 700 },
			{ word: '2', x: 430, y: 700 }
		]);
		const document = await openDocument(new File([pdf], 'record.pdf', { type: 'application/pdf' }));
		expect(document.origin).toBe('pdf');
		expect(document.pages[0].rows.map((row) => row.text)).toEqual(['Year\tQtr', '2018\t2']);
	});

	it('says what to do with a PDF that carries no text layer', async () => {
		await expect(
			openDocument(new File([pdfWithText([])], 'scan.pdf', { type: 'application/pdf' }))
		).rejects.toThrow(/scan/);
	});

	it('says what to do with an unreadable PDF rather than failing in silence', async () => {
		await expect(
			openDocument(new File(['this is not a PDF'], 'fake.pdf', { type: 'application/pdf' }))
		).rejects.toThrow(/password/);
	});

	it('caps how many pages it reads', async () => {
		const pdf = pdfWithText([{ word: 'only', x: 10, y: 10 }]);
		const document = await openDocument(new File([pdf], 'short.pdf', { type: 'application/pdf' }), {
			...DEFAULT_LIMITS,
			maximumPages: 1
		});
		expect(document.pages).toHaveLength(1);
	});

	/*
	 * A cap that only cuts at the end is the wrong end of a long document: an
	 * annual report prints its portfolio from page 313, and the first forty pages
	 * are a cover and an auditor's opinion. Opening a page is what a reading
	 * costs, so a page nobody wants is better never opened.
	 */
	const threePages = (): File =>
		new File(
			[
				pdfWithPages([
					[{ word: 'cover', x: 10, y: 700 }],
					[{ word: 'portfolio', x: 10, y: 700 }],
					[{ word: 'notes', x: 10, y: 700 }]
				])
			],
			'report.pdf',
			{ type: 'application/pdf' }
		);

	it('opens only the pages asked for, and they keep their own numbers', async () => {
		const document = await openDocument(threePages(), { keepPage: (page) => page >= 2 });
		expect(document.pages.map((page) => page.pageNumber)).toEqual([2, 3]);
	});

	it('counts the pages it opened against the cap, never the ones it skipped', async () => {
		const document = await openDocument(threePages(), {
			keepPage: (page) => page >= 2,
			maximumPages: 1
		});
		expect(document.pages.map((page) => page.pageNumber)).toEqual([2]);
		// Page 3 was wanted and never opened: the reading says so.
		expect(document.pagesUnread).toBe(1);
	});

	it('says a reading is partial when the cap stopped it, and only then', async () => {
		const cut = await openDocument(threePages(), { maximumPages: 1 });
		expect(cut.pagesUnread).toBe(2);
		expect(explainDocument(cut)).toContain('2 more page(s) left unread past maximumPages');
		const whole = await openDocument(threePages());
		expect(whole).not.toHaveProperty('pagesUnread');
		expect(explainDocument(whole)).not.toContain('left unread');
	});
});

describe('the reason a document was refused', () => {
	/*
	 * Named and not only worded. An application writes its refusal in its own
	 * voice and its own language; without a name it has to match on an English
	 * sentence, or keep a copy of this whole file to say the same thing.
	 */
	const refusal = async (file: File, options?: OpenOptions): Promise<UnreadableDocument> => {
		try {
			await openDocument(file, options);
		} catch (error) {
			return error as UnreadableDocument;
		}
		throw new Error('this file was opened, and should not have been');
	};

	it('names an empty file', async () => {
		expect((await refusal(new File([], 'nothing.pdf'))).reason).toBe('empty');
	});

	it('names a file over the cap', async () => {
		const big = new File(['x'.repeat(64)], 'big.txt');
		try {
			await openDocument(big, { maximumBytes: 8 });
		} catch (error) {
			expect((error as UnreadableDocument).reason).toBe('too-big');
		}
	});

	it('names a PDF that carries no text', async () => {
		const file = new File([pdfWithText([])], 'scan.pdf', { type: 'application/pdf' });
		expect((await refusal(file)).reason).toBe('no-text');
	});

	it('names a PDF the engine would not open', async () => {
		const file = new File(['not a PDF at all'], 'fake.pdf', { type: 'application/pdf' });
		expect((await refusal(file)).reason).toBe('not-opened');
	});

	it('hands the font pack to the engine, and leaves the key out when it has none', async () => {
		/*
		 * The interface could not carry these, so no reader could pass them. What
		 * it does NOT do is rescue garbled text, measured on 125 real reports: the
		 * three that come back broken are broken by a subsetted font with no
		 * `ToUnicode` map, and the pack changes not one character of them.
		 *
		 * And the key is LEFT OUT rather than passed as undefined: pdf.js takes
		 * the key as given and resolves it against a base that does not exist
		 * outside a browser.
		 */
		const seen: Record<string, unknown>[] = [];
		const spy = {
			getDocument: (source: Record<string, unknown>) => {
				seen.push(source);
				throw new Error('far enough');
			}
		} as unknown as PdfEngine;
		const file = new File([pdfWithText([{ word: 'a', x: 10, y: 700 }])], 'ok.pdf', {
			type: 'application/pdf'
		});

		await refusal(file, {
			pdfjs: spy,
			standardFontDataUrl: 'file:///fonts/',
			cMapUrl: 'file:///maps/',
			cMapPacked: true
		});
		expect(seen[0]).toMatchObject({
			standardFontDataUrl: 'file:///fonts/',
			cMapUrl: 'file:///maps/',
			cMapPacked: true
		});

		await refusal(file, { pdfjs: spy });
		expect(seen[1]).not.toHaveProperty('standardFontDataUrl');
		expect(seen[1]).not.toHaveProperty('cMapUrl');
		expect(seen[1]).not.toHaveProperty('cMapPacked');
	});

	it('tells a missing engine apart from a file that will not open', async () => {
		// The two refusals send a reader in opposite directions: install the
		// engine, or hunt for the password of a file that has none. Conflating
		// them is what makes an agent write "this document is protected" about a
		// project that simply never installed pdfjs-dist.
		const file = new File([pdfWithText([{ word: 'a', x: 10, y: 700 }])], 'ok.pdf', {
			type: 'application/pdf'
		});
		const broken = {
			getDocument: () => {
				throw new Error('engine missing');
			}
		} as unknown as PdfEngine;
		expect((await refusal(file, { pdfjs: broken })).reason).toBe('not-opened');

		// And the message of a missing engine must name what to install.
		const missing = new UnreadableDocument(
			'no-engine',
			'No PDF engine: install pdfjs-dist, or pass one as the `pdfjs` option.'
		);
		expect(missing.reason).toBe('no-engine');
		expect(missing.message).toContain('pdfjs-dist');
	});

	it('stops the engine when the deadline refuses the read', async () => {
		// Refusing only ends the wait. An engine still loading after the refusal
		// keeps its worker and its memory, and a caller that retries piles them up.
		let destroyed = 0;
		const stuck = {
			getDocument: () => ({
				promise: new Promise<never>(() => {}),
				destroy: async () => {
					destroyed += 1;
				}
			})
		} as unknown as PdfEngine;
		const file = new File([pdfWithText([{ word: 'a', x: 10, y: 700 }])], 'stuck.pdf', {
			type: 'application/pdf'
		});
		expect((await refusal(file, { pdfjs: stuck, deadlineMilliseconds: 5 })).reason).toBe(
			'too-slow'
		);
		expect(destroyed).toBe(1);

		// A destroy that fails on top of the refusal does not replace it.
		const failing = {
			getDocument: () => ({
				promise: new Promise<never>(() => {}),
				destroy: () => Promise.reject(new Error('worker already gone'))
			})
		} as unknown as PdfEngine;
		expect((await refusal(file, { pdfjs: failing, deadlineMilliseconds: 5 })).reason).toBe(
			'too-slow'
		);
	});

	it('stops opening pages once the deadline has passed', async () => {
		let opened = 0;
		let destroyed = 0;
		const slow = {
			getDocument: () => ({
				promise: Promise.resolve({
					numPages: 50,
					getPage: async () => {
						opened += 1;
						await new Promise((resolve) => setTimeout(resolve, 4));
						return {
							getViewport: () => ({ width: 600, height: 800 }),
							getTextContent: async () => ({ items: [] }),
							cleanup: () => undefined
						};
					}
				}),
				destroy: async () => {
					destroyed += 1;
				}
			})
		} as unknown as PdfEngine;
		const file = new File([pdfWithText([{ word: 'a', x: 10, y: 700 }])], 'slow.pdf', {
			type: 'application/pdf'
		});
		await refusal(file, { pdfjs: slow, deadlineMilliseconds: 10 });
		await new Promise((resolve) => setTimeout(resolve, 30));
		const after = opened;
		await new Promise((resolve) => setTimeout(resolve, 30));
		expect(opened).toBe(after);
		expect(opened).toBeLessThan(50);
		expect(destroyed).toBe(1);
	});

	it('asks nothing more of a page that arrives after the deadline', async () => {
		// An engine whose destroy() leaves the page in flight to resolve anyway.
		let laidOut = 0;
		let cleaned = 0;
		const late = {
			getDocument: () => ({
				promise: Promise.resolve({
					numPages: 1,
					getPage: async () => {
						await new Promise((resolve) => setTimeout(resolve, 20));
						return {
							getViewport: () => ({ width: 600, height: 800 }),
							getTextContent: async () => {
								laidOut += 1;
								return { items: [] };
							},
							cleanup: () => {
								cleaned += 1;
							}
						};
					}
				}),
				destroy: async () => undefined
			})
		} as unknown as PdfEngine;
		const file = new File([pdfWithText([{ word: 'a', x: 10, y: 700 }])], 'late-page.pdf', {
			type: 'application/pdf'
		});
		expect((await refusal(file, { pdfjs: late, deadlineMilliseconds: 5 })).reason).toBe('too-slow');
		await new Promise((resolve) => setTimeout(resolve, 40));
		expect(laidOut).toBe(0);
		expect(cleaned).toBe(1);
	});

	it('keeps the engine failure underneath a PDF it could not open', async () => {
		const sentinel = new Error('engine resources missing');
		const broken = {
			getDocument: () => ({
				promise: Promise.resolve({
					numPages: 1,
					getPage: async () => ({
						getViewport: () => ({ width: 600, height: 800 }),
						getTextContent: async () => {
							throw sentinel;
						},
						cleanup: () => undefined
					})
				}),
				destroy: async () => undefined
			})
		} as unknown as PdfEngine;
		const file = new File([pdfWithText([{ word: 'a', x: 10, y: 700 }])], 'broken.pdf', {
			type: 'application/pdf'
		});
		const refused = await refusal(file, { pdfjs: broken });
		expect(refused.reason).toBe('not-opened');
		expect(refused.cause).toBe(sentinel);
	});

	it('refuses a page whose text arrives after the deadline', async () => {
		let viewed = 0;
		const late = {
			getDocument: () => ({
				promise: Promise.resolve({
					numPages: 1,
					getPage: async () => ({
						getViewport: () => {
							viewed += 1;
							return { width: 600, height: 800 };
						},
						getTextContent: async () => {
							await new Promise((resolve) => setTimeout(resolve, 20));
							return { items: [] };
						},
						cleanup: () => undefined
					})
				}),
				destroy: async () => undefined
			})
		} as unknown as PdfEngine;
		const file = new File([pdfWithText([{ word: 'a', x: 10, y: 700 }])], 'late-text.pdf', {
			type: 'application/pdf'
		});
		expect((await refusal(file, { pdfjs: late, deadlineMilliseconds: 5 })).reason).toBe('too-slow');
		await new Promise((resolve) => setTimeout(resolve, 40));
		expect(viewed).toBe(1);
	});

	it('counts the pages left past the cap without walking them', async () => {
		// The page count is what the file declares. Walking a billion page
		// numbers past a cap of one would block the thread, deadline included.
		const declared = 1_000_000_000;
		const huge = {
			getDocument: () => ({
				promise: Promise.resolve({
					numPages: declared,
					getPage: async () => ({
						getViewport: () => ({ width: 600, height: 800 }),
						getTextContent: async () => ({
							items: [{ str: 'a', transform: [1, 0, 0, 1, 10, 700], width: 5 }]
						}),
						cleanup: () => undefined
					})
				}),
				destroy: async () => undefined
			})
		} as unknown as PdfEngine;
		const file = new File([pdfWithText([{ word: 'a', x: 10, y: 700 }])], 'huge.pdf', {
			type: 'application/pdf'
		});
		const document = await openDocument(file, { pdfjs: huge, maximumPages: 1 });
		expect(document.pagesUnread).toBe(declared - 1);

		// A caller choosing pages still has its choice asked page by page, so
		// the walk lets the deadline in rather than hold the thread.
		const refused = await refusal(file, {
			pdfjs: huge,
			maximumPages: 1,
			keepPage: () => false,
			deadlineMilliseconds: 20
		});
		expect(refused.reason).toBe('too-slow');
	});

	it('names a read that ran out of time', async () => {
		const forever = new Promise<never>(() => {});
		await expect(withDeadline(forever, 1)).rejects.toMatchObject({ reason: 'too-slow' });
	});
});

describe('openDocument, on a page displayed sideways', () => {
	// A landscape table printed on a portrait page that carries /Rotate 90:
	// every viewer turns it upright. Alpha and Beta share a displayed row,
	// Gamma sits under Alpha. The content stream writes it the other way.
	const sideways = () =>
		new File(
			[
				pdfWithPages(
					[
						[
							{ word: 'Alpha', x: 100, y: 50 },
							{ word: 'Beta', x: 100, y: 150 },
							{ word: 'Gamma', x: 300, y: 50 }
						]
					],
					{ rotate: 90 }
				)
			],
			'sideways.pdf',
			{ type: 'application/pdf' }
		);

	it('reads the content stream as written when not asked otherwise', async () => {
		const document = await openDocument(sideways());
		const [page] = document.pages;
		expect([page.width, page.height]).toEqual([842, 595]);
		expect(page.rows.map((row) => row.text)).toEqual(['Beta', 'Alpha\tGamma']);
	});

	it('reads it in the displayed frame with rotatedPages', async () => {
		const document = await openDocument(sideways(), { rotatedPages: true });
		const [page] = document.pages;
		expect([page.width, page.height]).toEqual([842, 595]);
		const placed = page.items.map(({ text, x, y }) => ({ text, x, y }));
		expect(placed).toEqual([
			{ text: 'Alpha', x: 50, y: 495 },
			{ text: 'Beta', x: 150, y: 495 },
			{ text: 'Gamma', x: 50, y: 295 }
		]);
		expect(page.rows.map((row) => row.text)).toEqual(['Alpha\tBeta', 'Gamma']);
	});

	it('reads an unrotated page to the same numbers with rotatedPages', async () => {
		const words = [
			{ word: 'Alpha', x: 100, y: 700 },
			{ word: 'Beta', x: 300, y: 700 },
			{ word: 'Gamma', x: 100, y: 650 }
		];
		const file = (name: string) =>
			new File([pdfWithText(words)], name, { type: 'application/pdf' });
		const asWritten = await openDocument(file('flat.pdf'));
		const displayed = await openDocument(file('flat.pdf'), { rotatedPages: true });
		expect(displayed.pages[0].items).toEqual(asWritten.pages[0].items);
		expect(displayed.pages[0].rows).toEqual(asWritten.pages[0].rows);
	});

	it('leaves the items where they were when the engine reports no transform', async () => {
		const bare = {
			getDocument: () => ({
				promise: Promise.resolve({
					numPages: 1,
					getPage: async () => ({
						getViewport: () => ({ width: 600, height: 800 }),
						getTextContent: async () => ({
							items: [{ str: 'a', transform: [0, 1, -1, 0, 10, 700], width: 5 }]
						}),
						cleanup: () => undefined
					})
				}),
				destroy: async () => undefined
			})
		} as unknown as PdfEngine;
		const file = new File([pdfWithText([{ word: 'a', x: 10, y: 700 }])], 'bare.pdf', {
			type: 'application/pdf'
		});
		const document = await openDocument(file, { pdfjs: bare, rotatedPages: true });
		expect(document.pages[0].items[0]).toMatchObject({ x: 10, y: 700 });
	});
});

describe('measuredText', () => {
	const engine = {
		getDocument: () => ({
			promise: Promise.resolve({
				numPages: 1,
				getPage: async () => ({
					getViewport: () => ({ width: 600, height: 800 }),
					getTextContent: async () => ({
						items: [
							{ str: '1', transform: [12, 0, 0, 12, 100, 700], width: 6 },
							{ str: '4,3', transform: [12, 0, 0, 12, 106.07, 700], width: 15.75 },
							{ str: 'euros', transform: [12, 0, 0, 12, 123.7, 700], width: 28 }
						]
					}),
					cleanup: () => undefined
				})
			}),
			destroy: async () => undefined
		})
	} as unknown as PdfEngine;
	const release = () =>
		new File([pdfWithText([{ word: 'a', x: 10, y: 700 }])], 'release.pdf', {
			type: 'application/pdf'
		});

	it('runs the words of a column together when not asked otherwise', async () => {
		const document = await openDocument(release(), { pdfjs: engine });
		expect(document.text).toBe('14,3euros');
	});

	it('spaces them as the page printed them', async () => {
		const document = await openDocument(release(), { pdfjs: engine, measuredText: true });
		expect(document.text).toBe('14,3 euros');
	});
});

describe('positionedItems', () => {
	it('turns an item into the displayed frame it is given', () => {
		// pdf.js's matrix for a page displayed at /Rotate 90: device x is the
		// stream's y, device y (downwards) is the stream's x.
		const frame = { transform: [0, 1, 1, 0, 0, 0], height: 595 };
		const items = [{ str: 'Alpha', transform: [0, 12, -12, 0, 100, 50], width: 30 }];
		expect(positionedItems(items, frame)).toEqual([{ text: 'Alpha', x: 50, y: 495, width: 30 }]);
	});

	it('leaves an item untouched under the flat frame of an unrotated page', () => {
		const frame = { transform: [1, 0, 0, -1, 0, 842], height: 842 };
		const items = [{ str: 'Alpha', transform: [1, 0, 0, 1, 100, 700], width: 30 }];
		expect(positionedItems(items, frame)).toEqual([{ text: 'Alpha', x: 100, y: 700, width: 30 }]);
	});

	it('leaves an unrotated page untouched whatever its CropBox origin', () => {
		// pdf.js's matrix for a CropBox [30 40 625 882]: the flip carries the origin.
		const frame = { transform: [1, 0, 0, -1, -30, 882], height: 842 };
		const items = [{ str: 'Alpha', transform: [1, 0, 0, 1, 100, 700], width: 30 }];
		expect(positionedItems(items, frame)).toEqual([{ text: 'Alpha', x: 100, y: 700, width: 30 }]);
	});

	it('scales an unrotated page as it scales a turned one, and nothing more', () => {
		// /UserUnit 2 on an upright page: doubled, the CropBox offset still ignored.
		const frame = { transform: [2, 0, 0, -2, -60, 1764], height: 1684 };
		const items = [{ str: 'Alpha', transform: [1, 0, 0, 1, 100, 700], width: 30, height: 12 }];
		expect(positionedItems(items, frame)).toEqual([
			{ text: 'Alpha', x: 200, y: 1400, width: 60, height: 24 }
		]);
	});

	it('sizes an item at the scale of the frame it is turned into', () => {
		// /Rotate 90 under a /UserUnit of 2: positions and sizes both double.
		const frame = { transform: [0, 2, 2, 0, 0, 0], height: 1190 };
		const items = [{ str: 'Alpha', transform: [0, 12, -12, 0, 100, 50], width: 30, height: 12 }];
		expect(positionedItems(items, frame)).toEqual([
			{ text: 'Alpha', x: 100, y: 990, width: 60, height: 24 }
		]);
	});

	const from = (transform: number[], str: string, width?: number) => ({ str, transform, width });

	it('keeps the x and the baseline off the transform', () => {
		expect(positionedItems([from([1, 0, 0, 1, 50, 700], 'MAY')])).toEqual([
			{ text: 'MAY', x: 50, y: 700, width: 0 }
		]);
	});

	it('drops what carries no text, rather than letting it vote on a column', () => {
		// An empty fragment still has an x, and an x it has no business voting
		// with: it would open a column of nothing.
		expect(positionedItems([from([1, 0, 0, 1, 50, 700], '   ')])).toEqual([]);
	});

	it('ignores anything that is not a text item at all', () => {
		expect(positionedItems([null, 42, {}, { width: 3 }])).toEqual([]);
	});

	it('keeps the width when the engine gives one', () => {
		expect(positionedItems([from([1, 0, 0, 1, 50, 700], 'MAY', 18)])[0].width).toBe(18);
	});
});

describe('openDocument, on what is neither a PDF nor plain text', () => {
	const WORD_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
	const paragraph = (text: string) => `<w:p><w:r><w:t>${text}</w:t></w:r></w:p>`;

	const reasonOf = async (file: File, options?: OpenOptions): Promise<string> => {
		try {
			await openDocument(file, options);
		} catch (error) {
			if (error instanceof UnreadableDocument) return error.reason;
			throw error;
		}
		throw new Error('this file was read, and it should not have been');
	};

	it('reads a real .docx, from the bytes to the rows', async () => {
		const bytes = await docxWithText(['Accord du 5 juin 2026', ['Employes', '1 800 EUR']]);
		const document = await openDocument(new File([bytes as BlobPart], 'accord.docx'));
		expect(document.origin).toBe('docx');
		expect(document.pages[0].rows.map((row) => row.text)).toEqual([
			'Accord du 5 juin 2026',
			'Employes\t1 800 EUR'
		]);
	});

	it('takes the type the browser gives, when the name says nothing', async () => {
		const bytes = await docxWithText(['Accord']);
		const document = await openDocument(
			new File([bytes as BlobPart], 'download', { type: WORD_TYPE })
		);
		expect(document.origin).toBe('docx');
	});

	it('refuses a container that is not a Word document, and says which formats it reads', async () => {
		// The extension decides, not the ZIP signature: .xlsx and .pptx are the
		// same container, and opening one as a Word document would report damage
		// rather than the wrong format.
		const bytes = await docxWithText(['Accord']);
		const file = new File([bytes as BlobPart], 'comptes.xlsx');
		expect(await reasonOf(file)).toBe('binary');
		await expect(openDocument(file)).rejects.toThrow(/\.docx/);
	});

	it('reads a .odt, which used to be refused as a container', async () => {
		// MEASURED on auregistre: 4 767 agreements out of 395 581 came back with no
		// citation because their document was an .odt, and the only thing standing
		// between the text and the reader was this dispatch.
		const bytes = await odtWithText(['Accord relatif a la NAO 2025']);
		const document = await openDocument(new File([bytes as BlobPart], 'accord.odt'));
		expect(document.origin).toBe('odt');
		expect(document.text).toBe('Accord relatif a la NAO 2025');
	});

	it('takes the OpenDocument type the browser gives, when the name says nothing', async () => {
		const bytes = await odtWithText(['Accord']);
		const document = await openDocument(
			new File([bytes as BlobPart], 'download', { type: 'application/vnd.oasis.opendocument.text' })
		);
		expect(document.origin).toBe('odt');
	});

	it('still refuses a spreadsheet, whichever suite wrote it', async () => {
		// .ods and .xlsx are the same container as the documents above: the
		// extension is what decides, and neither of them is a text document.
		const bytes = await odtWithText(['Accord']);
		expect(await reasonOf(new File([bytes as BlobPart], 'comptes.ods'))).toBe('binary');
		await expect(openDocument(new File([bytes as BlobPart], 'comptes.ods'))).rejects.toThrow(
			/.odt/
		);
	});

	it('refuses an archive with no Word document in it', async () => {
		const bytes = await docxWithText(['Accord']);
		// Rename the part, in the directory and in the local header both.
		const renamed = new TextDecoder('latin1')
			.decode(bytes)
			.replaceAll('word/document.xml', 'word/document.XXX');
		const file = new File([Uint8Array.from(renamed, (c) => c.charCodeAt(0)) as BlobPart], 'a.docx');
		expect(await reasonOf(file)).toBe('binary');
	});

	it('refuses a .docx that inflates to more than the caller allowed', async () => {
		// A small file holding a very large part: the reader must not hand a tab a
		// megabyte it never agreed to.
		const bytes = await docxWithBody(paragraph('x').repeat(4000), { compress: true });
		const file = new File([bytes as BlobPart], 'bomb.docx');
		expect(await reasonOf(file, { maximumBytes: 20_000 })).toBe('too-big');
	});

	it('refuses a .docx whose bytes are damaged', async () => {
		const bytes = await docxWithBody(paragraph('Accord'), { compress: true });
		const damaged = bytes.slice();
		const view = new DataView(damaged.buffer);
		// The body is the last entry written, so its local header is the last one,
		// and its deflate stream starts right after the header and the name.
		let header = 0;
		for (let at = 0; at + 4 <= damaged.length; at++) {
			if (view.getUint32(at, true) === 0x04034b50) header = at;
		}
		const stream = header + 30 + view.getUint16(header + 26, true);
		for (let index = stream; index < stream + 16; index++) damaged[index] ^= 0xff;
		expect(await reasonOf(new File([damaged as BlobPart], 'accord.docx'))).toBe('not-opened');
	});

	it('refuses a .docx whose archive is cut short', async () => {
		// Truncated download: the container opens on PK and has no end record. It
		// is not a Word document that failed to open, and it is not text either.
		const bytes = await docxWithText(['Accord']);
		const cut = bytes.slice(0, bytes.byteLength - 30);
		expect(await reasonOf(new File([cut as BlobPart], 'accord.docx'))).toBe('not-opened');
	});

	it('says a .docx carries no text rather than returning an empty reading', async () => {
		const bytes = await docxWithBody('<w:p/>');
		expect(await reasonOf(new File([bytes as BlobPart], 'images.docx'))).toBe('no-text');
	});

	it('refuses bytes that are not text at all', async () => {
		// A PNG: eight bytes of signature, a NUL among them.
		const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
		expect(await reasonOf(new File([png as BlobPart], 'scan.png'))).toBe('binary');
	});

	it.each([
		{ order: 'little endian', mark: [0xff, 0xfe], bytes: [0x41, 0x00, 0x09, 0x00, 0x42, 0x00] },
		{ order: 'big endian', mark: [0xfe, 0xff], bytes: [0x00, 0x41, 0x00, 0x09, 0x00, 0x42] }
	])(
		'reads a text file that declares UTF-16, $order, rather than calling it binary',
		async ({ mark, bytes }) => {
			// A byte order mark is the only thing a plain text file says about itself,
			// and decoding one of these as UTF-8 gives a line of NUL-riddled mojibake.
			const utf16 = new Uint8Array([...mark, ...bytes]);
			const document = await openDocument(new File([utf16 as BlobPart], 'export.txt'));
			expect(document.origin).toBe('text');
			expect(document.text).toBe('A\tB');
		}
	);
});

/*
 * A consumer that asserts an exact item goes red for a field it has no use for.
 * The height is written only when the engine measured one, so a source without
 * glyph geometry hands back exactly the item it handed back before.
 */
describe('glyph height', () => {
	const from = (transform: number[], str: string, width?: number, height?: number) => ({
		str,
		transform,
		width,
		height
	});

	it('leaves the field off when the engine reports none', () => {
		expect(positionedItems([from([1, 0, 0, 1, 5, 9], 'sans', 10)])).toEqual([
			{ text: 'sans', x: 5, y: 9, width: 10 }
		]);
	});

	it('carries the height when the engine measured one', () => {
		expect(positionedItems([from([1, 0, 0, 1, 5, 9], 'avec', 10, 6.5)])).toEqual([
			{ text: 'avec', x: 5, y: 9, width: 10, height: 6.5 }
		]);
	});
});

describe('a file recognised by its bytes', () => {
	const words = [{ x: 50, y: 700, word: 'Rent 750' }];

	it('opens a PDF that lost its name and its type', async () => {
		const document = await openDocument(new File([pdfWithText(words)], 'download'));
		expect(document.origin).toBe('pdf');
	});

	it('says what it reads when handed a path', async () => {
		await expect(openDocument('statement.pdf' as never)).rejects.toThrow(/reads a File/);
	});
});

describe('a slanted page', () => {
	const engine = (degrees: number, turn = 0): PdfEngine => {
		const lean = Math.tan((degrees * Math.PI) / 180);
		const angle = ((degrees + turn) * Math.PI) / 180;
		const items = ['Arcy', '51 %', ' '].map((str, i) => ({
			str,
			transform: [Math.cos(angle), Math.sin(angle), 0, 1, 60 + 400 * i, 700 + 400 * i * lean]
		}));
		return {
			getDocument: () => ({
				promise: Promise.resolve({
					numPages: 1,
					getPage: () =>
						Promise.resolve({
							getViewport: () => ({ width: 595, height: 842 }),
							getTextContent: () =>
								Promise.resolve({ items: [{ type: 'beginMarkedContent' }, ...items] }),
							cleanup: () => undefined
						})
				}),
				destroy: () => Promise.resolve()
			})
		} as unknown as PdfEngine;
	};
	const slant = async (degrees: number, turn?: number) =>
		(await openDocument(new File(['%PDF-'], 'a.pdf'), { pdfjs: engine(degrees, turn) })).pages[0]
			.slant;

	it('is named once a line rises past the height of a row', async () => {
		expect(await slant(1.3)).toBeCloseTo(1.3);
		expect(await slant(-1.3)).toBeCloseTo(-1.3);
	});

	it('says nothing of a page that is straight, barely leaning, or turned', async () => {
		expect(await slant(0)).toBeUndefined();
		expect(await slant(0.3)).toBeUndefined();
		expect(await slant(0, 90)).toBeUndefined();
	});

	it('is a doubt of the table, and leaves no cell sure', async () => {
		const table = await readTable(new File(['%PDF-'], 'a.pdf'), {
			pdfjs: engine(1.3),
			sure: true
		});
		expect(table.findings).toContainEqual(
			expect.objectContaining({ code: 'slanted-page', page: 1 })
		);
		expect(table.sure?.flat(2)).not.toContain(true);
	});
});
