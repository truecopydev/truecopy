import { describe, expect, it } from 'vitest';
import { ORIGINS } from './document.js';
import { pdfWithPages, pdfWithText } from './kit.js';
import { TOOLS, respond, type McpCapabilities, type McpResponse } from './mcp.js';

/*
 * The protocol is driven exactly as a client drives it: a message in, a
 * message out. Nothing here mocks the reading, because the reading is what a
 * tool call is for - the only thing injected is the one impure capability the
 * server takes, which is what makes this file possible at all.
 */

const VERSION = '9.9.9';

/** A paste, so most of these run with no PDF engine at all. */
function pasted(name: string, body: string): File {
	return new File([body], name, { type: 'text/plain' });
}

const STATEMENT = [
	'02/05/2026;CARTE AMAZON EU SARL;12,40',
	'03/05/2026;VIR SEPA LOYER MAI;750,00',
	'05/05/2026;CARTE SNCF CONNECT;68,00'
].join('\n');

function serving(file: File | (() => Promise<File>)): McpCapabilities {
	return { open: typeof file === 'function' ? file : async () => file, version: VERSION };
}

async function call(name: string, args: object, capabilities: McpCapabilities) {
	const answer = await respond(
		{ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name, arguments: args } },
		capabilities
	);
	return (answer as McpResponse).result as {
		content: { type: string; text: string }[];
		structuredContent?: Record<string, unknown>;
		isError?: boolean;
	};
}

/** The words a model is shown, which is the only part some hosts pass on. */
async function said(name: string, args: object, capabilities: McpCapabilities) {
	return (await call(name, args, capabilities)).content[0].text;
}

const ask = (method: string, params: object = {}) =>
	respond({ jsonrpc: '2.0', id: 1, method, params }, serving(pasted('x.txt', 'a b')));

describe('the protocol', () => {
	it('answers nothing to a notification, which carries no id', async () => {
		// Answering one is a protocol error, and the client has no request to
		// attach the answer to.
		expect(
			await respond(
				{ jsonrpc: '2.0', method: 'notifications/initialized' },
				serving(pasted('x.txt', 'a'))
			)
		).toBeNull();
	});

	it('answers nothing to a message that is not one', async () => {
		expect(await respond(null, serving(pasted('x.txt', 'a')))).toBeNull();
	});

	it('speaks the revision the client asked for, when it speaks it', async () => {
		const answer = await ask('initialize', { protocolVersion: '2025-06-18' });
		expect((answer?.result as { protocolVersion: string }).protocolVersion).toBe('2025-06-18');
	});

	it('offers the newest revision for one it does not speak', async () => {
		// The lifecycle up to 2025-11-25 says so: the client then decides whether
		// it can go on, rather than being told a version that is not served.
		const answer = await ask('initialize', { protocolVersion: '2024-01-01' });
		expect((answer?.result as { protocolVersion: string }).protocolVersion).toBe('2026-07-28');
	});

	it('offers the newest revision when none is asked for', async () => {
		const answer = await ask('initialize', {});
		expect((answer?.result as { protocolVersion: string }).protocolVersion).toBe('2026-07-28');
	});

	it('discovers without a handshake, which is all 2026-07-28 offers', async () => {
		const result = (await ask('server/discover'))?.result as {
			supportedVersions: string[];
			capabilities: object;
			instructions: string;
			cacheScope: string;
		};
		expect(result.supportedVersions).toContain('2026-07-28');
		expect(result.supportedVersions).toContain('2025-06-18');
		expect(result.capabilities).toEqual({ tools: { listChanged: false } });
		expect(result.instructions).toContain('check_citations');
		// Measured on 50 tasks: a host that hides the tools behind a search shows the
		// model these sentences and no description. They have to say when to call.
		expect(result.instructions).toMatch(/^Call truecopy before a figure/);
		expect(result.instructions).toContain('even when the task is only to summarise');
		expect(result.cacheScope).toBe('public');
	});

	it('names itself and the shape of its result on every answer', async () => {
		// Both are required of a server from 2026-07-28: a result with no
		// `resultType` is read as an older server's, and it is not one.
		const result = (await ask('ping'))?.result as Record<string, unknown>;
		expect(result.resultType).toBe('complete');
		expect(result._meta).toEqual({
			'io.modelcontextprotocol/serverInfo': { name: 'truecopy', version: VERSION }
		});
	});

	it('lists the six tools, with how long the list may be held', async () => {
		const result = (await ask('tools/list'))?.result as {
			tools: { name: string }[];
			ttlMs: number;
		};
		expect(result.tools.map((tool) => tool.name)).toEqual([
			'read_table',
			'find_amounts',
			'find_dates',
			'check_citations',
			'verify_values',
			'verify_ocr_or_extracted_figures_before_use'
		]);
		expect(result.ttlMs).toBeGreaterThan(0);
	});

	it('answers a request that carries no params at all', async () => {
		// The stateless revision sends `_meta` and little else, and a client is
		// free to send none of it: a server that needs params to answer `ping`
		// goes silent against the liveness check of every host.
		const answer = await respond(
			{ jsonrpc: '2.0', id: 2, method: 'ping' },
			serving(pasted('x.txt', 'a'))
		);
		expect((answer?.result as { resultType: string }).resultType).toBe('complete');
	});

	it('refuses a call that names no tool', async () => {
		const answer = await respond(
			{ jsonrpc: '2.0', id: 4, method: 'tools/call', params: {} },
			serving(pasted('x.txt', 'a'))
		);
		expect(answer?.error?.code).toBe(-32602);
	});

	it('refuses a method it does not have', async () => {
		expect((await ask('resources/list'))?.error).toEqual({
			code: -32601,
			message: 'unknown method: resources/list'
		});
	});

	it('refuses a tool named like an object property, rather than calling it', async () => {
		for (const name of ['constructor', 'toString', '__proto__']) {
			const answer = await respond(
				{ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name } },
				serving(pasted('x.txt', 'a'))
			);
			expect(answer?.error).toEqual({ code: -32602, message: `unknown tool: ${name}` });
		}
	});

	it('refuses a tool it does not have, which is a protocol error and not a result', async () => {
		// The one class of failure the specification keeps out of the result: a
		// model cannot self-correct its way to a tool that is not there.
		const answer = await respond(
			{ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'ocr' } },
			serving(pasted('x.txt', 'a'))
		);
		expect(answer?.error).toEqual({ code: -32602, message: 'unknown tool: ocr' });
	});
});

