#!/usr/bin/env node
/*
 * truecopy as an MCP server, over stdio.
 *
 *     {
 *       "mcpServers": {
 *         "truecopy": {
 *           "command": "npx",
 *           "args": ["-y", "-p", "truecopy", "-p", "pdfjs-dist", "truecopy-mcp"]
 *         }
 *       }
 *     }
 *
 * This file is the half that touches the world: standard input, standard
 * output, and the filesystem. Everything it decides is in `src/mcp.ts`, which
 * touches none of the three and is tested on its own. Same reason the command
 * next to it is thin - what talks to the world should be short enough to read
 * in one sitting.
 *
 * STANDARD OUTPUT CARRIES THE PROTOCOL AND NOTHING ELSE. One stray line there
 * is not a cosmetic defect: the client is parsing a stream of JSON-RPC and a
 * sentence in the middle of it ends the session. pdf.js prints a warning on
 * almost every real document, so the two console channels that would land on
 * stdout are moved to stderr before anything is loaded.
 */

import { Buffer } from 'node:buffer';
import { openAsBlob, readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { respond } from '../dist/mcp.js';
import { engineAdvice } from './engine.mjs';

console.log = console.info = (...parts) => process.stderr.write(`${parts.join(' ')}\n`);

const here = dirname(dirname(fileURLToPath(import.meta.url)));
const { version } = JSON.parse(readFileSync(join(here, 'package.json'), 'utf8'));

/*
 * Where this server may read, when whoever launched it says so.
 *
 * A model choosing the path is the whole point of the tool and also the whole
 * risk: a document is a file, and so is a private key. Left unset the server
 * reads what the account running it can read, exactly like the command; set,
 * nothing outside that directory is opened, symbolic links included - the
 * check is made on the resolved path, or a link inside the root would walk
 * straight back out of it.
 */
const ROOT = process.env.TRUECOPY_MCP_ROOT;
const root = ROOT === undefined || ROOT === '' ? null : confinement(ROOT);

/*
 * A confinement that cannot be resolved STOPS the server rather than widening
 * it. Silently reading everything because a directory was mistyped is the one
 * outcome nobody would notice, and the raw ENOENT this used to die of names a
 * path without naming the setting that carries it.
 */
function confinement(directory) {
	try {
		return realpathSync(resolve(directory));
	} catch {
		process.stderr.write(`truecopy-mcp: TRUECOPY_MCP_ROOT is not a directory here: ${directory}\n`);
		process.exit(1);
	}
}

// Returns the RESOLVED path, the one the check was made on: handing back the
// path as given reopened it later through its links, and a link swapped in
// between led outside the root after the check had passed.
function within(path) {
	if (root === null) return path;
	const real = realpathSync(path);
	const step = relative(root, real);
	if (step === '' || (!step.startsWith('..') && !isAbsolute(step))) return real;
	throw new Error(`outside TRUECOPY_MCP_ROOT: ${basename(path)}`);
}

/**
 * The one impure capability the protocol needs: bytes behind a path.
 *
 * Handed over as a blob backed by the file, not read: the library refuses a
 * file over its size limit from `size` alone, so a three gigabyte path costs a
 * stat rather than three gigabytes of this process.
 */
async function open(path) {
	const asked = resolve(path);
	const bytes = await openAsBlob(within(asked));
	return new File([bytes], basename(asked), {
		type: asked.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'text/plain'
	});
}

/* A model that reads "install pdfjs-dist" has nowhere to install it: what the
 * person can change is the command that starts this server. */
const world = {
	open,
	version,
	advise: (reason) => engineAdvice(reason, 'truecopy-mcp')
};

function send(message) {
	process.stdout.write(`${JSON.stringify(message)}\n`);
}

/*
 * A message is a line, and a line can arrive in pieces or several at a time.
 * The tail is kept rather than parsed: a chunk that ends mid-object is the
 * normal case on a pipe, and treating it as a parse error would drop a request
 * the client believes it sent.
 */
let pending = '';

/*
 * Two bounds a defective client could otherwise walk through without opening
 * a single document, and so without meeting any of its limits: a line that
 * never ends grows `pending` for ever, and calls sent faster than they are read
 * pile up in `waiting` with their arguments. Both are refused out loud. A JSON
 * request naming a path and a few options is a few hundred bytes.
 */
const MAX_MESSAGE_BYTES = 1024 * 1024;
const MAX_WAITING = 32;
/*
 * A batch is answered whole, in one array held in memory until its last call
 * is done. A line under the size limit still holds twenty thousand
 * `tools/list`, and each of them answers with the whole catalogue.
 */
const MAX_BATCH = 64;
let skippingTooLong = false;

/*
 * Two readings at a time, and the rest wait their turn. A reading holds a whole
 * document in memory and parts of it are synchronous, so ten calls at once
 * would take the memory of ten documents and keep `ping` waiting behind all of
 * them. Only tool calls queue: everything else is answered as it arrives.
 */
const READINGS_AT_ONCE = 2;
let running = 0;
const waiting = [];

/* A finished reading hands its slot straight to the next one in line, so no
 * call arriving in between can take it and make three. */
async function inTurn(work) {
	if (running >= READINGS_AT_ONCE) await new Promise((go) => waiting.push(go));
	else running += 1;
	try {
		return await work();
	} finally {
		const next = waiting.shift();
		if (next === undefined) running -= 1;
		else next();
	}
}

/** The answer to one message, `null` when none is due. */
async function answerTo(message) {
	if (message?.method !== 'tools/call') return respond(message, world);
	if (running >= READINGS_AT_ONCE && waiting.length >= MAX_WAITING) {
		return {
			jsonrpc: '2.0',
			id: message.id ?? null,
			error: { code: -32000, message: `busy: ${MAX_WAITING} readings already waiting, try again` }
		};
	}
	return inTurn(() => respond(message, world));
}

async function take(line) {
	if (line.trim() === '') return;
	let message;
	try {
		message = JSON.parse(line);
	} catch {
		send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'invalid JSON' } });
		return;
	}
	/*
	 * Handled as they arrive rather than one after another. A reading has a
	 * thirty second deadline, and a client that cannot get an answer to `ping`
	 * while one runs concludes the server is dead. Each answer is written by a
	 * single call, so two of them cannot interleave on the stream.
	 */
	if (!Array.isArray(message)) {
		const answer = await answerTo(message);
		if (answer !== null) send(answer);
		return;
	}
	// A batch, which the 2025-03-26 revision makes a server accept: one array of
	// answers, and nothing at all when it held notifications only.
	if (message.length === 0) {
		send({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'empty batch' } });
		return;
	}
	if (message.length > MAX_BATCH) {
		send({
			jsonrpc: '2.0',
			id: null,
			error: { code: -32600, message: `batch over ${MAX_BATCH} messages, refused` }
		});
		return;
	}
	const answers = (await Promise.all(message.map(answerTo))).filter((answer) => answer !== null);
	if (answers.length > 0) send(answers);
}

process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
	const lines = (pending + chunk).split('\n');
	pending = lines.pop() ?? '';
	if (skippingTooLong && lines.length > 0) {
		// The end of the line refused earlier: it is dropped, not parsed.
		lines.shift();
		skippingTooLong = false;
	}
	if (!skippingTooLong && Buffer.byteLength(pending) > MAX_MESSAGE_BYTES) {
		pending = '';
		skippingTooLong = true;
		send({
			jsonrpc: '2.0',
			id: null,
			error: { code: -32600, message: `message over ${MAX_MESSAGE_BYTES} bytes, refused` }
		});
	}
	if (skippingTooLong) pending = '';
	for (const line of lines) {
		if (Buffer.byteLength(line) > MAX_MESSAGE_BYTES) {
			send({
				jsonrpc: '2.0',
				id: null,
				error: { code: -32600, message: `message over ${MAX_MESSAGE_BYTES} bytes, refused` }
			});
			continue;
		}
		void take(line).catch((error) => process.stderr.write(`truecopy-mcp: ${error.message}\n`));
	}
});
process.stdin.on('end', () => {
	process.exitCode = 0;
});
