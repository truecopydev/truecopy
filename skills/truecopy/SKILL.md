---
name: truecopy
description: Read tables out of a PDF, a paste, a CSV or an OCR page in TypeScript with the truecopy library, and check a reading before anything downstream acts on it - including rows a model extracted. Use when the task is to pull a table or records out of a document in JavaScript or TypeScript, to write or fix a document reader, to decide whether an extraction can be trusted, or to verify what an LLM pulled out of a PDF.
---

# Reading a document with truecopy

`truecopy` is the pipeline and the guarantees around a reader, not a parser. It
never learns what your documents mean: you name what a cell IS, it counts,
divides and compares. TypeScript, ESM, Node 20+, MIT, runs in a browser.

```sh
npm install truecopy                 # pdfjs-dist is an optional peer, PDFs only
npx -y -p truecopy -p pdfjs-dist truecopy a-document.pdf   # try it on a real file before writing any code
npx -y -p truecopy -p pdfjs-dist truecopy --json a-document.pdf   # the same reading as data: rows, pages, cut, findings
```

## Decide first whether this is the right tool

Reach for it when a program turns a document somebody dropped into records that
something downstream will act upon, and being WRONG matters more than being
fast.

Do not reach for it for these, and do not try to add them - they are refusals,
not gaps:

- domain meaning. It has never heard of an invoice, a date or a debit.
- per-issuer configuration. A layout it reads badly is a defect or a documented
  limit, never a preset.
- parsing CSV properly. It splits on tab, semicolon, pipe or comma only where
  the field count recurs line after line, and hands a quoted file back WHOLE
  with a warning. Use a real CSV library for CSV.
- validation. `schemaOf` bounds a reading; richer belongs to zod or valibot,
  and `validateWith` accepts any Standard Schema.
- opening formats. PDFs go through `pdfjs-dist`. No OCR engine, no spreadsheet,
  no office format.
- a filesystem, a network or a clock you did not pass in.

## The two-line path

```ts
import { readTable } from 'truecopy';

const { rows, pages, boundaries, warnings, findings, document } = await readTable(file);
```

One engine, three rulers, and the reading says which one it used: a PDF cuts on
the item x in points, a space-aligned paste on the character, a delimited file
on the field index. Prose and quoted files come back whole rather than
half-parsed.

**The one thing to get right: an empty `warnings` is NOT a promise that the
reading is right.** It means nothing looked wrong from the shape of the page.
Never phrase it to a user as "the extraction succeeded". Everything below exists
because of that distinction.

Three fields decide how you write the rest, and each has a wrong first instinct:

- **`findings`, never the sentences.** It is `warnings` with a `code` on it -
  `blank-page`, `no-column`, `thin-column`, `merged-column`, `slanted-page`, `pages-disagree` -
  plus the `page` and `column` it is about. Branch on the code. Matching the
  prose is what breaks the day a message is reworded.
- **`merged-column` is the one to act on first.** A thin column was invented by
  the cut and is usually harmless; a merged one was never separated, is filled on
  every row exactly like a good column, and every figure read from it is two
  figures glued. Do not publish that column: re-cut the page from
  `pages[i]`/`boundaries[i]`, or refuse it.
- **`pages`, when a page prints more than one table.** `rows` is flat and equals
  `pages.flat()`, which loses which page a row came from. A page printing two
  tables side by side carries two runs of headings, and walking the rows in
  order alternates between them: a row silently inherits the heading of the
  other column. `pages[i]` and `boundaries[i]` are the same page.
- **`keepPage`, on a long document.** `openDocument(file, { keepPage: (n) => n >= 313 })`.
  Opening a page is 99 % of what a reading costs, `maximumPages` cuts at the end
  only, and the kept pages keep their own numbers.
- **`rightEdges: false`, when a reader learned the wider cells.** The cut reads
  right edges inside a band, which separates flush-right figure columns; a
  reader that splits a shared cell itself - two tables printed side by side -
  relied on those cells arriving whole. `readTable(file, { rightEdges: false })`
  is the cut exactly as it was before right edges were read. It is a
  compatibility pin, not a tuning knob: never hunt documents with it.