describe('every tool description', () => {
	it('says what the tool does not prove, and not only what it does', () => {
		// The description is the prompt a host puts in front of a model. One that
		// says "reads tables" and stops has taught the opposite of this library.
		const [read, amounts, dates, check, verify] = TOOLS;
		expect(verify.description).toContain('does not say it is wrong');
		expect(read.description).toContain('NOT a promise that the reading is right');
		expect(amounts.description).toContain('reliable only means nothing looked wrong');
		expect(dates.description).toContain('STATED, never guessed');
		expect(check.description).toContain('NOWHERE else');
	});

	it('opens on when to call it, where a model chooses between reading and checking', () => {
		const [read, , , , verify] = TOOLS;
		expect(verify.description).toMatch(/^Call this before you quote, store, reformat or pass on/);
		expect(read.description).toMatch(/^Call this when you need the rows or the figures/);
		expect(read.description).toContain('call verify_values instead');
	});

	it('offers the check a second time under a name that says when to call it', async () => {
		// A client that defers its tools shows the names alone: the moment has
		// to be readable there, and the first name stays for clients in place.
		const byName = (name: string) => TOOLS.filter((tool) => tool.name === name);
		const [verify] = byName('verify_values');
		const [named] = byName('verify_ocr_or_extracted_figures_before_use');
		expect(named.description.startsWith(verify.description)).toBe(true);
		expect(named.inputSchema).toBe(verify.inputSchema);
		const args = { path: '/a.csv', values: [{ label: 'Revenue', value: '1200' }] };
		const capabilities = serving(pasted('a.csv', 'Label;2024;2023\nRevenue;1200;1100'));
		const first = await call('verify_values', args, capabilities);
		const second = await call(named.name, args, capabilities);
		expect(second).toEqual(first);
		expect(second.content[0].text).toContain('1 confirmed');
		expect(second.isError).toBeFalsy();
	});

	it('declares itself read-only and closed, because it is both', () => {
		for (const tool of TOOLS) {
			expect(tool.annotations.readOnlyHint).toBe(true);
			expect(tool.annotations.openWorldHint).toBe(false);
		}
	});
});

