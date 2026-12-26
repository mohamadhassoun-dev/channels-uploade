/**
 * Tiny local HTTP proxy used for live stream inputs.
 *
 * The bundled static FFmpeg crashes on this host when resolving hostnames for
 * HTTP(S) inputs (DNS/NSS in the static build). Pointing FFmpeg at a local
 * proxy keeps all DNS resolution in Node, while FFmpeg only connects to
 * 127.0.0.1. HLS playlists and segments continue to work through the proxy.
 */
import http from "http";
import net from "net";

let proxyUrlPromise: Promise<string> | null = null;

export function ensureLiveHttpProxy(): Promise<string> {
  if (!proxyUrlPromise) {
    proxyUrlPromise = startProxy().catch((error) => {
      proxyUrlPromise = null;
      throw error;
    });
  }
  return proxyUrlPromise;
}

function startProxy(): Promise<string> {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      let target: URL;
      try {
        target = new URL(req.url ?? "");
      } catch {
        res.writeHead(400, { "Content-Type": "text/plain" });
        res.end("Bad proxy request");
        return;
      }
      if (target.protocol !== "http:") {
        res.writeHead(400, { "Content-Type": "text/plain" });
        res.end("Only HTTP is supported by the plain proxy path");
        return;
      }

      const upstream = http.request(
        {
          hostname: target.hostname,
          port: target.port || 80,
          path: `${target.pathname}${target.search}`,
          method: req.method,
          headers: { ...req.headers, host: target.host },
        },
        (up) => {
          res.writeHead(up.statusCode ?? 502, up.headers);
          up.pipe(res);
        }
      );
      upstream.on("error", (error) => {
        if (!res.headersSent) {
          res.writeHead(502, { "Content-Type": "text/plain" });
        }
        res.end(`Proxy upstream error: ${error.message}`);
      });
      req.on("aborted", () => upstream.destroy());
      req.pipe(upstream);
    });

    // HTTPS inputs first send CONNECT host:port; tunnel the socket through.
    server.on("connect", (req, clientSocket, head) => {
      const [host, portText] = (req.url ?? "").split(":");
      const port = Number(portText || 443);
      if (!host || !Number.isInteger(port) || port < 1 || port > 65535) {
        clientSocket.end("HTTP/1.1 400 Bad Request\r\n\r\n");
        return;
      }
      const upstream = net.connect(port, host, () => {
        clientSocket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
        if (head.length > 0) upstream.write(head);
        upstream.pipe(clientSocket);
        clientSocket.pipe(upstream);
      });
      upstream.on("error", () => {
        clientSocket.end("HTTP/1.1 502 Bad Gateway\r\n\r\n");
      });
      clientSocket.on("error", () => upstream.destroy());
    });

    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (typeof address === "object" && address) {
        resolve(`http://127.0.0.1:${address.port}`);
      } else {
        reject(new Error("Could not determine live proxy port"));
      }
    });
  });
}