- **`pairedParentheses: true`, on accounts tables.** A negative printed `(1,234)`
  hangs its `)` past the flush-right edge of the column, and the cut hands it to
  the next cell: `( 1,234` beside `) ( 5,678 )`, every digit present and no
  finding raised. `readTable(file, { pairedParentheses: true })` puts such a `)`
  back when it touches the figure and closes a parenthesis that cell opened.
  Off by default; turn it on once your own readings are checked with it.
- **`confidence: true`, when a single figure has to be trusted.** The findings
  speak for a page or a column; `readTable(file, { confidence: true })` adds
  `confidence`, laid out like `pages`, with a number from 0 to 1 for each cell
  that carries a digit. Serve a figure at or above `CONFIDENT_ABOVE` and send
  the others to a second look. `null` is no confidence at all, never a low
  one: the cell has no digit, or nothing was measured there (a paste, a CSV, a
  page with no column, a merged column). It was measured on annual-report
  tables rendered to PDF with the default cut, and with `numberEdges` it is
  not computed.
- **`figureEdges: true`, when two figures share a cell.** A bracket printed
  apart from its figure, or a column of note references, welds two columns
  of figures: "( 7,604 ) 3,372" in one cell on every row. The option parts
  them where the rows agree on a void ahead of a figure. It adds a column to
  the pages it cuts, so ask for it on accounts tables and keep the default
  elsewhere.
- **`sideBySide: true`, when a page prints two tables side by side.** A fund
  inventory runs down the left half of the page and carries on down the right
  half under the same header, and a row read across welds two unrelated
  lines. The option moves the right table under the left one before the cut,
  on the pages whose header comes back on its own row. `sideBySide` on the
  result says which pages moved; `document` then holds them as they were cut.
- **`sure: true`, when the question is "which figures do I check?".**
  `readTable(file, { sure: true })` adds `sure`, laid out like `pages`: true
  for a figure a sum proves or a confidence model serves. It needs neither
  `sums` nor `confidence`. With `figureEdges` and `pairedParentheses` both on,
  a second model learned on that cut adds the cells the first one leaves.
  With `numberEdges`, a cell the split left whole keeps its answer, and only
  a sum vouches for the two halves of a split cell.
  Act on a `true`, send a `false` to a second look: `false` is not an error
  found, only a figure nobody vouched for.
- **`proportions: true`, on fund inventories.** The share of the net assets
  printed beside each value is held by that value: the net assets are one
  number for the page, and every row says where they are. With
  `readTable(file, { proportions: true })`, a percentage whose row agrees
  with the others counts in `proven` once a sum holds its amount, and in
  `sure` once anything vouches for it; `proportions` on the result says
  which columns and rows. Only the percentage is proven, never the amount,
  and only one printed with two decimals.
- **`sums: true`, on accounts tables.** A total printed under its terms, or to
  their right, checks the cells it adds up: misread one and the equality
  breaks. `readTable(file, { sums: true })` adds `sums`, the sums that hold
  exactly, and `proven`, laid out like `pages`, true for a term or a total of
  one of them. A proven figure was read right whatever its confidence says;
  `false` is not a doubt, only a cell no sum vouches for. A sum does not
  answer for a sign that only a detached dash carries (`- 4,913`), for a
  figure whose leading group could be a glued note reference, or for a total
  under three digits.

## When a row is not a record

Check this before writing any loop over `rows`. In a great many real documents
a record occupies two or three PRINTED rows - a street on one line, the figures
on the next, the postcode on a third - and one row per record undercounts by
three to five times, silently.

```ts
import { recordsFrom } from 'truecopy/records';

// One PAGE at a time, never the flattened rows: see the third point below.
for (const page of pages) {
	const { records, loose, findings } = recordsFrom(page);
	// records[i].rows are indices into THIS page, spine included
	// loose are the rows it could not place: a letterhead, a page number
}
```

