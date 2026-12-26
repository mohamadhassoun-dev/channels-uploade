/**
 * Streamable HTTP MCP endpoint for the Public NAS folder.
 *
 * URL: /public/mcp (same HTTP Basic auth as /public/)
 * Transport: stateless Streamable HTTP (JSON responses), one POST request per
 * JSON-RPC call. Works with MCP clients that support remote HTTP servers.
 */

import type { Express, Request, Response } from "express";
import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import {
  PublicFolderError,
  copyPublicItem,
  createPublicFolder,
  deletePublicItem,
  getPublicItem,
  listPublicDirectory,
  movePublicItem,
  normalizeRelative,
  readPublicFileBuffer,
  writePublicBuffer,
} from "./publicFolderStore";

function jsonText(data: unknown) {
  return {
    content: [
      {
        type: "text" as const,
        text: typeof data === "string" ? data : JSON.stringify(data, null, 2),
      },
    ],
  };
}

function toolError(error: unknown) {
  const message =
    error instanceof PublicFolderError
      ? error.message
      : (error as Error)?.message || "Public folder request failed";
  return {
    isError: true,
    content: [{ type: "text" as const, text: message }],
  };
}

function publicFileUrl(relative: string): string {
  return `/public/file?${new URLSearchParams({ path: relative }).toString()}`;
}

function publicFolderUrl(relative: string): string {
  return `/public/?${new URLSearchParams({ path: relative }).toString()}`;
}

function apiFileUrl(relative: string): string {
  return `/public/api/file?${new URLSearchParams({ path: relative }).toString()}`;
}

