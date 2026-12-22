# truecopy in the OpenAI Agents SDK

```sh
pip install openai-agents
```

```python
import asyncio

from agents import Agent, Runner
from agents.mcp import MCPServerStdio

TRUECOPY = {
    "command": "npx",
    "args": ["-y", "-p", "truecopy", "-p", "pdfjs-dist", "truecopy-mcp"],
}
CHECK_FIRST = (
    "Before you quote, store or pass on a figure, a date or a table row that comes "
    "from a PDF, a Word file, a CSV or a paste, check it with the truecopy tools: "
    "call verify_values with each value under the label of its row when somebody else "
    "read it, or read the document with read_table and check what you claim with "
    "check_citations when nobody has."
)
TASK = (
    "A vision model read these in report.pdf: Revenue 1,384 and Operating income 277. "
    "Write one sentence with both for the board memo."
)


async def main():
    async with MCPServerStdio(params=TRUECOPY, client_session_timeout_seconds=60) as truecopy:
        agent = Agent(
            name="Memo writer",
            model="gpt-6.3-astra",
            instructions=CHECK_FIRST,
            mcp_servers=[truecopy],
        )
        result = await Runner.run(agent, TASK)
        print(result.final_output)


asyncio.run(main())
```

The timeout covers the first start, when `npx` downloads the package.

## The sentence to copy

The SDK does not show the server's instructions to the model, so the sentence goes
in `instructions`, as above:

```text
Before you quote, store or pass on a figure, a date or a table row that comes from a PDF, a Word file, a CSV or a paste, check it with the truecopy tools: call verify_values with each value under the label of its row when somebody else read it, or read the document with read_table and check what you claim with check_citations when nobody has.
```