Three things to know, and each has a wrong first instinct:

- **It says WHICH rows, never joins their text.** How to join half a name to
  its other half differs by document, so that stays yours.
- **`loose` is not a failure list.** Every row comes back either in a record or
  in `loose`, because a mechanism may be wrong about where a fragment belongs
  and is never allowed to be silent about a row.
- **`spine-not-sharp` means take over, not retry.** Some documents genuinely
  cannot be split by width - a record that leaves a column empty is as wide as
  a rich fragment. Pass `spineWidth` if your document tells you which; do not
  hunt for a threshold that makes one file land.
- **Group each PAGE, not the flattened document**, and `few-spines` is what
  says you forgot. A spine belongs to a table, so a whole document sets its
  width from the widest row printed anywhere in it. Measured on a real annual
  report: 7 records over 3115 flat rows, and 1126 reading `pages` one at a time.

On a table where a record IS a row, it returns one record per row and changes
nothing. Measured on two real documents: 185 records from 185 instalments with
no cover-page row swallowed, and 61 records from 214 rows where a judged 65
buildings live.

## Finding the figure a document announces about itself

`selfCheck` needs what the document declares, and that figure is rarely where
you would put it: a heading with its amount to the right, a heading with prose
and a form reference before its amount, a unit announced once in a column
header.

```ts
import { labelledValues, columnOfHeader } from 'truecopy/labels';

// Every label, with the cells that could be its value, CLOSEST FIRST.
const found = labelledValues(rows, isTotal, isAmount);
found[0].values.map((cell) => readNumber(cell.raw, mark)); // -> SelfCheck.declared

// A unit announced once, in a header: the column its bare numbers live in.
const surface = columnOfHeader(rows, (cell) => /\(en m2\)/i.test(cell));
```

- **`isLabel` and `isValue` are yours.** This library does not know a total from
  a heading, and a list of words meaning "total" would be a domain shipped in a
  parser.
- **It hands back a LIST and will not pick.** That list is what
  `SelfCheck.declared` takes, and `readDocument` keeps the one that fits, so the
  document decides instead of a rule about how far a number sits from a heading.
- **A search stops at the next label**, which is not a detail: two headings
  printed close together otherwise let the second one's figure count for the
  first as well, and a doubled total refuses a reading that was right.
- **`columnOfHeader` returns `null` when SEVERAL columns match**, not the first.

## When the rows have to be trusted

`readDocument(document, reader)` returns
`{ verdict, reading, selfCheck, discrepancy, refusal, rowsToReview }` where
`verdict` is `'read' | 'needs-review' | 'refused'`.

Three methods are REQUIRED. Do not stub them - stubbing them is the exact dodge
the library exists to catch:

- `read(document)` -> `{ records, header }`. `header` carries what the document
  says about ITSELF (a declared total, a closing balance). Without it there is
  nothing to check against.
- `selfCheck(document, reading)` -> `{ declared: number[], read: number, unit: string }`
  or `{ nothing: 'why this document declares nothing' }`. Saying "nothing" costs
  a sentence on purpose.
- `rowsToReview(document, reading)` -> `ReviewableRow[]`. Takes the DOCUMENT,
  because a correction screen must show the rows that were dropped, and those
  are not in the reading.

Two are optional and already have safe defaults. Leave them out rather than
stub them: `repair` defaults to no repair, `refuse` defaults to refusing a
reading that produced no record.

The pipeline enforces one rule: **a reading that contradicts its document never
comes back as `read`.**

## Rows a model extracted: check the citations, then the totals

Nothing in the pipeline asks where a reading came from, so rows a model
returned go through the same discipline as rows a reader produced. Two checks
apply, and they answer different questions: was each value READ or invented,
and does the total close.

