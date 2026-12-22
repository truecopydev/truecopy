import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { TOOLS } from '../src/mcp.js';

/*
 * What the integration pages say, held without running a client. The programs
 * themselves are run by `npm run integrations`, which downloads the frameworks.
 */
const DIRECTORY = 'docs/integrations';
const read = (path: string) => readFileSync(path, 'utf8');
const INDEX = read(`${DIRECTORY}/README.md`);
const PAGES = readdirSync(DIRECTORY).filter((name) => name !== 'README.md');

const LAUNCH = ['-y', '-p', 'truecopy', '-p', 'pdfjs-dist', 'truecopy-mcp'];
const blocks = (page: string, language: string) =>
	page
		.split(`\`\`\`${language}\n`)
		.slice(1)
		.map((rest) => rest.split('\n```')[0]);

const SENTENCE = blocks(INDEX, 'text')[0];

describe('the integration pages', () => {
	it('carry one sentence, and it names tools the server lists', () => {
		const named = [...SENTENCE.matchAll(/\b[a-z]+_[a-z_]+\b/g)].map(([name]) => name);
		expect(named).toEqual(['verify_values', 'read_table', 'check_citations']);
		const listed = TOOLS.map((tool) => tool.name as string);
		expect(listed).toEqual(expect.arrayContaining(named));
	});

	it.each(PAGES)('%s is in the index, carries the sentence and starts the server', (name) => {
		const page = read(`${DIRECTORY}/${name}`);
		expect(INDEX).toContain(`](${name})`);
		expect(page).toContain(SENTENCE);
		// Read as words: a shell line, a JSON array, Python and TOML quote them apart.
		const words = page.replaceAll(/["',[\]]/g, ' ').replaceAll(/\s+/g, ' ');
		expect(words).toContain(`${LAUNCH.join(' ')} `);
	});

	it.each(['claude-desktop.md', 'cursor.md', 'vs-code.md'])('%s holds valid JSON', (name) => {
		const [block] = blocks(read(`${DIRECTORY}/${name}`), 'json');
		const { mcpServers } = JSON.parse(block) as {
			mcpServers: { truecopy: { command: string; args: string[] } };
		};
		expect(mcpServers.truecopy).toMatchObject({ command: 'npx', args: LAUNCH });
	});
});
