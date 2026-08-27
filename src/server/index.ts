import { mkdir, open, unlink } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import express, { type NextFunction, type Request, type Response } from "express";
import multer from "multer";
import { runAgent } from "./agent-runner.js";
import { DocumentProcessor } from "./document-processor.js";
import { JobStore } from "./job-store.js";

try {
  process.loadEnvFile();
} catch {
  // .env is optional; pi-ai can read provider credentials from the process environment.
}

const rootDirectory = process.cwd();
const dataDirectory = path.join(rootDirectory, ".data");
const incomingDirectory = path.join(dataDirectory, "incoming");
await mkdir(incomingDirectory, { recursive: true });

const store = new JobStore(dataDirectory);
const processor = new DocumentProcessor();
const upload = multer({
  dest: incomingDirectory,
  limits: { files: 1, fileSize: 250 * 1024 * 1024 }
});
const app = express();
app.use(express.json());

app.post("/api/jobs", upload.single("file"), async (request, response, next) => {
  try {
    if (!request.file) return response.status(400).json({ error: "请选择 PDF 文件" });
    const handle = await open(request.file.path, "r");
    const header = Buffer.alloc(5);
    try {
      await handle.read(header, 0, 5, 0);
    } finally {
      await handle.close();
    }
    const signature = header.toString("ascii");
    if (signature !== "%PDF-") {
      await unlink(request.file.path);
      return response.status(400).json({ error: "上传文件不是有效 PDF" });
    }

    const fileName = path.basename(Buffer.from(request.file.originalname, "latin1").toString("utf8"));
    const job = await store.create(fileName, request.file.size, request.file.path);
    try {
      await processor.prepare(job);
      store.setStatus(job, "ready", `已生成 ${job.contactSheets.length} 张全册联系图，等待启动 Agent`);
      return response.status(201).json(store.view(job));
    } catch (error) {
      job.error = errorMessage(error);
      store.setStatus(job, "failed", job.error);
      return response.status(500).json(store.view(job));
    }
  } catch (error) {
    next(error);
  }
});

app.get("/api/jobs/:id", (request, response, next) => {
  try {
    response.json(store.view(store.get(request.params.id)));
  } catch (error) {
    next(error);
  }
});

app.get("/api/jobs/:id/events", (request, response, next) => {
  try {
    const job = store.get(request.params.id);
    response.setHeader("Content-Type", "text/event-stream");
    response.setHeader("Cache-Control", "no-cache");
    response.setHeader("Connection", "keep-alive");
    response.flushHeaders();

    const send = (event: unknown) => response.write(`data: ${JSON.stringify(event)}\n\n`);
    for (const event of job.events) send(event);
    const unsubscribe = store.subscribe(job, send);
    const heartbeat = setInterval(() => response.write(": heartbeat\n\n"), 15_000);
    request.on("close", () => {
      clearInterval(heartbeat);
      unsubscribe();
    });
  } catch (error) {
    next(error);
  }
});

app.get("/api/jobs/:id/contact-sheets/:index", (request, response, next) => {
  try {
    const job = store.get(request.params.id);
    const index = Number(request.params.index);
    const sheet = job.contactSheets.find((candidate) => candidate.index === index);
    if (!sheet) return response.status(404).json({ error: "联系图不存在" });
    return response.sendFile(sheet.path);
  } catch (error) {
    next(error);
  }
});

app.post("/api/jobs/:id/run", (request, response, next) => {
  try {
    const job = store.get(request.params.id);
    if (job.status !== "ready") return response.status(409).json({ error: "任务当前不能启动", status: job.status });
    store.setStatus(job, "running", "Agent 已启动：整册定位 → 方向纠正 → 高清识别 → Excel");
    response.status(202).json(store.view(job));

    void runAgent(job, store, processor)
      .then(() => store.setStatus(job, "completed", "目标表格已提取，Excel 已生成"))
      .catch((error) => {
        if (job.status === "aborted") return;
        job.error = errorMessage(error);
        store.setStatus(job, "failed", job.error);
      });
  } catch (error) {
    next(error);
  }
});

app.post("/api/jobs/:id/abort", (request, response, next) => {
  try {
    const job = store.get(request.params.id);
    if (job.status !== "running") return response.status(409).json({ error: "任务当前没有运行" });
    job.abort?.();
    store.setStatus(job, "aborted", "任务已停止");
    return response.json(store.view(job));
  } catch (error) {
    next(error);
  }
});

app.get("/api/jobs/:id/export", (request, response, next) => {
  try {
    const job = store.get(request.params.id);
    if (!job.exportPath) return response.status(404).json({ error: "Excel 尚未生成" });
    return response.download(job.exportPath, `${path.parse(job.fileName).name}-目标表格.xlsx`);
  } catch (error) {
    next(error);
  }
});

if (process.env.NODE_ENV === "production") {
  const clientDirectory = path.join(rootDirectory, "dist/client");
  app.use(express.static(clientDirectory));
  app.use((request, response, next) => {
    if (request.method === "GET" && request.accepts("html")) return response.sendFile(path.join(clientDirectory, "index.html"));
    return next();
  });
} else {
  const { createServer } = await import("vite");
  const vite = await createServer({ server: { middlewareMode: true }, appType: "spa" });
  app.use(vite.middlewares);
}

app.use((error: unknown, _request: Request, response: Response, _next: NextFunction) => {
  if (error instanceof multer.MulterError) {
    return response.status(400).json({ error: error.code === "LIMIT_FILE_SIZE" ? "PDF 不能超过 250 MB" : error.message });
  }
  const message = errorMessage(error);
  return response.status(message === "任务不存在" ? 404 : 500).json({ error: message });
});

const port = Number(process.env.PORT ?? 4317);
const host = process.env.HOST ?? "127.0.0.1";
app.listen(port, host, () => {
  console.log(`职业卫生报告 Harness: http://${host}:${port}`);
});

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
