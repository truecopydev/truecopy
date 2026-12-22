---
name: check-figures
description: Check figures, dates or table rows against the document they come from before they are quoted, stored or passed on. Use when a task repeats, summarises, reformats or forwards values that an OCR, a vision model, an extraction API, a script or the user read in a PDF, a Word file, a CSV or a paste, even when nobody asks for a check. Not for a task that uses no value from a document.
---

# Check a figure before it leaves

A misread digit looks exactly like a right one. The truecopy server that comes
with this plugin reads the document again on this machine and says whether it
prints the value.

1. **Somebody else read the document** and the task hands you the values: call
   `verify_values` with the path and each value under the label of its row. One
   call takes them all.
2. **Nobody has read it yet**: call `read_table`, take figures with
   `find_amounts` and dates with `find_dates`, then `check_citations` on the rows
   you are about to claim.
3. Act on the `standing` of each value:
   - `confirmed`: use it;
   - `contradicted`: do not pass it on. Say what the document prints and where;
   - `not-found`: neither confirmed nor refuted. Call `read_table` and compare
     the row before you answer. If that does not settle it, say that the value
     is not checked. Do not turn it into a yes.

Never fill a gap: a missing total is a missing total, not a sum to compute.

When the tools are missing, the server did not start: it needs Node 20 and, the
first time, the network to fetch it and a PDF engine from npm. Say that
the values are unchecked.
