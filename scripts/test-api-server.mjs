import { createServer } from "node:http";
import { createFixture } from "../tests/test-fixture.mjs";

const fixture = await createFixture();
const server = createServer(async (incoming, outgoing) => {
  try {
    const chunks = [];
    let size = 0;
    for await (const chunk of incoming) {
      size += chunk.length;
      if (size > 16384) {
        outgoing.writeHead(413).end("Request too large");
        return;
      }
      chunks.push(chunk);
    }
    const headers = new Headers();
    for (const [key, value] of Object.entries(incoming.headers)) {
      if (Array.isArray(value)) headers.set(key, value.join(", "));
      else if (value != null) headers.set(key, value);
    }
    const body = chunks.length ? Buffer.concat(chunks) : undefined;
    const request = new Request("https://pormenor-api.test" + (incoming.url || "/"), {
      method: incoming.method || "GET",
      headers,
      ...(body ? { body } : {}),
    });
    const response = await fixture.handle(request);
    const responseHeaders = Object.fromEntries(response.headers.entries());
    outgoing.writeHead(response.status, responseHeaders);
    outgoing.end(Buffer.from(await response.arrayBuffer()));
  } catch (error) {
    outgoing.writeHead(500, { "content-type": "application/json; charset=utf-8" });
    outgoing.end(JSON.stringify({ ok: false, error: "Não foi possível concluir a ação." }));
    process.stderr.write((error && error.stack ? error.stack : String(error)) + "\n");
  }
});

server.listen(8787, "127.0.0.1", () => process.stdout.write("Pormenor API isolada: http://127.0.0.1:8787\n"));
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => server.close(() => { fixture.close(); process.exit(0); }));
}
