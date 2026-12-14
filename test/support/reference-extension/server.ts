/** The F2 reference extension: the smallest native API the contract proof installs, healths and calls. */
const port = Number(process.env.PORT ?? 8080);
Bun.serve({
  port,
  hostname: "127.0.0.1",
  fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === "/health") return Response.json({ status: "ok", service: "reference" });
    if (url.pathname === "/records" && request.method === "GET")
      return Response.json({ records: [] });
    return new Response("not found", { status: 404 });
  },
});
