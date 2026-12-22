# truecopy in LlamaIndex

```sh
pip install llama-index-core llama-index-tools-mcp llama-index-llms-openai
```

```python
import asyncio

from llama_index.core.agent.workflow import FunctionAgent
from llama_index.llms.openai import OpenAI
from llama_index.tools.mcp import BasicMCPClient, McpToolSpec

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
    truecopy = BasicMCPClient(
        "npx",
        args=["-y", "-p", "truecopy", "-p", "pdfjs-dist", "truecopy-mcp"],
        timeout=60,
    )
    agent = FunctionAgent(
        llm=OpenAI(model="gpt-6-astra"),
        tools=await McpToolSpec(client=truecopy).to_tool_list_async(),
        system_prompt=CHECK_FIRST,
    )
    print(await agent.run(TASK))


asyncio.run(main())
```

`BasicMCPClient` starts the server once per call. The timeout covers the first
start, when `npx` downloads the package.

## The sentence to copy

The client drops the server's instructions and offers no way to read them, so the
sentence goes in `system_prompt`, as above:

```text
Before you quote, store or pass on a figure, a date or a table row that comes from a PDF, a Word file, a CSV or a paste, check it with the truecopy tools: call verify_values with each value under the label of its row when somebody else read it, or read the document with read_table and check what you claim with check_citations when nobody has.
```