describe('read_table', () => {
	it('reads a paste into rows and ends on what it cannot vouch for', async () => {
		const text = await said(
			'read_table',
			{ path: 'statement.txt' },
			serving(pasted('statement.txt', STATEMENT))
		);
		expect(text).toContain('truecopy - statement.txt');
		expect(text).toContain('CARTE AMAZON EU SARL');
		expect(text.trimEnd().endsWith('that is not the same as "this reading is right".')).toBe(true);
	});

	it('numbers the rows the way check_citations reads them', async () => {
		const text = await said('read_table', { path: 's.txt' }, serving(pasted('s.txt', STATEMENT)));
		expect(text).toContain('1 | 02/05/2026 | CARTE AMAZON EU SARL | 12,40');
		expect(text).toContain('3 | 05/05/2026 | CARTE SNCF CONNECT | 68,00');
	});

	it('hands the rows, the cut and the doubts to a program', async () => {
		const result = await call('read_table', { path: 's.txt' }, serving(pasted('s.txt', STATEMENT)));
		const data = result.structuredContent as {
			file: string;
			origin: string;
			rows: string[][];
			firstRowNumber: number;
			totalRows: number;
			more: boolean;
			pagesUnread: number;
			pages: { number: number; boundaries: number[] }[];
			findings: unknown[];
		};
		expect(data.file).toBe('s.txt');
		expect(data.origin).toBe('text');
		expect(data.rows[0]).toEqual(['02/05/2026', 'CARTE AMAZON EU SARL', '12,40']);
		expect(data.firstRowNumber).toBe(1);
		expect(data.totalRows).toBe(3);
		expect(data.more).toBe(false);
		expect(data.pagesUnread).toBe(0);
		expect(data.pages[0].number).toBe(1);
		expect(Array.isArray(data.findings)).toBe(true);
		expect(result.isError).toBeUndefined();
	});

	it('bounds what it returns and says what it left, never silently', async () => {
		// A listing cut in silence reads as a document that ends there, and that
		// is how a missing row becomes a row that is not there.
		const result = await call(
			'read_table',
			{ path: 's.txt', limit: 2 },
			serving(pasted('s.txt', STATEMENT))
		);
		expect((result.structuredContent as { more: boolean }).more).toBe(true);
		expect(result.content[0].text).toContain(
			'... 1 more row(s). Call read_table again with from: 3.'
		);
	});

	it('keeps the numbers of the window it was asked for', async () => {
		const result = await call(
			'read_table',
			{ path: 's.txt', from: 3, limit: 2000 },
			serving(pasted('s.txt', STATEMENT))
		);
		expect((result.structuredContent as { firstRowNumber: number }).firstRowNumber).toBe(3);
		expect(result.content[0].text).toContain('3 | 05/05/2026');
	});

	it('refuses a window its schema does not admit, by name, rather than cutting it in silence', async () => {
		// limit: 5000 used to come back as 2000 rows under a reliable verdict, and
		// from: 0 as the start: a window that was not the one asked for, unsaid.
		const serve = serving(pasted('s.txt', STATEMENT));
		const refusals: [Record<string, unknown>, string][] = [
			[{ limit: 5000 }, 'read_table: limit must be a whole number from 1 to 2000.'],
			[{ limit: 0 }, 'read_table: limit must be a whole number from 1 to 2000.'],
			[{ limit: '2' }, 'read_table: limit must be a whole number from 1 to 2000.'],
			[{ from: 0 }, 'read_table: from must be a whole number of 1 or more.'],
			[{ from: 2.5 }, 'read_table: from must be a whole number of 1 or more.'],
			[{ maximumPages: 0 }, 'read_table: maximumPages must be a whole number of 1 or more.']
		];
		for (const [bound, text] of refusals) {
			const result = await call('read_table', { path: 's.txt', ...bound }, serve);
			expect(result.isError).toBe(true);
			expect(result.content[0].text).toBe(text);
			expect(result.structuredContent).toBeUndefined();
		}
		for (const tool of ['find_amounts', 'find_dates', 'check_citations']) {
			const result = await call(tool, { path: 's.txt', maximumPages: -1, records: [] }, serve);
			expect(result.content[0].text).toBe(
				`${tool}: maximumPages must be a whole number of 1 or more.`
			);
		}
	});

	it('does not refuse check_citations a window it never declared', async () => {
		// check_citations reads the rows it is given and looks in no window of
		// its own: a stray from or limit is not a bound of its schema, so a
		// refusal naming one would send the caller to a field that is not there.
		const result = await call(
			'check_citations',
			{ path: 's.txt', from: 0, limit: 5000, records: [] },
			serving(pasted('s.txt', STATEMENT))
		);
		expect(result.isError).toBeUndefined();
		expect(result.structuredContent?.verdict).toBe('reliable');
	});

	it('says there is no such row rather than pretending there is', async () => {
		const text = await said(
			'read_table',
			{ path: 's.txt', from: 40 },
			serving(pasted('s.txt', STATEMENT))
		);
		expect(text).toContain('no row at 40: this reading has 3 row(s).');
	});

	it('opens the pages it was told to and no more', async () => {
		const two = pdfWithPages([
			[{ word: 'FIRST', x: 50, y: 700 }],
			[{ word: 'SECOND', x: 50, y: 700 }]
		]);
		const file = new File([two], 'two.pdf', { type: 'application/pdf' });
		const result = await call('read_table', { path: '/x.pdf', maximumPages: 1 }, serving(file));
		expect((result.structuredContent as { pages: unknown[] }).pages).toHaveLength(1);
		// The rows end with page one, the document does not: `more` speaks of rows only.
		expect((result.structuredContent as { pagesUnread: number }).pagesUnread).toBe(1);
		expect(result.content[0].text).toContain('1 more page(s) left unread past maximumPages');
		expect(result.content[0].text).toContain('1 page(s) left unread past maximumPages.');
	});

	it('refuses a call with no path, in the result so the model can retry', async () => {
		const result = await call('read_table', {}, serving(pasted('x.txt', 'a')));
		expect(result.isError).toBe(true);
		expect(result.content[0].text).toBe('read_table needs a path to a file.');
	});

	it('refuses a call carrying no arguments at all', async () => {
		const answer = await respond(
			{ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'read_table' } },
			serving(pasted('x.txt', 'a'))
		);
		const result = answer?.result as { isError?: boolean };
		expect(result.isError).toBe(true);
	});

	it('refuses a blank path the same way', async () => {
		const result = await call('read_table', { path: '   ' }, serving(pasted('x.txt', 'a')));
		expect(result.isError).toBe(true);
	});

	it('reports a document it will not open as an answer, with its reason', async () => {
		// The reason is what sends a person in the right direction, and a tool
		// error would send the model nowhere at all.
		const result = await call('read_table', { path: '/x.pdf' }, serving(pasted('empty.pdf', '')));
		expect(result.isError).toBe(true);
		expect(result.content[0].text).toContain('(empty)');
	});

	it('reports a file it could not reach, and says which failure it was', async () => {
		const missing = serving(async () => {
			throw new Error('ENOENT: no such file');
		});
		const result = await call('read_table', { path: '/nowhere.pdf' }, missing);
		expect(result.content[0].text).toBe(
			'verdict: unreadable - could not read that file: ENOENT: no such file'
		);
		expect(result.structuredContent).toEqual({ verdict: 'unreadable' });
	});

	it('reports a rejection that is not an Error rather than crashing on it', async () => {
		const odd = serving(async () => {
			throw 'denied';
		});
		expect((await call('read_table', { path: '/x' }, odd)).content[0].text).toBe(
			'verdict: unreadable - could not read that file: denied'
		);
	});
});

