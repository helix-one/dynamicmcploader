# Dynamic MCP Loader

基于 FastAPI 的动态 MCP 工具注册中心和智能代理平台。

## 安装

### 使用 uv（推荐）
```bash
uv sync
```

### 使用 pip
```bash
pip install -e .
```

### 安装可选依赖
```bash
# 安装 deep 依赖（包含 deepagents）
uv sync --extra deep

# 安装所有依赖
uv sync --all-extras
```

## 使用

### 1. 配置工具
编辑 `mcplocal.json` 文件，添加您的 MCP 工具：
```json
{
    "math": {
        "url": "http://127.0.0.1:8000/mcp",
        "transport": "http"
    },
    "your_tool": {
        "url": "http://127.0.0.1:8001/mcp",
        "transport": "http"
    }
}
```

### 2. 启动服务器
```bash
uvicorn main:app --port 8080 --reload
```

### 3. 访问 Web 界面
打开浏览器访问 `http://127.0.0.1:8080` 使用智能代理。

### 4. API 接口
- `GET /tools` - 获取所有工具
- `POST /chat` - 与智能代理对话

## 重要提示

**推荐使用 FastMCP HTTP 模式**：
- 使用 `fastmcp` 库创建 MCP 工具服务器
- 使用 HTTP 传输模式（`transport="http"`）
- 这样可以让工具注册和调用更加方便和稳定

### FastMCP HTTP 模式示例
```python
from fastmcp import FastMCP

mcp = FastMCP("YourTool")

@mcp.tool()
def your_function(param: str) -> str:
    return f"处理结果: {param}"

if __name__ == "__main__":
    mcp.run(transport="http", host="127.0.0.1", port=8001, path="/mcp")
```

## 配置说明

- **API Key**: 在 `main.py` 文件开头配置
- **工具配置**: 在 `mcplocal.json` 文件中配置
- **端口**: 默认使用 8080 端口
