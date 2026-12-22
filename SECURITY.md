# Security

## Reporting

Report a vulnerability privately through GitHub's
[security advisory form](https://github.com/truecopydev/truecopy/security/advisories/new),
or by email to <contact@truecopy.dev>. Please do not open a public issue
for it.

You will get an acknowledgement within a week. If the report holds, the fix and
the advisory go out together.

## Supported versions

The latest release. There is no backport branch.

## What the surface actually is

Worth knowing before you look, because most of the usual surface is not here:

- **No network, ever.** No fetch, no telemetry, no remote configuration. The
  bytes a caller hands over never leave the process.
- **No filesystem.** The library runs in a browser. Only the two commands read a
  path: `bin/truecopy.mjs`, the file named on its command line, and
  `bin/truecopy-mcp.mjs`, the files its client names, inside `TRUECOPY_MCP_ROOT`
  when that is set.
- **One command asks npm for a package.** `npx truecopy mcp`, started by npm with
  no `pdfjs-dist` beside it, has the same npm fetch that peer and start the server
  with it. `truecopy-mcp` and the library never do.
- **No runtime dependency.** `pdfjs-dist` is an optional peer, loaded on demand
  and owned by the caller.

What is left, and what a report is most likely to be about:

- **A pattern that hangs the page.** `pattern.ts` compiles regular expressions
  that may arrive as untrusted data and are applied to untrusted data. A source
  over 1000 characters, or one carrying a nested quantifier, compiles to
  `NEVER_MATCHES` rather than throwing: the feature degrades, the page lives.
  A shape that gets past that guard and goes super-linear is a vulnerability.
- **A document that never finishes opening.** `openDocument` caps the bytes,
  caps the pages and holds a deadline. A file that defeats all three is a
  vulnerability; the tab freezing is the whole thing this is meant to prevent.
- **A defect in pdf.js.** Reported upstream, not here, but tell us anyway, so
  the peer range can move.

A reading that comes back **wrong** is a bug, not a vulnerability. A reading
that comes back wrong **and says nothing** is the defect this library exists to
prevent, and it is worth an issue of its own.