describe('verify_values', () => {
	const ACCOUNTS = ['Label;2024;2023', 'Revenue;1200;1100', 'Costs;183,5;170'].join('\n');
	const verified = (args: object) =>
		call('verify_values', { path: '/a.csv', ...args }, serving(pasted('a.csv', ACCOUNTS)));

	it('answers each value one of three ways, and says where', async () => {
		const result = await verified({
			values: [
				{ label: 'Revenue', value: 1100 },
				{ label: 'Costs', value: 190, page: 1 },
				{ label: 'Margin', value: 12 },
				{ value: 'Costs' }
			]
		});
		expect(result.isError).toBeUndefined();
		expect(result.structuredContent).toMatchObject({
			verdict: 'reliable',
			checked: 4,
			confirmed: 2,
			contradicted: 1,
			notFound: 1,
			values: [
				{ value: '1100', label: 'Revenue', standing: 'confirmed', labelled: true, page: 1, row: 2 },
				{ value: '190', standing: 'contradicted', row: 3, printed: ['183,5', '170'] },
				{ value: '12', label: 'Margin', standing: 'not-found', labelled: false },
				{ value: 'Costs', standing: 'confirmed', labelled: false }
			]
		});
		const text = result.content[0].text;
		expect(text).toContain('4 value(s) checked: 2 confirmed, 1 contradicted, 1 not found.');
		expect(text).toContain('contradicted - Costs: "190", row 3 of page 1 prints 183,5 and 170');
		expect(text).toContain('not-found - Margin: "12"');
		expect(text).toContain('confirmed - "Costs", row 3 of page 1');
	});

	it('says on every answer what a clean result is not', async () => {
		const text = (await verified({ values: [{ label: 'Revenue', value: 1200 }] })).content[0].text;
		expect(text).toContain('not that it sits in the right column');
		expect(text).toContain('it is not a contradiction');
	});

	it('reads a claimed string in the mark it was written with', async () => {
		const claim = { values: [{ label: 'Costs', value: '183.5' }] };
		expect((await verified({ ...claim, written: '.' })).structuredContent).toMatchObject({
			confirmed: 1
		});
		expect((await verified(claim)).structuredContent).toMatchObject({ confirmed: 0 });
	});

	it('refuses a call it only half understands', async () => {
		const capabilities = serving(pasted('a.csv', ACCOUNTS));
		const refusedCall = async (args: object) =>
			(await call('verify_values', args, capabilities)).isError;
		expect(await refusedCall({ values: [{ value: 1 }] })).toBe(true);
		expect(await refusedCall({ path: '/a.csv' })).toBe(true);
		expect(await refusedCall({ path: '/a.csv', values: [] })).toBe(true);
		const many = Array.from({ length: 1001 }, () => ({ value: 1 }));
		expect(await refusedCall({ path: '/a.csv', values: many })).toBe(true);
		for (const value of [null, { value: true }, { value: 1, label: 2 }, { value: 1, page: 0 }]) {
			const result = await verified({ values: [value] });
			expect(result.isError).toBe(true);
			expect(result.content[0].text).toContain('every value must be');
		}
		const mark = await verified({ values: [{ value: 1 }], written: ';' });
		expect(mark.content[0].text).toBe('verify_values: written must be "." or ",".');
		const bound = await verified({ values: [{ value: 1 }], maximumPages: 0 });
		expect(bound.isError).toBe(true);
	});

	it('refuses a file that changed since the digest it was given', async () => {
		const result = await verified({ values: [{ value: 1 }], digest: 'a'.repeat(64) });
		expect(result.isError).toBe(true);
		expect(result.content[0].text).toContain('has changed since');
	});
});

