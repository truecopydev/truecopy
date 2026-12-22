import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { pdfWithText } from '../src/kit.js';
import { engineAdvice } from './engine.mjs';

/*
 * What `npx truecopy mcp` leaves on disk: the package and no engine beside it.
 * That is how an MCP registry starts the server, and every PDF was refused.
 */
const ALONE = mkdtempSync(join(tmpdir(), 'truecopy-alone-'));
for (const part of ['bin', 'dist', 'package.json']) {
	cpSync(part, join(ALONE, part), { recursive: true });
}
const { version, peerDependencies } = JSON.parse(readFileSync('package.json', 'utf8')) as {
	version: string;
	peerDependencies: Record<string, string>;
};

const STATEMENT = join(ALONE, 'statement.pdf');
writeFileSync(STATEMENT, pdfWithText([{ word: '2018', x: 50, y: 700 }]));

const READ = `${JSON.stringify({
	jsonrpc: '2.0',
	id: 1,
	method: 'tools/call',
	params: { name: 'read_table', arguments: { path: STATEMENT } }
})}\n`;

/** An npm that says what it was asked, and ends the fetch then the server as told. */
function npmThat(fetch: number, server = 0, name = 'npm-cli.js'): string {
	const path = join(mkdtempSync(join(tmpdir(), 'truecopy-npm-')), name);
	writeFileSync(
		path,
		`process.stderr.write(JSON.stringify(process.argv.slice(2)) + '\\n');
		process.exit(process.argv.at(-1) === 'truecopy-mcp' ? ${server} : ${fetch});`
	);
	return path;
}

function serve(command: string[], npm: string | undefined) {
	const env = { ...process.env };
	delete env.npm_execpath;
	if (npm !== undefined) env.npm_execpath = npm;
	const { stdout, stderr, status } = spawnSync(process.execPath, command, {
		cwd: ALONE,
		env,
		input: READ,
		encoding: 'utf8'
	});
	return { stdout, stderr, status };
}

const [major, minor] = process.versions.node.split('.').map(Number);
const newest = major > 22 || (major === 22 && minor >= 13);
const enginePackage = newest ? 'pdfjs-dist' : 'pdfjs-dist@~6.2.108';

describe('a server started without a PDF engine', () => {
	const packages = [
		'exec',
		'--yes',
		`--package=truecopy@${version}`,
		`--package=pdfjs-dist@${newest ? peerDependencies['pdfjs-dist'] : '~6.2.108'}`,
		'--'
	];

	it('is started again by the same npm, once the engine is fetched', () => {
		const { stdout, stderr } = serve(['bin/truecopy.mjs', 'mcp'], npmThat(0));
		const asked = stderr.trim().split('\n');
		expect(asked.map((line) => JSON.parse(line) as string[])).toEqual([
			[...packages, 'truecopy', '--help'],
			[...packages, 'truecopy-mcp']
		]);
		// The second process answers, so this one must not.
		expect(stdout).toBe('');
	});

	it('ends as the second process ended, and does not serve after it', () => {
		const { stdout, status } = serve(['bin/truecopy.mjs', 'mcp'], npmThat(0, 3));
		expect(status).toBe(3);
		expect(stdout).toBe('');
	});

	it('serves without one when npm cannot bring it, and names the command to run', () => {
		const { stdout, stderr } = serve(['bin/truecopy.mjs', 'mcp'], npmThat(1));
		expect(stderr).toContain('npm could not fetch pdfjs-dist, serving without a PDF engine');
		const { result } = JSON.parse(stdout) as {
			result: { isError: boolean; content: { text: string }[] };
		};
		expect(result.isError).toBe(true);
		expect(result.content[0].text).toContain(
			`Run it as: npx -y -p truecopy -p ${enginePackage} truecopy-mcp`
		);
	});

	it.each([
		['nothing but node', undefined],
		['another package manager', npmThat(0, 0, 'pnpm.cjs')]
	])('asks nobody when started by %s', (_, npm) => {
		const { stdout, stderr } = serve(['bin/truecopy.mjs', 'mcp'], npm);
		expect(stdout).toContain('no-engine');
		expect(stderr).toBe('');
	});

	it('asks nobody as truecopy-mcp, whose command line says what to install', () => {
		const { stdout, stderr } = serve(['bin/truecopy-mcp.mjs'], npmThat(0));
		expect(stdout).toContain('no-engine');
		expect(stderr).toBe('');
	});

	it('gives the command line its own way out', () => {
		const { stderr } = serve(['bin/truecopy.mjs', STATEMENT], undefined);
		expect(stderr).toContain('(no-engine)');
		expect(stderr).toContain(`npx -y -p truecopy -p ${enginePackage} truecopy <file>`);
	});
});

describe('the advice under a refusal', () => {
	const given = (reason: string, node: string, installed: string | null) =>
		engineAdvice(reason, 'truecopy <file>', { node, installed });

	it.each(['20.20.2', '22.12.0'])('names the older engine on Node %s', (node) => {
		const line = 'npx -y -p truecopy -p pdfjs-dist@~6.2.108 truecopy <file>';
		expect(given('no-engine', node, null)).toBe(`Run it as: ${line}`);
		expect(given('not-opened', node, '6.3.289')).toBe(
			`Node ${node} opens no PDF with pdfjs-dist 6.3.289. Run it as: ${line}`
		);
	});

	it('says nothing when the engine is not what refused the file', () => {
		expect(given('not-opened', '20.20.2', '6.2.108')).toBeNull();
		expect(given('not-opened', '20.20.2', null)).toBeNull();
		expect(given('not-opened', '22.13.0', '6.3.289')).toBeNull();
		expect(given('empty', '20.20.2', '6.3.289')).toBeNull();
	});
});
