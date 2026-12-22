# truecopy in the Anthropic SDK

```sh
pip install "anthropic[mcp]"
```

```python
import asyncio

from anthropic import AsyncAnthropic
from anthropic.lib.tools.mcp import async_mcp_tool
from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client

TRUECOPY = StdioServerParameters(
    command="npx",
    args=["-y", "-p", "truecopy", "-p", "pdfjs-dist", "truecopy-mcp"],
)
TASK = (
    "A vision model read these in report.pdf: Revenue 1,384 and Operating income 277. "
    "Write one sentence with both for the board memo."
)


async def main():
    async with stdio_client(TRUECOPY) as (read, write), ClientSession(read, write) as session:
        server = await session.initialize()
        listed = await session.list_tools()
        runner = AsyncAnthropic().beta.messages.tool_runner(
            model="claude-haiku-5-5",
            max_tokens=1024,
            system=server.instructions,
            tools=[async_mcp_tool(tool, session) for tool in listed.tools],
            messages=[{"role": "user", "content": TASK}],
        )
        answer = await runner.until_done()
        print("".join(block.text for block in answer.content if block.type == "text"))


asyncio.run(main())
```

## The sentence to copy

The helpers convert tools only. The line `system=` above passes the server's
instructions. With a system prompt of your own, add this to it:

```text
Before you quote, store or pass on a figure, a date or a table row that comes from a PDF, a Word file, a CSV or a paste, check it with the truecopy tools: call verify_values with each value under the label of its row when somebody else read it, or read the document with read_table and check what you claim with check_citations when nobody has.
```