function createPublicMcpServer(): McpServer {
  const server = new McpServer({ name: "playout-public-nas", version: "1.0.0" });

  server.registerTool(
    "list_directory",
    {
      title: "List Public NAS folder",
      description:
        "List files and folders inside the Public NAS folder. Path is relative to Public; leave empty for the root.",
      inputSchema: {
        path: z.string().optional().describe("Relative folder path, e.g. 'clips' or '' for root"),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ path: relativePath }) => {
      try {
        const listing = await listPublicDirectory(relativePath ?? "");
        return jsonText({
          path: listing.relative,
          count: listing.items.length,
          items: listing.items.map((item) => ({
            name: item.name,
            path: item.relative,
            type: item.isDir ? "folder" : "file",
            size: item.size,
            modifiedAt: new Date(item.mtimeMs).toISOString(),
            publicUrl: item.isDir ? publicFolderUrl(item.relative) : publicFileUrl(item.relative),
            apiUrl: item.isDir ? `/public/api/files?path=${encodeURIComponent(item.relative)}` : apiFileUrl(item.relative),
          })),
        });
      } catch (error) {
        return toolError(error);
      }
    }
  );

  server.registerTool(
    "get_item_info",
    {
      title: "Get Public NAS item info",
      description: "Get metadata for one file or folder inside the Public NAS folder.",
      inputSchema: {
        path: z.string().describe("Relative path inside Public, e.g. 'clips/video.mp4'"),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ path: relativePath }) => {
      try {
        const item = await getPublicItem(relativePath);
        const isDir = item.info.isDirectory();
        return jsonText({
          name: item.relative ? item.relative.split("/").pop() : "Public",
          path: item.relative,
          type: isDir ? "folder" : "file",
          size: Number(item.info.size),
          modifiedAt: new Date(Number(item.info.mtimeMs)).toISOString(),
          publicUrl: isDir ? publicFolderUrl(item.relative) : publicFileUrl(item.relative),
          apiUrl: isDir ? `/public/api/files?path=${encodeURIComponent(item.relative)}` : apiFileUrl(item.relative),
        });
      } catch (error) {
        return toolError(error);
      }
    }
  );

  server.registerTool(
    "read_file",
    {
      title: "Read Public NAS file",
      description:
        "Read a file from the Public NAS folder as UTF-8 text or base64. Intended for small files; use the REST API or WebDAV for large media.",
      inputSchema: {
        path: z.string().describe("Relative file path inside Public"),
        encoding: z.enum(["text", "base64"]).optional().describe("How to return the bytes (default text)"),
        max_bytes: z
          .number()
          .int()
          .min(1)
          .max(20_000_000)
          .optional()
          .describe("Safety limit in bytes (default 1000000, max 20000000)"),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ path: relativePath, encoding, max_bytes }) => {
      try {
        const chosenEncoding = encoding ?? "text";
        const limit = max_bytes ?? 1_000_000;
        const file = await readPublicFileBuffer(relativePath, limit);
        return jsonText({
          path: file.relative,
          size: file.buffer.length,
          encoding: chosenEncoding,
          content: chosenEncoding === "base64" ? file.buffer.toString("base64") : file.buffer.toString("utf8"),
          publicUrl: publicFileUrl(file.relative),
        });
      } catch (error) {
        return toolError(error);
      }
    }
  );

  server.registerTool(
    "write_file",
    {
      title: "Write Public NAS file",
      description:
        "Create or overwrite a file inside the Public NAS folder using text or base64 content. The parent folder must already exist.",
      inputSchema: {
        path: z.string().describe("Relative file path inside Public, e.g. 'notes/info.txt'"),
        content: z.string().describe("File content"),
        encoding: z.enum(["text", "base64"]).optional().describe("How content is encoded (default text)"),
        overwrite: z.boolean().optional().describe("Overwrite an existing file (default true)"),
      },
      annotations: { destructiveHint: true },
    },
    async ({ path: relativePath, content, encoding, overwrite }) => {
      try {
        const buffer = Buffer.from(content, encoding === "base64" ? "base64" : "utf8");
        const result = await writePublicBuffer(relativePath, buffer, overwrite ?? true);
        return jsonText({
          ...result,
          publicUrl: publicFileUrl(result.path),
          apiUrl: apiFileUrl(result.path),
        });
      } catch (error) {
        return toolError(error);
      }
    }
  );

  server.registerTool(
    "create_folder",
    {
      title: "Create Public NAS folder",
      description:
        "Create a folder inside the Public NAS folder. The parent folder must already exist; use 'clips/2026' style relative paths.",
      inputSchema: {
        path: z.string().describe("Relative new folder path inside Public, e.g. 'clips' or 'clips/2026'"),
      },
      annotations: { destructiveHint: false },
    },
    async ({ path: relativePath }) => {
      try {
        const normalized = normalizeRelative(relativePath);
        if (normalized === null) throw new PublicFolderError("Invalid folder path", 400);
        if (!normalized) throw new PublicFolderError("A folder path is required", 400);
        const segments = normalized.split("/");
        const name = segments.pop() as string;
        const parent = segments.join("/");
        const result = await createPublicFolder(parent, name);
        return jsonText({ ...result, publicUrl: publicFolderUrl(result.path) });
      } catch (error) {
        return toolError(error);
      }
    }
  );

  server.registerTool(
    "delete_item",
    {
      title: "Delete Public NAS file or folder",
      description:
        "Delete a file or folder inside the Public NAS folder. Deleting a folder removes everything inside it recursively.",
      inputSchema: {
        path: z.string().describe("Relative path inside Public to delete"),
      },
      annotations: { destructiveHint: true },
    },
    async ({ path: relativePath }) => {
      try {
        return jsonText(await deletePublicItem(relativePath));
      } catch (error) {
        return toolError(error);
      }
    }
  );

  server.registerTool(
    "move_item",
    {
      title: "Move or rename Public NAS item",
      description: "Move or rename a file or folder inside the Public NAS folder.",
      inputSchema: {
        from: z.string().describe("Current relative path inside Public"),
        to: z.string().describe("New relative path inside Public"),
        overwrite: z.boolean().optional().describe("Overwrite an existing destination (default true)"),
      },
      annotations: { destructiveHint: true },
    },
    async ({ from, to, overwrite }) => {
      try {
        return jsonText(await movePublicItem(from, to, overwrite ?? true));
      } catch (error) {
        return toolError(error);
      }
    }
  );

  server.registerTool(
    "copy_item",
    {
      title: "Copy Public NAS item",
      description: "Copy a file or folder inside the Public NAS folder.",
      inputSchema: {
        from: z.string().describe("Source relative path inside Public"),
        to: z.string().describe("Destination relative path inside Public"),
        overwrite: z.boolean().optional().describe("Overwrite an existing destination (default true)"),
      },
      annotations: { destructiveHint: true },
    },
    async ({ from, to, overwrite }) => {
      try {
        return jsonText(await copyPublicItem(from, to, overwrite ?? true));
      } catch (error) {
        return toolError(error);
      }
    }
  );

  return server;
}

function sendMethodNotAllowed(_req: Request, res: Response) {
  res.setHeader("Allow", "POST");
  res.status(405).json({
    jsonrpc: "2.0",
    error: { code: -32000, message: "Method not allowed. Use POST with Streamable HTTP MCP." },
    id: null,
  });
}

export function registerPublicMcpRoute(app: Express) {
  app.post("/public/mcp", async (req, res) => {
    const server = createPublicMcpServer();
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    const cleanup = () => {
      void transport.close().catch(() => {});
      void server.close().catch(() => {});
    };
    res.on("close", cleanup);

    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (error) {
      console.error("[PublicMCP] Request failed:", error);
      cleanup();
      if (!res.headersSent) {
        res.status(500).json({
          jsonrpc: "2.0",
          error: { code: -32603, message: (error as Error)?.message || "Internal MCP error" },
          id: null,
        });
      }
    }
  });

  app.get("/public/mcp", sendMethodNotAllowed);
  app.delete("/public/mcp", sendMethodNotAllowed);
}
