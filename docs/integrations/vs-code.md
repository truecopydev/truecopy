# truecopy in VS Code

`~/.copilot/mcp-config.json` for every workspace, or `.mcp.json` at the root of
one:

```json
{
	"mcpServers": {
		"truecopy": {
			"type": "stdio",
			"command": "npx",
			"args": ["-y", "-p", "truecopy", "-p", "pdfjs-dist", "truecopy-mcp"],
			"tools": ["*"]
		}
	}
}
```

VS Code reads the root file when `chat.mcp.workspaceRootConfig.enabled` is on. The
older `.vscode/mcp.json` takes the same entry without `tools`, under `servers`
instead of `mcpServers`.

## The sentence to copy

In `.github/copilot-instructions.md`:

```text
Before you quote, store or pass on a figure, a date or a table row that comes from a PDF, a Word file, a CSV or a paste, check it with the truecopy tools: call verify_values with each value under the label of its row when somebody else read it, or read the document with read_table and check what you claim with check_citations when nobody has.
```
