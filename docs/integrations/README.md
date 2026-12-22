# Use truecopy from an assistant or a framework

One page per client: the configuration to paste, or a program that runs, and the
sentence that makes a model call the check without being asked.

| Client                                | What the page holds | Shows the server's instructions to the model |
| ------------------------------------- | ------------------- | -------------------------------------------- |
| [Claude Code](claude-code.md)         | a command           | yes                                          |
| [Codex CLI](codex.md)                 | a command           | yes                                          |
| [Claude Desktop](claude-desktop.md)   | a configuration     | not checked                                  |
| [Cursor](cursor.md)                   | a configuration     | not checked                                  |
| [VS Code](vs-code.md)                 | a configuration     | not checked                                  |
| [OpenAI Agents SDK](openai-agents.md) | a Python program    | no, the program passes the sentence          |
| [LangChain](langchain.md)             | a Python program    | no, the program passes them                  |
| [LlamaIndex](llamaindex.md)           | a Python program    | no, the program passes the sentence          |
| [Anthropic SDK](anthropic-sdk.md)     | a Python program    | no, the program passes them                  |
| [Vercel AI SDK](vercel-ai-sdk.md)     | a Node.js program   | no, the program passes them                  |

## Why a sentence

The server sends its clients a paragraph that says when to call it. A client is
free to ignore it, and then the model sees tool names, sometimes descriptions, and
passes a figure on unchecked more often. The
[public bench](https://github.com/truecopydev/bench#readme) hands a model 50 tasks
that carry a figure somebody else read, without asking for a check:

| Model            | Instructions shown | Not shown |
| ---------------- | ------------------ | --------- |
| claude-haiku-5-5 | 50 of 50           | 31 of 50  |
| gpt-6.3-astra    | 48 of 50           | 0 of 50   |

On 50 other wordings of the same tasks, `claude-haiku-5-5` without the
instructions called the check 14 times. The answers and the command that replays
them are in the bench.

So, wherever a client does not show them, copy this into its system prompt or
rules file:

```text
Before you quote, store or pass on a figure, a date or a table row that comes from a PDF, a Word file, a CSV or a paste, check it with the truecopy tools: call verify_values with each value under the label of its row when somebody else read it, or read the document with read_table and check what you claim with check_citations when nobody has.
```

It is shorter than what the server sends, and it is not what the table measured.

## How the pages are checked

`npm run integrations` takes the five programs out of their pages and runs them
unchanged, with the frameworks at the versions pinned in
[`scripts/integrations.mjs`](../../scripts/integrations.mjs) and the server from
npm. The model is a stub, so that run proves the wiring and not what a model
decides. The configurations of Claude Desktop, Cursor and VS Code follow each
product's documentation as read on 2026-12-22 and were not run in the
application.
