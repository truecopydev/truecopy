# truecopy in Claude Desktop

Settings, Developer, Edit Config opens `claude_desktop_config.json`. Add the
server, then quit the application and open it again:

```json
{
	"mcpServers": {
		"truecopy": {
			"command": "npx",
			"args": ["-y", "-p", "truecopy", "-p", "pdfjs-dist", "truecopy-mcp"]
		}
	}
}
```

Name documents by their full path: the server does not start in your documents
folder, so `report.pdf` alone is not found.

## The sentence to copy

If the model answers with a figure from a document and called no truecopy tool,
put this in the project's instructions:

```text
Before you quote, store or pass on a figure, a date or a table row that comes from a PDF, a Word file, a CSV or a paste, check it with the truecopy tools: call verify_values with each value under the label of its row when somebody else read it, or read the document with read_table and check what you claim with check_citations when nobody has.
```

## If the server does not start

The application must find `npx`. If Node.js comes from a version manager, put the
full path that `which npx` prints in `command`.