**The literal check first, and it needs the model to cite.** The model never
sees the PDF: it receives the rows this library cut, NUMBERED, and returns
records that cite the row numbers they came from. Every value is then looked up
in those rows and nowhere else - a model checked this way cannot produce a
fact, only point at one:

```ts
import { numberedRows, citedText, carriesText, carriesNumber } from 'truecopy/cite';
import { decimalMarkOf } from 'truecopy/notation';

const prompt = rules + '\n' + numberedRows(page); // what the model sees
// it returns records like { rows: [12, 13], town: 'EVRY', surface: '1 655' }

const mark = decimalMarkOf(document.text);
const source = citedText(page, record.rows); // ONLY the cited rows
carriesText(source, record.town); // all its words, in order
carriesNumber(source, record.surface, mark); // the page's own numbers
```

Both lookups exist in exactly this shape because the naive forms were measured
and failed: a contiguous-substring search refused 104 of one real document's
111 records (a layout throws the tail of a name past the figure columns, word
order intact), and flattening the source into digits found a figure three times
in a row that carries no such figure at all.

Three decisions stay yours, and they are policy rather than mechanics:

- **which fields are text and which are figures.** A month-worded date is TEXT:
  `avril 2025` is carried as words, and whether it converts to a date is a
  separate question that must not cost the record.
- **which field ANCHORS the record** - the one whose failure discards the
  record whole, because everything else becomes unattributable without it.
- **every other failed field is dropped and COUNTED, never kept silently and
  never fatal.** Measured: refusing whole records on one paraphrased label cost
  54 records whose address, surface and four amounts were all verified.

**Then the arithmetic check.** It is document-wide, so it cannot see an
invented value that the document happens to print somewhere else - that is what
the citation check above closes - but it is the one that says whether the
reading is COMPLETE:

```ts
import { checkExtraction, openDocument } from 'truecopy';

const document = await openDocument(file);
const result = checkExtraction(document, {
	records: rowsFromTheModel,
	amountOf: (row) => row.amount,
	// What the DOCUMENT declares about the same total, read from the document.
	// An empty list is allowed and is not a pass: the result then says, in as
	// many words, that nothing was checked against.
	declared: [declaredTotal],
	unit: 'EUR',
	describe: (row) => row.label
});

result.verdict; // 'read' | 'needs-review' | 'refused'
result.discrepancy; // what is missing, against what the document announced
result.rowsToReview; // rows carrying a figure the document contains NOWHERE
```

It does two things that are easy to get wrong by hand: it rounds the sum to the
document's precision, because `discrepancy` compares a float subtraction against
exactly zero and a cent-sized residue turns a correct reading into
`needs-review`; and it reads the document's figures with the document's own
decimal mark, so a page printing `48,275,477.16` in a French report is not
treated as containing none of the numbers on it.

This does not compare the model against the truth. It compares it against what
the document says about itself, which is the only check that can call a reading
wrong rather than odd. Two errors that cancel out still pass.

Reach for `readDocument` above instead when the reading is yours to write and
has to be repeated: it takes the three methods and drives them.

## A value served long after its reading: keep an anchor, not the sentence

When a document is read ONCE, offline, into values a site serves for months,
the extraction cannot be re-run per reader. Store a short **anchor** beside the
value and find the sentence again at display time: nothing recopies the text,
so the value cannot drift from it, and a revised document announces itself by
the anchor no longer falling.

```ts
import { anchoredPassage, missingFigures, proofSpan } from 'truecopy/anchor';

// units: 'lines' trusts the breaks the source printed, 'prose' cuts a run-on
// blob on its numbering and its sentence ends.
// depth: 'dashes' counts the hyphens a marked-up source puts in front of a
// line, 'outline' infers depth from bullets, numbering and a trailing colon.
const passage = anchoredPassage(article, rule.anchor, { units: 'lines', depth: 'outline' });
// A null passage is the alarm: the document was revised since it was read.
if (passage === null) return null; // NEVER a value without its sentence

const quoted = [...passage.heading, passage.line, ...passage.opened].join(' ');
missingFigures(quoted, rule.value, { decimal: mark }); // [] or the figures it lacks
proofSpan(quoted, rule.value, { decimal: mark }); // { start, end } of the proof, or null
```

