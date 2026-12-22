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

function runsTheNewestEngine(node) {
	const [major, minor] = node.split('.').map(Number);
	return major > 22 || (major === 22 && minor >= 13);
}

const runsNewest = runsTheNewestEngine(process.versions.node);
const enginePackage = runsNewest ? ENGINE : `${ENGINE}@${OLDER_ENGINE}`;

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
export function engineAdvice(reason, command) {
	const line = `npx -y -p truecopy -p ${enginePackage} ${command}`;
	if (reason === 'no-engine') return `Run it as: ${line}`;
	const installed = installedEngine();
	if (reason !== 'not-opened' || runsNewest || installed === null) return null;
	if (installed.startsWith('6.2.')) return null;
	return `Node ${process.versions.node} opens no PDF with ${ENGINE} ${installed}. Run it as: ${line}`;
}

/** npm's own cli when npm started this process, and null under anything else. */
function npmCli() {
	const cli = process.env.npm_execpath ?? '';
	return /^np[mx]-cli\.[cm]?js$/.test(basename(cli)) ? cli : null;
}

/**
 * Serve from a second process that has the engine, on the same three streams.
 *
 * False when there was nothing to do or npm could not do it - offline, for one:
 * the caller then serves without an engine, which still reads everything that
 * is not a PDF and names the engine when asked for one.
 */
export async function servedWithEngine() {
	const npm = npmCli();
	if (npm === null || installedEngine() !== null) return false;
	const range = runsNewest ? peerDependencies[ENGINE] : OLDER_ENGINE;
	const child = spawn(
		process.execPath,
		[
			npm,
			'exec',
			'--yes',
			`--package=truecopy@${version}`,
			`--package=${ENGINE}@${range}`,
			'--',
			'truecopy-mcp'
		],
		{ stdio: 'inherit' }
	);
	for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'])
		process.on(signal, () => child.kill(signal));
	const code = await new Promise((settle) => {
		child.on('error', () => settle(1));
		child.on('close', (status, signal) => settle(signal === null ? status : 0));
	});
	return code === 0;
}