describe('check_citations', () => {
	const cited = (records: unknown) =>
		call('check_citations', { path: '/s.txt', records }, serving(pasted('s.txt', STATEMENT)));

	it('says what a clean result does not prove', async () => {
		const result = await cited([{ rows: [1], values: { label: 'CARTE AMAZON EU SARL' } }]);
		expect(result.content[0].text).toContain('every value is carried by the rows it cites.');
		expect(result.content[0].text).toContain('a record nobody claimed is');
		expect(result.isError).toBeUndefined();
	});

	it('names a value the cited rows do not print', async () => {
		const result = await cited([
			{ rows: [1], values: { label: 'CARTE AMAZON EU SARL', town: 'Lyon' } }
		]);
		expect(result.content[0].text).toContain('record 1, town: "Lyon" is not in row(s) 1');
		expect(result.structuredContent).toMatchObject({ checked: 2, carried: 1 });
	});

	it('is a verdict and not a failure of the tool', async () => {
		// Marked in error it would invite a host to retry a call whose answer
		// cannot change.
		const result = await cited([{ rows: [1], values: { town: 'Lyon' } }]);
		expect(result.isError).toBeUndefined();
		expect(result.content[0].text).toContain('Re-read it or drop it.');
	});

	it('reads a figure with the mark the document writes, not the one JSON does', async () => {
		// 12.4 against a page that writes 12,40. Read with the wrong mark the
		// check refuses a figure the document does carry.
		const result = await cited([{ rows: [1], values: { amount: 12.4 } }]);
		expect(result.structuredContent).toMatchObject({ checked: 1, carried: 1 });
	});

	it('reads a figure on a page that marks its decimals with a dot', async () => {
		// The other half of the rule above: written with the page's own mark,
		// which here is the one JSON writes anyway.
		const dotted = pasted('us.txt', 'INVOICE 4021;WIDGETS;1234.56\nINVOICE 4022;BOLTS;78.90');
		const result = await call(
			'check_citations',
			{ path: '/us.txt', records: [{ rows: [1], values: { total: 1234.56 } }] },
			serving(dotted)
		);
		expect(result.structuredContent).toMatchObject({ checked: 1, carried: 1 });
	});

	it('refuses a figure JSON wrote with an exponent', async () => {
		// 1e-7 read from its first digit would be carried by any row printing 1.
		const ones = pasted('ones.txt', 'ITEM A;1\nITEM B;2');
		const result = await call(
			'check_citations',
			{ path: '/ones.txt', records: [{ rows: [1], values: { qty: 1e-7 } }] },
			serving(ones)
		);
		expect(result.structuredContent).toMatchObject({ checked: 1, carried: 0 });
	});

	it('still refuses a figure the document rounded away', async () => {
		expect(
			(await cited([{ rows: [2], values: { amount: 750.5 } }])).structuredContent
		).toMatchObject({ carried: 0 });
	});

	it('counts a row number nobody printed as carrying nothing', async () => {
		const result = await cited([{ rows: [99], values: { label: 'CARTE AMAZON EU SARL' } }]);
		expect(result.structuredContent).toMatchObject({ carried: 0 });
	});

	it('refuses a records array that is not records', async () => {
		// Half understood, a record whose rows came through as a string would be
		// checked against no text and every value reported missing: a wrong
		// answer wearing the shape of a right one.
		for (const bad of [
			[null],
			['a record'],
			[{ rows: '1', values: {} }],
			[{ rows: [1.5], values: {} }],
			[{ rows: [1] }],
			[{ rows: [1], values: [] }],
			[{ rows: [1], values: { a: null } }]
		]) {
			const result = await cited(bad);
			expect(result.isError).toBe(true);
			expect(result.content[0].text).toContain('every record must be');
		}
	});

	it('reads no figure across two cells when asked to keep them apart', async () => {
		// Joined, the cells 12 and 345 print `12 345`, a thousands group carrying a
		// figure neither cell holds. Apart is the caller's choice, not the default:
		// it also loses a figure the cut split across two cells.
		const split = serving(pasted('split.txt', 'REF A;12;345\nREF B;7;8'));
		const claim = { path: '/split.txt', records: [{ rows: [1], values: { total: 12345 } }] };
		const joined = await call('check_citations', claim, split);
		expect(joined.structuredContent).toMatchObject({ carried: 1 });
		const apart = await call('check_citations', { ...claim, cells: 'apart' }, split);
		expect(apart.structuredContent).toMatchObject({ carried: 0 });
		const kept = await call(
			'check_citations',
			{ ...claim, cells: 'apart', records: [{ rows: [1], values: { first: 12, second: 345 } }] },
			split
		);
		expect(kept.structuredContent).toMatchObject({ checked: 2, carried: 2 });
	});

	it('refuses a way of joining cells it does not know', async () => {
		const result = await call(
			'check_citations',
			{ path: '/s.txt', records: [], cells: 'glued' },
			serving(pasted('s.txt', STATEMENT))
		);
		expect(result.isError).toBe(true);
		expect(result.content[0].text).toBe('check_citations: cells must be joined or apart.');
	});

	it('refuses a call with no path or no records', async () => {
		const capabilities = serving(pasted('s.txt', STATEMENT));
		expect((await call('check_citations', { records: [] }, capabilities)).isError).toBe(true);
		expect((await call('check_citations', { path: '/s.txt' }, capabilities)).isError).toBe(true);
	});

	it('checks against a real PDF, the whole chain and not a stub', async () => {
		const pdf = pdfWithText([
			{ word: '02/05/2026', x: 50, y: 700 },
			{ word: 'CARTE AMAZON', x: 150, y: 700 },
			{ word: '12,40', x: 430, y: 700 }
		]);
		const capabilities = serving(new File([pdf], 'one.pdf', { type: 'application/pdf' }));
		const result = await call(
			'check_citations',
			{
				path: '/one.pdf',
				records: [{ rows: [1], values: { amount: 12.4, label: 'CARTE AMAZON' } }]
			},
			capabilities
		);
		expect(result.structuredContent).toMatchObject({ file: 'one.pdf', checked: 2, carried: 2 });
	});
});

