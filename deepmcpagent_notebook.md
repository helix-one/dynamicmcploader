## DeepMCPAgent主要特点
1. 使用build_deep_agent将其他agent封装构建mcpagent，只要被封装的agent能使用langchain的工具
2. MCP only：所有工具通过MCP来使用，当添加工具的时候不用修改agent
3. 将MCP工具包装成langchain的BaseTool，无缝集成 LangChain
4. 将`_jsonschema_to_pydantic`格式的文本转为Pydantic `BaseModel`，进行自动类型校验

## 工具调用流程 
从用户通过 CLI 输入一个需要使用工具的指令（例如 "add 2 and 3"）开始，到最终在控制台输出结果为止
初始化工具列表-将MCP工具转化为langchain的BaseTool
1.  `User` -> `CLI`: 输入指令 `"add 2 and 3"`。
2.  `CLI` -> `build_deep_agent`: 调用函数，传入服务器配置和模型 ID。
3.  `build_deep_agent` -> `MCPToolLoader`: 创建加载器实例。
4.  `build_deep_agent` -> `MCPToolLoader.get_all_tools()`: 请求获取所有工具。
5.  `MCPToolLoader` -> `FastMCPClient.list_tools()`: 通过客户端请求工具列表。
6.  `FastMCPClient` -> `MCP Server`: 发送 HTTP/SSE 请求到 `/mcp` 获取工具定义。
7.  `MCP Server` --> `FastMCPClient`: 返回工具列表（如 `math.add` 的 schema）。
8.  `FastMCPClient` --> `MCPToolLoader`: 返回工具定义。
9.  `MCPToolLoader` -> `build_deep_agent`: 将工具定义转换为 `_FastMCPTool` 实例列表并返回。
10. `build_deep_agent` -> `Agent Graph`: 创建 Agent 实例，传入 `LLM` 和工具列表。
agent执行操作
11. `CLI` -> `Agent Graph.ainvoke()`: 传入用户指令，开始执行。
12. `Agent Graph` -> `LLM`: 发送包含系统提示（含工具定义）和用户指令的消息。
13. `LLM` --> `Agent Graph`: 返回一个工具调用请求，如 `math.add(a=2, b=3)`。
14. `Agent Graph` -> `_FastMCPTool._arun(a=2, b=3)`: 调用匹配到的工具。
15. `_FastMCPTool` -> `FastMCPClient.call_tool("math.add", ...)`: 通过客户端执行工具调用。
16. `FastMCPClient` -> `MCP Server`: 发送包含工具名和参数的 HTTP POST 请求。
17. `MCP Server` --> `FastMCPClient`: 执行加法并返回结果 `{ "data": 5 }`。
18. `FastMCPClient` --> `_FastMCPTool`: 返回结果。
19. `_FastMCPTool` --> `Agent Graph`: 将结果包装成 `ToolMessage` 返回给 Agent。
20. `Agent Graph` -> `LLM`: 发送工具调用的结果，让 LLM 继续思考。
21. `LLM` --> `Agent Graph`: 返回最终的自然语言答案，如 "2 + 3 = 5"。
22. `Agent Graph` --> `CLI`: 返回最终结果。
23. `CLI` -> `User`: 在控制台打印答案。

## 核心架构
-   **`FastMCPMulti`**: **连接层**。它的职责是管理与一个或多个 MCP 服务器的连接。它读取配置，初始化 `fastmcp.Client`，并为上层提供一个统一的客户端实例来与所有服务器通信。它本身不关心工具有哪些，只负责网络通信。
-   **`MCPToolLoader`**: **发现与转换层**。它的职责是使用 `FastMCPMulti` 提供的客户端，调用 `list_tools` 来发现所有可用的工具。然后，它负责将 MCP 协议返回的工具定义（特别是 JSON Schema）转换为 LangChain 生态兼容的 `BaseTool` 对象。它是连接“MCP 世界”和“LangChain 世界”的桥梁。
-   **`_FastMCPTool`**: **执行层/适配器**。这是一个具体的 `BaseTool` 实现 （BaseTool子类）。它的职责是代表一个真实的 MCP 工具。当 Agent 决定调用这个工具时，LangChain 运行时会调用它的 `_arun` 方法。该方法会使用 `FastMCPMulti` 客户端实例，通过 `call_tool` 方法向对应的 MCP 服务器发起实际的工具调用请求，并返回结果。

**协作流程**: `build_deep_agent` 首先创建 `FastMCPMulti` (连接)，然后用它创建 `MCPToolLoader` (发现/转换)。`MCPToolLoader` 使用 `FastMCPMulti` 发现工具，并为每个工具创建一个 `_FastMCPTool` (执行)实例，创建时会将 `FastMCPMulti` 客户端注入到 `_FastMCPTool` 中，以便将来执行调用。
- 实现流程
1.  `MCPToolLoader` 将每个 MCP 工具转换为 `_FastMCPTool` 实例。
2.  `_FastMCPTool` 是一个 `BaseTool` 子类，它包含了 `name`（工具名）、`description`（工具功能描述）和 `args_schema`（Pydantic 模型，描述了参数）。
3.  当 `build_deep_agent` 创建 Agent 时，它会将这个 `_FastMCPTool` 实例列表传递给 Agent 运行时（如 LangGraph）。
4.  Agent 运行时在与 LLM 交互前，会遍历所有工具，并将它们的 `name`, `description`, 和 `args_schema` 格式化成一段特殊的文本（通常是 JSON 或类似格式）。
5.  这段文本会被插入到发送给 LLM 的系统提示中。因此，LLM 在接收到用户请求时，已经从提示中读取了所有可用工具的“说明书”，从而知道有哪些工具、它们能做什么以及如何调用。

## deepmcpagent包装agent
graph = cast(
    Runnable[Any, Any],
    create_deep_agent(tools=tools, instructions=sys_prompt, model=chat),
)
create_deep_agent可用替换成任意能用langchain basetool的agent

## 一个基于deepmcpagent的动态插入mcp的项目
