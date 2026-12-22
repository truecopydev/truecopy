# truecopy in Cursor

`.cursor/mcp.json` in the project, or `~/.cursor/mcp.json` for every project:

```json
{
	"mcpServers": {
		"truecopy": {
			"type": "stdio",
			"command": "npx",
			"args": ["-y", "-p", "truecopy", "-p", "pdfjs-dist", "truecopy-mcp"]
		}
	}
}
```

## The sentence to copy

A project rule puts it in front of the model whatever the client does with the
server's own instructions. `.cursor/rules/truecopy.mdc`:

```text
---
description: Check figures read from documents
alwaysApply: true
---

Before you quote, store or pass on a figure, a date or a table row that comes from a PDF, a Word file, a CSV or a paste, check it with the truecopy tools: call verify_values with each value under the label of its row when somebody else read it, or read the document with read_table and check what you claim with check_citations when nobody has.
```
