#!/usr/bin/env node
// pysdstudio-mcp: stdio MCP server for PySDStudio (docs/src/dev/design.md §7).
// Finds the engine through PYSDSTUDIO_URL + PYSDSTUDIO_TOKEN or ~/.pysdstudio/server.json.
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { Engine } from "./engine.js";
import { createServer } from "./tools.js";

const server = createServer(new Engine());
await server.connect(new StdioServerTransport());
