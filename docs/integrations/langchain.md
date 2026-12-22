# truecopy in LangChain

```sh
pip install langchain langchain-mcp-adapters langchain-openai
```

```python
import asyncio

from langchain.agents import create_agent
from langchain_mcp_adapters.client import MultiServerMCPClient

TRUECOPY = {
    "transport": "stdio",
    "command": "npx",
    "args": ["-y", "-p", "truecopy", "-p", "pdfjs-dist", "truecopy-mcp"],
}
TASK = (
    "A vision model read these in report.pdf: Revenue 1,384 and Operating income 277. "
    "Write one sentence with both for the board memo."
)


async def main():
    client = MultiServerMCPClient({"truecopy": TRUECOPY})
    server = (await client.get_server_info())["truecopy"]
    agent = create_agent(
        "openai:gpt-6.3-astra",
        tools=await client.get_tools(),
        system_prompt=server.instructions,
    )
    result = await agent.ainvoke({"messages": [{"role": "user", "content": TASK}]})
    print(result["messages"][-1].text)


asyncio.run(main())
```

Any chat model that calls tools takes the place of the OpenAI one. The adapter
starts the server once per call; for many calls, load the tools from one
`client.session("truecopy")`.

## The sentence to copy

`get_tools()` drops the server's instructions. The line `system_prompt=` above
puts them back. With a prompt of your own, add this to it:

```text
Before you quote, store or pass on a figure, a date or a table row that comes from a PDF, a Word file, a CSV or a paste, check it with the truecopy tools: call verify_values with each value under the label of its row when somebody else read it, or read the document with read_table and check what you claim with check_citations when nobody has.
```
