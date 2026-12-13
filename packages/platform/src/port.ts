import { createServer } from "node:net";

/**
 * A port is busy when a bind on loopback is refused as `EADDRINUSE`. A connect probe treats every other error or a
 * timeout as "free", which is fail-open: a firewall that drops the connect hands an occupied port to the install.
 */
export type Bind = (port: number) => Promise<void>;

const bindOnLoopback: Bind = (port) =>
  new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", (error) => {
      server.close();
      reject(error);
    });
    server.listen({ host: "127.0.0.1", port }, () => server.close(() => resolve()));
  });

export async function portInUse(port: number, bind: Bind = bindOnLoopback): Promise<boolean> {
  try {
    await bind(port);
    return false;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EADDRINUSE") return true;
    throw error;
  }
}
