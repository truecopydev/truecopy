/*
 * The PDF engine, for the two commands.
 *
 * `pdfjs-dist` is an optional peer, so npm never fetches it on its own. A
 * person who types the command can name it with a second `-p`. An MCP registry
 * cannot: its entry says one package and one argument, `npx truecopy mcp`, and
 * a server started that way refused every PDF as `no-engine`.
 *
 * So `truecopy mcp`, started by npm without an engine beside it, asks the same
 * npm to start it again with one. `truecopy-mcp` never does: its command line
 * already says what to install.
 */

import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename } from 'node:path';
import { URL } from 'node:url';

const { version, peerDependencies } = JSON.parse(
	readFileSync(new URL('../package.json', import.meta.url), 'utf8')
);

const ENGINE = 'pdfjs-dist';

/* The last engine that runs below Node 22.13, where 6.3 opens no PDF. */
const OLDER_ENGINE = '~6.2.108';

/* A client gives up on a server that stays silent for about a minute. Past this,
 * one that reads everything but PDFs is worth more than none. */
const FETCH_MILLISECONDS = 30_000;

function runsTheNewestEngine(node) {
	const [major, minor] = node.split('.').map(Number);
	return major > 22 || (major === 22 && minor >= 13);
}

const load = createRequire(import.meta.url);

/** The version of the engine installed beside this package, or null. */
function installedEngine() {
	try {
		return load(`${ENGINE}/package.json`).version;
	} catch {
		return null;
	}
}

/**
 * What to run instead, when a PDF was refused for want of an engine this Node
 * can use. Null when the refusal has nothing to do with the engine.
 */
export function engineAdvice(
	reason,
	command,
	{ node = process.versions.node, installed = installedEngine() } = {}
) {
	const newest = runsTheNewestEngine(node);
	const engine = newest ? ENGINE : `${ENGINE}@${OLDER_ENGINE}`;
	const line = `npx -y -p truecopy -p ${engine} ${command}`;
	if (reason === 'no-engine') return `Run it as: ${line}`;
	if (reason !== 'not-opened' || newest || installed === null) return null;
	if (installed.startsWith('6.2.')) return null;
	return `Node ${node} opens no PDF with ${ENGINE} ${installed}. Run it as: ${line}`;
}

/** npm's own cli when npm started this process, and null under anything else. */
function npmCli() {
	const cli = process.env.npm_execpath ?? '';
	return /^np[mx]-cli\.[cm]?js$/.test(basename(cli)) ? cli : null;
}

/** Run a process to its end; the exit code, or 1 when it could not start or was killed. */
function ended(args, options) {
	const child = spawn(process.execPath, args, options);
	const code = new Promise((settle) => {
		child.on('error', () => settle(1));
		child.on('close', (status) => settle(status ?? 1));
	});
	return { child, code };
}

/**
 * Serve from a second process that has the engine, on the same three streams.
 *
 * Null when there was nothing to do or npm could not do it - offline, for one:
 * the caller then serves without an engine, which still reads everything that
 * is not a PDF and names the engine when asked for one. Otherwise the exit code
 * of that server, whatever it is: once it was handed the streams, a second one
 * would start in the middle of a conversation. That is why the packages are
 * fetched first, by a run that is given no standard input.
 */
export async function servedWithEngine() {
	const npm = npmCli();
	if (npm === null || installedEngine() !== null) return null;
	const newest = runsTheNewestEngine(process.versions.node);
	const withEngine = [
		npm,
		'exec',
		'--yes',
		`--package=truecopy@${version}`,
		`--package=${ENGINE}@${newest ? peerDependencies[ENGINE] : OLDER_ENGINE}`,
		'--'
	];
	const fetching = ended([...withEngine, 'truecopy', '--help'], {
		stdio: ['ignore', 'ignore', 'inherit'],
		timeout: FETCH_MILLISECONDS
	});
	const fetched = await fetching.code;
	if (fetched !== 0) {
		process.stderr.write(`truecopy: npm could not fetch ${ENGINE}, serving without a PDF engine\n`);
		return null;
	}
	const { child, code } = ended([...withEngine, 'truecopy-mcp'], { stdio: 'inherit' });
	for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'])
		process.on(signal, () => child.kill(signal));
	return code;
}
