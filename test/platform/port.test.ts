import { expect, test } from "bun:test";
import { createServer } from "node:net";
import { portInUse } from "@patrolworks/platform";

test("a refused bind means busy, and a successful bind means free", async () => {
  await expect(
    portInUse(5432, async () => {
      const error = new Error("address already in use") as NodeJS.ErrnoException;
      error.code = "EADDRINUSE";
      throw error;
    }),
  ).resolves.toBe(true);
  await expect(portInUse(5432, async () => {})).resolves.toBe(false);
});

test("any other bind failure is an error, never a free port", async () => {
  await expect(
    portInUse(5432, async () => {
      const error = new Error("operation not permitted") as NodeJS.ErrnoException;
      error.code = "EACCES";
      throw error;
    }),
  ).rejects.toThrow("operation not permitted");
});

test("a live listener makes the port busy and closing it makes it free", async () => {
  const server = createServer();
  const port = await new Promise<number>((resolve, reject) => {
    server.once("error", reject);
    server.listen({ host: "127.0.0.1", port: 0 }, () => {
      const address = server.address();
      if (address === null || typeof address === "string") reject(new Error("no port"));
      else resolve(address.port);
    });
  });
  try {
    expect(await portInUse(port)).toBe(true);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  expect(await portInUse(port)).toBe(false);
});
