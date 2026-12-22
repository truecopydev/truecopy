# truecopy in Codex CLI

```sh
codex mcp add truecopy -- npx -y -p truecopy -p pdfjs-dist truecopy-mcp
codex mcp list
```

Or by hand, in `~/.codex/config.toml`:

```toml
[mcp_servers.truecopy]
command = "npx"
args = ["-y", "-p", "truecopy", "-p", "pdfjs-dist", "truecopy-mcp"]
```

## The sentence to copy

Codex shows the server's own instructions to the model. Where something between
the two drops them, put this in `AGENTS.md`:

```text
Before you quote, store or pass on a figure, a date or a table row that comes from a PDF, a Word file, a CSV or a paste, check it with the truecopy tools: call verify_values with each value under the label of its row when somebody else read it, or read the document with read_table and check what you claim with check_citations when nobody has.
```

It matters here: on the 50 tasks of the
[public bench](https://github.com/truecopydev/bench#readme), `gpt-6.3-astra`
called the check on 48 with the server's instructions and on none without them.
