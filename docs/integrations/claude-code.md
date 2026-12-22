# truecopy in Claude Code

The plugin starts the server and adds the skill that says when to check:

```sh
claude plugin marketplace add truecopydev/truecopy
claude plugin install truecopy@truecopy
```

It starts the npm version named in its manifest. Its tools are named
`mcp__plugin_truecopy_truecopy__<tool>`: allow them with
`--allowedTools "mcp__plugin_truecopy_truecopy"`.

## The server alone

```sh
claude mcp add --scope user truecopy -- npx -y -p truecopy -p pdfjs-dist truecopy-mcp
claude mcp list
```

In a folder Claude Code already trusts, the second command starts the server and
prints `truecopy` as connected. Then name a file and a figure:

```sh
claude -p "Someone read an operating income of 277 in report.pdf. Is it what the page prints?" \
  --allowedTools "mcp__truecopy"
```

## The sentence to copy

Claude Code shows the server's own instructions to the model, so there is
nothing to add. A subagent or a wrapper that hides them needs this in its prompt,
or in `CLAUDE.md`:

```text
Before you quote, store or pass on a figure, a date or a table row that comes from a PDF, a Word file, a CSV or a paste, check it with the truecopy tools: call verify_values with each value under the label of its row when somebody else read it, or read the document with read_table and check what you claim with check_citations when nobody has.
```

To limit what the server may open, add `--env TRUECOPY_MCP_ROOT=/path/to/documents`
before the `--`.
