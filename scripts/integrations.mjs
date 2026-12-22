#!/usr/bin/env node
/*
 * The programs of docs/integrations, run as printed.
 *
 *     npm run integrations            every page that carries a program
 *     npm run integrations langchain  one of them
 *
 * Each program is taken out of its page, unchanged, and run against the real
 * framework and the real server from npm. ONE thing is not real: the model. The
 * two addresses an SDK reads from its environment point at a stub here, which
 * answers the first request with a call to `verify_values` and the next with a
 * fixed sentence. So a green run proves the wiring - the tools reach the model,
 * the server's instructions or the sentence reach it too, the call comes back
 * with the figure contradicted - and says NOTHING about what a model decides to
 * call. That is measured in the public bench.
 *
 * Out of the gate on purpose: it downloads five frameworks. The versions are
 * pinned, so a red run means the page or the server moved.
 */

import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { URL, fileURLToPath } from 'node:url';
import { pdfWithText } from '../dist/kit.js';

const PAGES = {
	'openai-agents': { pip: ['openai-agents==0.29.0'] },
	langchain: {
		pip: ['langchain==1.7.1', 'langchain-mcp-adapters==0.3.2', 'langchain-openai==1.8.11']
	},
	llamaindex: {
		pip: [
			'llama-index-core==0.14.26',
			'llama-index-tools-mcp==0.4.8',
			'llama-index-llms-openai==0.9.1'
		]
	},
	'anthropic-sdk': { pip: ['anthropic[mcp]==2.24.0'] },
	'vercel-ai-sdk': { npm: ['ai@7.1.17', '@ai-sdk/mcp@2.0.121', '@ai-sdk/openai@4.0.143'] }
};

const TOOL = 'verify_values';
const CLAIMED = {
	path: 'report.pdf',
	values: [
		{ label: 'Revenue', value: '1,384' },
		{ label: 'Operating income', value: '277' }
	]
};
const FINAL = 'stub: the model has answered';

/* The document of the task: it prints 271 where the task says 277. */
const REPORT = pdfWithText(
	[
		['(in millions)', '2025', '2024'],
		['Revenue', '1,384', '1,297'],
		['Cost of sales', '(812)', '(774)'],
		['Gross profit', '572', '523'],
		['Operating expenses', '(301)', '(288)'],
		['Operating income', '271', '235']
	].flatMap((cells, row) =>
		cells.map((word, column) => ({ word, x: [60, 300, 420][column], y: 700 - row * 20 }))
	)
);

/* Three wire formats, the smallest answer each SDK accepts. The two answers carry
 * two ids: LangGraph replaces a message by the next one of the same id. */
const usage = { input_tokens: 1, output_tokens: 1, total_tokens: 2 };
const args = JSON.stringify(CLAIMED);

function responses(done) {
	const output = done
		? {
				type: 'message',
				id: 'msg_1',
				role: 'assistant',
				status: 'completed',
				content: [{ type: 'output_text', text: FINAL, annotations: [] }]
			}
		: {
				type: 'function_call',
				id: 'fc_1',
				call_id: 'call_1',
				name: TOOL,
				arguments: args,
				status: 'completed'
			};
	return {
		id: done ? 'resp_2' : 'resp_1',
		object: 'response',
		created_at: 0,
		model: 'stub',
		status: 'completed',
		output: [output],
		parallel_tool_calls: false,
		tool_choice: 'auto',
		tools: [],
		usage: {
			...usage,
			input_tokens_details: { cached_tokens: 0 },
			output_tokens_details: { reasoning_tokens: 0 }
		}
	};
}

function messages(done) {
	return {
		id: done ? 'msg_2' : 'msg_1',
		type: 'message',
		role: 'assistant',
		model: 'stub',
		stop_reason: done ? 'end_turn' : 'tool_use',
		stop_sequence: null,
		content: [
			done
				? { type: 'text', text: FINAL }
				: { type: 'tool_use', id: 'toolu_1', name: TOOL, input: CLAIMED }
		],
		usage: { input_tokens: 1, output_tokens: 1 }
	};
}

const toolCall = {
	index: 0,
	id: 'call_1',
	type: 'function',
	function: { name: TOOL, arguments: args }
};

function completion(done, streamed) {
	const said = done
		? { role: 'assistant', content: FINAL }
		: { role: 'assistant', content: null, tool_calls: [toolCall] };
	return {
		id: done ? 'chatcmpl_2' : 'chatcmpl_1',
		object: streamed ? 'chat.completion.chunk' : 'chat.completion',
		created: 0,
		model: 'stub',
		choices: [
			{
				index: 0,
				[streamed ? 'delta' : 'message']: said,
				finish_reason: done ? 'stop' : 'tool_calls'
			}
		],
		...(streamed ? {} : { usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } })
	};
}

