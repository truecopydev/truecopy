#!/usr/bin/env node
/*
 * npx truecopy a-document.pdf
 *
 * The shortest way to find out whether this library is any use on your own
 * documents: no install, no project, no line of code. It prints what the reading
 * decided - the cut into columns, what each column holds, how often it is
 * filled - and then what it could not vouch for.
 *
 * Deliberately no `kindOf`, no thresholds and no roles. Those need to know what
 * the documents mean, and the point of this command is to be useful before it
 * has been told anything. What it shows without them is the layer where a
 * reading goes wrong first: the cut.
 *
 * This is the only file in the package allowed to touch the filesystem. The
 * library runs in a browser, and a browser has no files.
 */

import { openAsBlob, statSync } from 'node:fs';
import { basename } from 'node:path';
import { describeDoubts, explainReading } from '../dist/explain.js';
import { readTable } from '../dist/table.js';
import { UnreadableDocument } from '../dist/open.js';
import { engineAdvice, servedWithEngine } from './engine.mjs';

const HELP = `truecopy - see what a reading of your document decides

  npx truecopy <file>            the cut, the columns, and what is not vouched for
  npx truecopy explain <file>    the same
  npx truecopy --json <file>     the same reading as data, for a program
  npx truecopy mcp               serve the reading to an assistant over MCP, on stdio

  Any file it can open: a PDF, a Word document, a CSV, a paste saved to disk.
`;

/** The arguments, with the verb and the flags dropped. One verb, so it is
 *  optional; one flag, so it is a word and not a parser. */
function fileFrom(argv) {
	const args = argv.filter((arg) => arg !== 'explain' && arg !== '--json');
	return args.length === 1 ? args[0] : null;
}

/**
 * The same reading, as data.
 *
 * A person reads the sentences above; a program - or an agent - branches on the
 * code, the page and the column. Handing it the prose and asking it to match
 * English is how a reading gets acted on wrong, and this library exists to stop
 * exactly that. The document itself is not written out: it carries every
 * positioned item on every page, which is megabytes nobody asked for.
 */
function asJson(table) {
	const { document, rows, pages, boundaries, findings } = table;
	return JSON.stringify(
		{
			file: document.name,
			origin: document.origin,
			// Past maximumPages the reading stops: a program must see that it is partial.
			complete: (document.pagesUnread ?? 0) === 0,
			pagesUnread: document.pagesUnread ?? 0,
			rows,
			pages: document.pages.map((page, index) => ({
				number: page.pageNumber,
				rows: pages[index],
				boundaries: boundaries[index]
			})),
			findings
		},
		null,
		'\t'
	);
}

async function run(argv) {
	/*
	 * The server as a verb, so that one package name is enough to start it:
	 * a registry entry names `truecopy mcp`, and `truecopy-mcp` stays for the
	 * configurations already written. Nothing else is printed here: the
	 * server owns standard output from this line on.
	 */
	if (argv[0] === 'mcp') {
		const served = await servedWithEngine();
		if (served !== null) return served;
		await import('./truecopy-mcp.mjs');
		return undefined;
	}
	const path = fileFrom(argv);
	if (path === null || path === '--help' || path === '-h') {
		process.stdout.write(HELP);
		return path === null ? 1 : 0;
	}

	/*
	 * Handed over as a blob backed by the file, as the server does: the library
	 * refuses a file over its size limit from `size` alone, where reading it
	 * first cost the whole file in memory before that refusal. A pipe or a
	 * device has no size to refuse and could hold the command for ever.
	 */
	if (!statSync(path).isFile()) throw new Error(`not a regular file: ${basename(path)}`);
	const bytes = await openAsBlob(path);
	const file = new File([bytes], basename(path), {
		type: path.toLowerCase().endsWith('.pdf') ? 'application/pdf' : ''
	});

	const table = await readTable(file);
	if (argv.includes('--json')) {
		process.stdout.write(`${asJson(table)}\n`);
		return 0;
	}

	/*
	 * The reading and then its doubts, in that order and from the library rather
	 * than from here: the MCP server prints the same two pieces, and the sentence
	 * a person is left with must not depend on which surface printed it.
	 */
	process.stdout.write(`${explainReading(table)}\n\n${describeDoubts(table.warnings)}\n`);
	return 0;
}

try {
	process.exitCode = await run(process.argv.slice(2));
} catch (error) {
	// A refusal is an answer, and it is worded for a person. Anything else is a
	// failure of this command, and it says which.
	const message =
		error instanceof UnreadableDocument
			? `${error.message} (${error.reason})`
			: `could not read that file: ${error.message}`;
	const advice = engineAdvice(error.reason, 'truecopy <file>');
	process.stderr.write(`${advice === null ? message : [message, advice].join('\n')}\n`);
	process.exitCode = 1;
}
