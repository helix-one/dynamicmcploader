import json
import uvicorn
from fastapi import FastAPI, Request, WebSocket, WebSocketDisconnect # Added WebSocket imports
from fastapi.responses import JSONResponse, FileResponse
from fastapi.staticfiles import StaticFiles
from langchain_openai import ChatOpenAI
from deepmcpagent.agent import build_deep_agent
from deepmcpagent.config import HTTPServerSpec
from fastmcp import Client as FastMCPClient  # <-- The key import from the reference code
from pathlib import Path
from contextlib import asynccontextmanager

# --- Configuration and Read-Only State ---

API_KEY = "sk-bb0ea4ac7d854e5f8380bd1b90c74c1c"
API_BASE_URL = "https://dashscope.aliyuncs.com/compatible-mode/v1"
MODEL_NAME = "qwen-plus"
AGENT_INSTRUCTIONS = "You are a helpful agent. Use MCP math tools to solve problems."
MCP_LOCAL_FILE = Path(__file__).parent / "mcplocal.json"

# In-memory cache for configs and the model instance. This is stateless regarding connections.
app_state = {
    "model": None,
    "all_server_configs": {},
}

# --- FastAPI Lifespan (Startup/Shutdown) ---

@asynccontextmanager
async def lifespan(app: FastAPI):
    # On startup, load configs and initialize the model once.
    if MCP_LOCAL_FILE.exists():
        try:
            with open(MCP_LOCAL_FILE, 'r', encoding='utf-8') as f:
                app_state["all_server_configs"] = json.load(f)
        except (json.JSONDecodeError, IOError) as e:
            print(f"Could not load or parse mcplocal.json: {e}")
    
    app_state["model"] = ChatOpenAI(
        model=MODEL_NAME,
        openai_api_key=API_KEY,
        openai_api_base=API_BASE_URL,
        temperature=0.2
    )
    print("Application startup complete.")
    yield
    print("Application shutting down.")

# --- FastAPI App Initialization ---
app = FastAPI(lifespan=lifespan)

# --- WebSocket Chat Endpoint ---

@app.websocket("/ws/chat")
async def websocket_chat(websocket: WebSocket):
    await websocket.accept()
    try:
        while True:
            # Wait for a chat request from the client
            data = await websocket.receive_json()
            message = data.get("message")
            active_server_names = data.get("active_servers", [])

            if not message or not active_server_names:
                await websocket.send_json({
                    "type": "error",
                    "data": "Message or active servers missing."
                })
                continue

            # --- Build Agent On-Demand ---
            try:
                servers_to_load = {
                    name: HTTPServerSpec(**app_state["all_server_configs"][name])
                    for name in active_server_names
                }
                graph, _ = await build_deep_agent(
                    servers=servers_to_load,
                    model=app_state["model"],
                    instructions=AGENT_INSTRUCTIONS,
                )
            except Exception as e:
                await websocket.send_json({"type": "error", "data": f"Failed to build agent: {e}"})
                continue

            # --- Stream Agent Execution Steps ---
            final_state = None
            async for event in graph.astream({"messages": [("user", message)]}):
                final_state = event
                # Each event is a dictionary with the node name as the key
                if "agent" in event:
                    agent_output = event["agent"]
                    if isinstance(agent_output, dict) and "messages" in agent_output:
                        last_message = agent_output["messages"][-1]
                        # Check for tool calls in the agent's action
                        if hasattr(last_message, 'tool_calls') and last_message.tool_calls and last_message.tool_calls:
                            for tool_call in last_message.tool_calls:
                                await websocket.send_json({
                                    "type": "tool_call",
                                    "data": {
                                        "name": tool_call.get("name"),
                                        "args": tool_call.get("args"),
                                    }
                                })
                # Use 'tools' (plural) as the key for tool results, as discovered from debug output
                elif "tools" in event: 
                    tools_output_dict = event["tools"]
                    if isinstance(tools_output_dict, dict) and "messages" in tools_output_dict:
                        for tool_message in tools_output_dict["messages"]:
                            # The tool_message is an object, so we access properties with .
                            await websocket.send_json({
                                "type": "tool_result",
                                "data": {
                                    "name": tool_message.name,
                                    "result": tool_message.content,
                                }
                            })

            # After the loop, extract the final answer from the last state
            final_answer = ""
            if final_state and "agent" in final_state:
                agent_output = final_state["agent"]
                if isinstance(agent_output, dict) and "messages" in agent_output:
                    last_message = agent_output["messages"][-1]
                    if not (hasattr(last_message, 'tool_calls') and last_message.tool_calls):
                        final_answer = last_message.content

            await websocket.send_json({"type": "final_answer", "data": final_answer})
            await websocket.send_json({"type": "stream_end"})

    except WebSocketDisconnect:
        print("Client disconnected")
    except Exception as e:
        print(f"An unexpected error occurred in websocket: {e}")


# --- API Endpoints (for server checking) ---

@app.get("/api/servers")
async def get_servers():
    """Returns a list of all possible server names from mcplocal.json."""
    return JSONResponse(content=list(app_state["all_server_configs"].keys()))

@app.post("/api/check_server")
async def check_server(request: Request):
    """Performs a reliable health check on a single MCP server using FastMCPClient."""
    data = await request.json()
    server_name = data.get("server_name")

    if not server_name or server_name not in app_state["all_server_configs"]:
        return JSONResponse(content={"status": "error"}, status_code=404)

    config = app_state["all_server_configs"][server_name]
    mcp_client_config = {"mcpServers": {server_name: config}}

    try:
        temp_client = FastMCPClient(mcp_client_config)
        async with temp_client:
            await temp_client.list_tools()
        return JSONResponse(content={"status": "ok"})
    except Exception as e:
        print(f"Health check for '{server_name}' failed: {e}")
        return JSONResponse(content={"status": "error"})

# --- Static Files and Root Path ---
static_dir = Path(__file__).parent / "static"
app.mount("/static", StaticFiles(directory=static_dir), name="static")

@app.get("/")
async def read_root():
    """Serves the main index.html file."""
    return FileResponse(static_dir / "index.html")

# --- Main Entry Point ---
if __name__ == "__main__":
    uvicorn.run(app, host="127.0.0.1", port=8080)