describe('a reading named by its digest', () => {
	/** The same path, answering a different file from the second call on. */
	function replacedAfterFirstOpen(first: string, then: string): McpCapabilities {
		let opened = 0;
		return serving(async () => pasted('s.txt', opened++ === 0 ? first : then));
	}

	it('names the bytes it read, on both tools', async () => {
		const capabilities = serving(pasted('s.txt', STATEMENT));
		const read = await call('read_table', { path: 's.txt' }, capabilities);
		const digest = (read.structuredContent as { digest: string }).digest;
		expect(digest).toMatch(/^[0-9a-f]{64}$/);
		const check = await call(
			'check_citations',
			{ path: 's.txt', digest, records: [{ rows: [1], values: { amount: 12.4 } }] },
			capabilities
		);
		expect(check.isError).toBeUndefined();
		expect(check.structuredContent).toMatchObject({ digest, carried: 1 });
	});

	it('refuses a second page of a file replaced since the first', async () => {
		const capabilities = replacedAfterFirstOpen(STATEMENT, STATEMENT.replace('12,40', '99,99'));
		const first = await call('read_table', { path: 's.txt', limit: 1 }, capabilities);
		const digest = (first.structuredContent as { digest: string }).digest;
		const next = await call('read_table', { path: 's.txt', from: 2, digest }, capabilities);
		expect(next.isError).toBe(true);
		expect(next.content[0].text).toContain('has changed since the reading');
	});

	it('refuses to check citations against rows the file no longer has', async () => {
		const capabilities = replacedAfterFirstOpen(STATEMENT, STATEMENT.replace('12,40', '99,99'));
		const first = await call('read_table', { path: 's.txt' }, capabilities);
		const digest = (first.structuredContent as { digest: string }).digest;
		const check = await call(
			'check_citations',
			{ path: 's.txt', digest, records: [{ rows: [1], values: { amount: 99.99 } }] },
			capabilities
		);
		expect(check.isError).toBe(true);
		expect(check.structuredContent).toBeUndefined();
	});
});

/**
 * Whether a structured answer satisfies the advertised schema: every required
 * field of the one `oneOf` branch whose verdict admits it, and no field the
 * schema does not name. Enough of JSON Schema to catch the two drifts seen
 * here, a refusal with no `rows` and a field the schema never heard of.
 */
function satisfies(schema: (typeof TOOLS)[number]['outputSchema'], data: unknown): boolean {
	if (typeof data !== 'object' || data === null) return false;
	const answer = data as Record<string, unknown>;
	const branches = schema.oneOf.filter((branch) =>
		(branch.properties.verdict.enum as readonly string[]).includes(String(answer.verdict))
	);
	if (branches.length !== 1) return false;
	const known = Object.keys(schema.properties);
	return (
		branches[0].required.every((field) => field in answer) &&
		Object.keys(answer).every((field) => known.includes(field))
	);
}

describe('the schema the server advertises', () => {
	it('admits the refusal every tool can answer with, and still requires the reading of a reading', async () => {
		// The refusal is { verdict: 'unreadable', reason? } and nothing else. A
		// schema that required rows of it made a strict client reject the one
		// answer that says "do not lean on this".
		const read = TOOLS.find((tool) => tool.name === 'read_table');
		if (read === undefined) throw new Error('read_table is not advertised');
		const refused = await call('read_table', { path: '/x.pdf' }, serving(pasted('empty.pdf', '')));
		expect(refused.structuredContent).toEqual({ verdict: 'unreadable', reason: 'empty' });
		expect(satisfies(read.outputSchema, refused.structuredContent)).toBe(true);

		const reading = await call(
			'read_table',
			{ path: 's.txt' },
			serving(pasted('s.txt', STATEMENT))
		);
		expect(satisfies(read.outputSchema, reading.structuredContent)).toBe(true);
		expect(satisfies(read.outputSchema, { verdict: 'reliable' })).toBe(false);
		expect(satisfies(read.outputSchema, { verdict: 'unreadable', rows: [] })).toBe(true);
		expect(satisfies(read.outputSchema, { verdict: 'unreadable', guess: 1 })).toBe(false);
	});

	it('declares the same answer or refusal on every tool', () => {
		for (const tool of TOOLS) {
			expect(tool.outputSchema.required).toEqual(['verdict']);
			expect(tool.outputSchema.oneOf[1]).toEqual({
				properties: { verdict: { type: 'string', enum: ['unreadable'] } },
				required: ['verdict']
			});
			expect(tool.outputSchema.oneOf[0].required).toContain('verdict');
			expect(tool.outputSchema.properties.reason.type).toBe('string');
		}
	});

	it('offers every origin a reading can carry, and no other', () => {
		// Declared twice - the type and the schema - and the day `docx` was added
		// to one, the other still said `pdf, text, image`. A client validating
		// against the advertised schema rejects a perfectly good reading.
		const read = TOOLS.find((tool) => tool.name === 'read_table');
		const origin = read?.outputSchema.properties.origin;
		expect(origin).toEqual({ type: 'string', enum: [...ORIGINS] });
	});
});

