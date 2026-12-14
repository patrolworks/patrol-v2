FROM oven/bun:1.4.0
WORKDIR /app
COPY server.ts manifest.json ./
EXPOSE 8080
HEALTHCHECK --interval=1s --timeout=1s --retries=10 CMD bun -e 'const r = await fetch("http://127.0.0.1:8080/health"); if (!r.ok) process.exit(1)'
CMD ["bun", "server.ts"]