/** The stub, with every request it was sent. */
async function model() {
	const requests = [];
	const server = createServer(async (request, reply) => {
		let body = '';
		for await (const chunk of request) body += chunk;
		const done = requests.length > 0;
		requests.push(body);
		const { stream } = JSON.parse(body);
		if (request.url.endsWith('/chat/completions') && stream === true) {
			reply.setHeader('content-type', 'text/event-stream');
			reply.end(`data: ${JSON.stringify(completion(done, true))}\n\ndata: [DONE]\n\n`);
			return;
		}
		reply.setHeader('content-type', 'application/json');
		if (request.url.endsWith('/responses')) reply.end(JSON.stringify(responses(done)));
		else if (request.url.endsWith('/messages')) reply.end(JSON.stringify(messages(done)));
		else reply.end(JSON.stringify(completion(done, false)));
	});
	await new Promise((ready) => server.listen(0, '127.0.0.1', ready));
	return { requests, server, url: `http://127.0.0.1:${server.address().port}` };
}

const root = fileURLToPath(new URL('..', import.meta.url));
const run = (command, given, cwd) => execFileSync(command, given, { cwd, stdio: 'inherit' });

/** Install what the page says to, in a directory of its own, and write its program there. */
function prepare(name, directory) {
	const page = readFileSync(join(root, 'docs', 'integrations', `${name}.md`), 'utf8');
	const [, language, program] = /^```(python|js)\n([\s\S]*?)^```$/m.exec(page);
	writeFileSync(join(directory, 'report.pdf'), REPORT);
	// The server fetched ahead of the program, so that a slow registry is not read
	// as a client that timed out.
	run('npx', ['-y', '-p', 'truecopy', '-p', 'pdfjs-dist', 'truecopy', '--help'], directory);
	const { pip, npm } = PAGES[name];
	if (language === 'python') {
		run('python3', ['-m', 'venv', '.venv'], directory);
		const python = join(directory, '.venv', 'bin', 'python');
		run(python, ['-m', 'pip', 'install', '--quiet', ...pip], directory);
		writeFileSync(join(directory, 'program.py'), program);
		return [python, 'program.py'];
	}
	writeFileSync(join(directory, 'package.json'), '{"private":true,"type":"module"}');
	run('npm', ['install', '--ignore-scripts', '--no-audit', '--no-fund', ...npm], directory);
	writeFileSync(join(directory, 'program.js'), program);
	return [process.execPath, 'program.js'];
}

async function printed([command, ...given], directory, url) {
	const child = spawn(command, given, {
		cwd: directory,
		stdio: ['ignore', 'pipe', 'inherit'],
		timeout: 180_000,
		env: {
			...process.env,
			NO_PROXY: '127.0.0.1',
			no_proxy: '127.0.0.1',
			OPENAI_API_KEY: 'stub',
			OPENAI_BASE_URL: `${url}/v1`,
			OPENAI_API_BASE: `${url}/v1`, // the name LlamaIndex reads
			OPENAI_AGENTS_DISABLE_TRACING: '1',
			ANTHROPIC_API_KEY: 'stub',
			ANTHROPIC_BASE_URL: url
		}
	});
	let out = '';
	child.stdout.on('data', (chunk) => (out += chunk));
	const code = await new Promise((settle) => child.on('close', settle));
	return { code, out };
}

async function check(name) {
	const directory = mkdtempSync(join(tmpdir(), `truecopy-${name}-`));
	mkdirSync(directory, { recursive: true });
	const stub = await model();
	try {
		const { code, out } = await printed(prepare(name, directory), directory, stub.url);
		const [first = '', second = ''] = stub.requests;
		return [
			[code === 0, `exited with ${code}`],
			[out.includes(FINAL), 'did not print the answer'],
			[first.includes(`"${TOOL}"`), 'did not hand the tools to the model'],
			[
				/call truecopy before|check it with the truecopy tools/i.test(first),
				'did not hand the instructions to the model'
			],
			[second.includes('contradicted - Operating income'), 'did not bring the check back']
		]
			.filter(([holds]) => !holds)
			.map(([, problem]) => problem);
	} finally {
		stub.server.close();
		rmSync(directory, { recursive: true, force: true });
	}
}

const asked = process.argv.slice(2);
for (const name of asked.length > 0 ? asked : Object.keys(PAGES)) {
	const problems = await check(name);
	console.log(`${name}: ${problems.length === 0 ? 'runs as printed' : problems.join(', ')}`);
	if (problems.length > 0) process.exitCode = 1;
}