describe('the verdict', () => {
	it('opens a clean reading on reliable, and says what reliable is not', async () => {
		const result = await call(
			'read_table',
			{ path: 'statement.txt' },
			serving(pasted('statement.txt', STATEMENT))
		);
		expect(result.structuredContent?.verdict).toBe('reliable');
		expect(result.content[0].text).toContain('verdict: reliable');
		expect(result.content[0].text).toContain('not the same as "this reading is right"');
	});

	it('is doubtful as soon as one thing looked wrong', async () => {
		const result = await call(
			'read_table',
			{ path: 'prose.txt' },
			serving(pasted('prose.txt', 'one line of prose\nand another one'))
		);
		expect(result.structuredContent?.verdict).toBe('doubtful');
		expect(result.content[0].text).toContain('verdict: doubtful');
	});

	it('is doubtful when maximumPages left a page unread, clean as the page read may be', async () => {
		const row = (y: number, date: string, label: string, amount: string) => [
			{ word: date, x: 50, y },
			{ word: label, x: 150, y },
			{ word: amount, x: 400, y }
		];
		const clean = [
			...row(700, '02/05/2026', 'AMAZON', '12,40'),
			...row(680, '03/05/2026', 'LOYER', '750,00'),
			...row(660, '05/05/2026', 'SNCF', '68,00')
		];
		const file = new File([pdfWithPages([clean, clean])], 'two.pdf', { type: 'application/pdf' });
		const whole = await call('read_table', { path: '/x.pdf' }, serving(file));
		expect(whole.structuredContent?.verdict).toBe('reliable');
		const cut = await call('read_table', { path: '/x.pdf', maximumPages: 1 }, serving(file));
		expect(cut.structuredContent?.verdict).toBe('doubtful');
		expect(cut.content[0].text).toContain(
			'verdict: doubtful - 1 page(s) left unread past maximumPages.'
		);
	});

	it('is unreadable when the file did not open, with the reason', async () => {
		const result = await call(
			'find_amounts',
			{ path: 'broken.pdf' },
			serving(new File(['this is not a PDF at all'], 'broken.pdf', { type: 'application/pdf' }))
		);
		expect(result.isError).toBe(true);
		expect(result.content[0].text).toMatch(/^verdict: unreadable - /);
		expect(result.structuredContent?.verdict).toBe('unreadable');
	});

	it('carries what the person can do about it, when whoever launched it knows', async () => {
		const world = {
			...serving(new File([''], 'empty.csv')),
			advise: (reason: string) => (reason === 'empty' ? 'Save it again.' : null)
		};
		const refused = await call('read_table', { path: 'empty.csv' }, world);
		expect(refused.content[0].text).toMatch(
			/^verdict: unreadable - .+ \(empty\)\nSave it again\.$/
		);
		// Named by nobody, the refusal is the reason and nothing else.
		const silent = await call(
			'read_table',
			{ path: 'empty.csv' },
			{ ...world, advise: () => null }
		);
		expect(silent.content[0].text).toMatch(/\(empty\)$/);
	});

	it('travels with every tool that reads', async () => {
		const serve = serving(pasted('statement.txt', STATEMENT));
		for (const name of ['read_table', 'find_amounts', 'find_dates']) {
			const result = await call(name, { path: 'statement.txt' }, serve);
			expect(result.structuredContent?.verdict).toBe('reliable');
		}
		const checked = await call('check_citations', { path: 'statement.txt', records: [] }, serve);
		expect(checked.structuredContent?.verdict).toBe('reliable');
		expect(checked.content[0].text.split('\n')[1]).toMatch(/^verdict: reliable - /);
	});
});

describe('find_amounts', () => {
	it('finds the sums of money, where the page printed them', async () => {
		const result = await call(
			'find_amounts',
			{ path: 'statement.txt' },
			serving(pasted('statement.txt', STATEMENT))
		);
		expect(result.structuredContent?.amounts).toEqual([
			{ row: 1, column: 3, written: '12,40', value: 12.4 },
			{ row: 2, column: 3, written: '750,00', value: 750 },
			{ row: 3, column: 3, written: '68,00', value: 68 }
		]);
		expect(result.structuredContent?.decimals).toBe(2);
		expect(result.content[0].text).toContain('row 2, column 3: 750,00 -> 750');
		expect(result.content[0].text).toContain('What it means');
	});

	it('takes every number when asked for no decimals at all', async () => {
		const result = await call(
			'find_amounts',
			{ path: 'statement.txt', decimals: 0 },
			serving(pasted('statement.txt', STATEMENT))
		);
		const amounts = result.structuredContent?.amounts as { row: number; written: string }[];
		expect(amounts.length).toBeGreaterThan(3);
		expect(amounts.some((found) => found.written === '750,00')).toBe(true);
		expect(result.structuredContent?.decimals).toBe(0);
	});

	it('finds nothing when the page writes its figures with other decimals', async () => {
		const result = await call(
			'find_amounts',
			{ path: 'statement.txt', decimals: 1 },
			serving(pasted('statement.txt', STATEMENT))
		);
		expect(result.structuredContent?.amounts).toEqual([]);
		expect(result.structuredContent?.decimals).toBe(1);
		expect(result.content[0].text).toContain('0 figure(s) written with 1 decimal(s)');
	});

	it('refuses a number of decimals the schema does not admit, by name', async () => {
		// A host that validates against the schema never sends this; one that
		// does not is exactly the one whose mistakes have to be answered - and
		// answered, not rounded: 1.5 read as 2 is a guess under a reliable verdict.
		const serve = serving(pasted('statement.txt', STATEMENT));
		for (const decimals of [1.5, -1, 7, '2']) {
			const result = await call('find_amounts', { path: 'statement.txt', decimals }, serve);
			expect(result.isError).toBe(true);
			expect(result.content[0].text).toBe(
				'find_amounts: decimals must be a whole number from 0 to 6.'
			);
		}
	});

	it('names the rows it did not look in', async () => {
		const result = await call(
			'find_amounts',
			{ path: 'statement.txt', limit: 2 },
			serving(pasted('statement.txt', STATEMENT))
		);
		expect(result.structuredContent?.more).toBe(true);
		expect(result.content[0].text).toContain(
			'1 more row(s) not looked in. Call find_amounts again with from: 3'
		);
	});

	it('needs a path', async () => {
		const result = await call('find_amounts', {}, serving(pasted('x.txt', 'a')));
		expect(result.isError).toBe(true);
	});
});

