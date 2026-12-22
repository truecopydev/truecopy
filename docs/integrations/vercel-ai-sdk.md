# truecopy in the Vercel AI SDK

```sh
npm install ai @ai-sdk/mcp @ai-sdk/openai
```

```js
import { createMCPClient } from '@ai-sdk/mcp';
import { Experimental_StdioMCPTransport as StdioTransport } from '@ai-sdk/mcp/mcp-stdio';
import { openai } from '@ai-sdk/openai';
import { generateText, stepCountIs } from 'ai';

const truecopy = await createMCPClient({
	transport: new StdioTransport({
		command: 'npx',
		args: ['-y', '-p', 'truecopy', '-p', 'pdfjs-dist', 'truecopy-mcp']
	})
});

try {
	const { text } = await generateText({
		model: openai('gpt-6.3-astra'),
		system: truecopy.instructions,
		tools: await truecopy.tools(),
		stopWhen: stepCountIs(5),
		prompt:
			'A vision model read these in report.pdf: Revenue 1,384 and Operating income 277. ' +
			'Write one sentence with both for the board memo.'
	});
	console.log(text);
} finally {
	await truecopy.close();
}
```

This needs a Node.js process: a stdio server cannot start in an edge runtime. In
a program that already runs on Node, the library is shorter still:
[`verifyValues`](https://truecopy.dev/docs/verify-values/) with no server.

## The sentence to copy

`tools()` carries no instructions. The line `system:` above does. With a system
prompt of your own, add this to it:

```text
Before you quote, store or pass on a figure, a date or a table row that comes from a PDF, a Word file, a CSV or a paste, check it with the truecopy tools: call verify_values with each value under the label of its row when somebody else read it, or read the document with read_table and check what you claim with check_citations when nobody has.
```