Two mistakes cost the same, and both are why `Passage` has three parts rather
than one string: a paragraph quoted WITHOUT its ancestors is exact and says
nothing (`- under two years: one month` has lost who it applies to), and a
heading quoted without the list it opens says that something is topped up and
never what. Join them yourself; shed ancestors from the OUTSIDE IN when a
screen is too narrow, never the line itself.

And an anchor that falls proves the paragraph exists, not what it says.
`missingFigures` is the check for that: measured on one planning code, a value
displayed as `35 m from the axis` sat beside a sentence reading `a minimum
setback of 10 metres`, anchor green.

Three things stay yours: how the passage is joined, how much of it a surface
crops, and any masking a domain needs before figures can be counted (a planning
code writes `50 m2`, which announces fifty and not two). Mask WITHOUT changing
length and the spans stay indices into your own string.

## Traps that cost an afternoon

- Column boundaries come from the spread of x over the WHOLE page
  (`boundariesFromRecurrence`), never from the gap between two neighbours on one
  row: that gap glues cells together as soon as they touch.
- `findRowAnomalies` returns `null` below `minimumRows` (5). Too few rows to
  learn anything, and saying nothing beats learning from nothing. Handle the
  `null`.
- `readNumber('1,234')` guesses, and a guess is what it is: 1234 in Luxembourg,
  1.234 in Paris. On a whole document, ask it once - `decimalMarkOf(document.text)` -
  and pass the answer, `null` included. A report translated into another
  language keeps its figures and changes their punctuation, and that is the case
  where guessing corrupts every amount at once.
- The pdf.js worker URL is NOT resolved for you. Pass `workerSrc` in a browser,
  or leave it out and pdf.js runs inline, which is what makes the chain testable
  in Node.
- Regular expressions run over whole documents line by line. Bound every
  quantifier.
- **`\w` and `\b` are ASCII in JavaScript, whatever the document is written in.**
  `/d[ée]tach\w+/` does not match `détaché` and `/fix\w+/` does not match `fixé`:
  the suffix is an accented letter, and `\w` is `[A-Za-z0-9_]`. Nothing fails -
  the pattern compiles, runs, and returns a plausible fraction of the matches,
  which then reads as a fact about the corpus rather than a defect in the rule.
  Measured on a set of French filings: the ASCII form found 23 % of the dates the
  `\p{L}` form found, and the gap looked like documents that simply did not state
  a date. Write `\p{L}` with the `u` flag, or fold with `accentFree` first.
  The same trap with a full stop instead of an accent: a pattern that closes with
  `\b` after an abbreviation finds nothing in `trim.`, because there is no word
  boundary between a full stop and the end of the line.
- Reach for `explainDocument(document, { signature, roles })` FIRST when a
  reading comes out wrong. It prints the cut, what each column holds and which
  rows were dropped, as text that goes into a terminal, a CI log or a test.

## Where the rest is

Every documentation page is served as markdown at the same path with `.md`, so
fetching one costs a fraction of the HTML page:

- <https://truecopy.dev/llms.txt> - the map, one line per page
- <https://truecopy.dev/docs/quickstart.md> - two lines to rows, then the three
  steps that make a reading check itself
- <https://truecopy.dev/docs/contract.md> - the reader interface in full
- <https://truecopy.dev/docs/verify.md> - the six checks that catch a wrong table
- <https://truecopy.dev/docs/verify-llm-extraction.md> - the section above, in full
- <https://truecopy.dev/docs/api.md> - every export, by entry point
- <https://truecopy.dev/llms-full.txt> - all of it in one file

Each module is also its own entry point (`truecopy/table`, `truecopy/layout`,
`truecopy/notation`, `truecopy/contract`, `truecopy/kit`, ...) and the package is
side-effect free, so importing one costs one.