describe('find_amounts and the decimal mark of the document', () => {
	it('reads each figure with the mark the document settled', async () => {
		const serve = serving(pasted('mix.tsv', 'a\t1,25\nb\t1,234\nc\t2,234'));
		const result = await call('find_amounts', { path: 'mix.tsv', decimals: 0 }, serve);
		const values = (result.structuredContent?.amounts as { value: number }[]).map((a) => a.value);
		expect(values).toEqual([1.25, 1.234, 2.234]);
	});
});

describe('find_dates', () => {
	it('never dates a cell in the given year when the cell writes its own', async () => {
		const serve = serving(pasted('leap.txt', '29/02/2025;CARTE;12,40\n02/05;CARTE;3,00'));
		const result = await call('find_dates', { path: 'leap.txt', year: 2024 }, serve);
		expect(result.structuredContent?.dates).toEqual([
			{ row: 2, column: 1, written: '02/05', date: '2024-05-02' }
		]);
	});

	it('finds the dates in the order given, where the page printed them', async () => {
		const result = await call(
			'find_dates',
			{ path: 'statement.txt' },
			serving(pasted('statement.txt', STATEMENT))
		);
		expect(result.structuredContent?.dates).toEqual([
			{ row: 1, column: 1, written: '02/05/2026', date: '2026-05-02' },
			{ row: 2, column: 1, written: '03/05/2026', date: '2026-05-03' },
			{ row: 3, column: 1, written: '05/05/2026', date: '2026-05-05' }
		]);
		expect(result.content[0].text).toContain('read as DMY');
	});

	it('reads the same digits the other way round when told to', async () => {
		const result = await call(
			'find_dates',
			{ path: 'statement.txt', dateOrder: 'MDY' },
			serving(pasted('statement.txt', STATEMENT))
		);
		const dates = result.structuredContent?.dates as { date: string }[];
		expect(dates[0].date).toBe('2026-02-05');
	});

	it('dates a row that prints no year only when the year is given', async () => {
		const serve = serving(pasted('short.txt', '02/05;CARTE AMAZON;12,40'));
		const without = await call('find_dates', { path: 'short.txt' }, serve);
		expect(without.structuredContent?.dates).toEqual([]);
		const withYear = await call('find_dates', { path: 'short.txt', year: 2026 }, serve);
		expect(withYear.structuredContent?.dates).toEqual([
			{ row: 1, column: 1, written: '02/05', date: '2026-05-02' }
		]);
	});

	it('says when the window starts past the last row', async () => {
		const result = await call(
			'find_dates',
			{ path: 'statement.txt', from: 9 },
			serving(pasted('statement.txt', STATEMENT))
		);
		expect(result.structuredContent?.dates).toEqual([]);
		expect(result.content[0].text).toContain('no row at 9: this reading has 3 row(s)');
	});

	it('needs a path', async () => {
		const result = await call('find_dates', {}, serving(pasted('x.txt', 'a')));
		expect(result.isError).toBe(true);
	});

	it('refuses an order of day and month it does not know rather than guessing one', async () => {
		const serve = serving(pasted('statement.txt', STATEMENT));
		for (const dateOrder of ['mdy', 'YMD', 3]) {
			const result = await call('find_dates', { path: 'statement.txt', dateOrder }, serve);
			expect(result.isError).toBe(true);
			expect(result.content[0].text).toBe(
				'find_dates: dateOrder must be DMY or MDY: the order is stated, never guessed.'
			);
		}
	});

	it('refuses a year outside the schema rather than dropping it', async () => {
		const serve = serving(pasted('short.txt', '02/05;CARTE AMAZON;12,40'));
		for (const year of [1850, 2026.5, '2026']) {
			const result = await call('find_dates', { path: 'short.txt', year }, serve);
			expect(result.isError).toBe(true);
			expect(result.content[0].text).toBe(
				'find_dates: year must be a whole year from 1900 to 2200.'
			);
		}
	});
});
