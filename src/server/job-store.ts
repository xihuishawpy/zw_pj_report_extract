import { randomUUID } from "node:crypto";
import { mkdir, rename } from "node:fs/promises";
import path from "node:path";
import { TARGET_COLUMNS, type ContactSheetView, type ExtractedTable, type HarnessEvent, type JobStatus, type JobView } from "../shared/api.js";

export interface ContactSheet extends ContactSheetView {
  path: string;
}

export interface Job {
  id: string;
  fileName: string;
  fileSize: number;
  pdfPath: string;
  directory: string;
  pageCount: number;
  status: JobStatus;
  targetColumns: readonly string[];
  contactSheets: ContactSheet[];
  viewedContactSheetIndexes: Set<number>;
  candidatePages: Set<number>;
  tables: ExtractedTable[];
  exportPath?: string;
  model?: string;
  error?: string;
  events: HarnessEvent[];
  listeners: Set<(event: HarnessEvent) => void>;
  abort?: () => void;
}

export class JobStore {
  private readonly jobs = new Map<string, Job>();

  constructor(private readonly dataDirectory: string) {}

  async create(fileName: string, fileSize: number, incomingPath: string): Promise<Job> {
    const id = randomUUID();
    const directory = path.join(this.dataDirectory, "jobs", id);
    await mkdir(directory, { recursive: true });
    const pdfPath = path.join(directory, "source.pdf");
    await rename(incomingPath, pdfPath);

    const job: Job = {
      id,
      fileName,
      fileSize,
      pdfPath,
      directory,
      pageCount: 0,
      status: "preparing",
      targetColumns: TARGET_COLUMNS,
      contactSheets: [],
      viewedContactSheetIndexes: new Set(),
      candidatePages: new Set(),
      tables: [],
      events: [],
      listeners: new Set()
    };
    this.jobs.set(id, job);
    this.emit(job, "job_preparing", "正在解析 PDF 并生成全册联系图");
    return job;
  }

  get(id: string): Job {
    const job = this.jobs.get(id);
    if (!job) throw new Error("任务不存在");
    return job;
  }

  view(job: Job): JobView {
    return {
      id: job.id,
      fileName: job.fileName,
      pageCount: job.pageCount,
      fileSize: job.fileSize,
      status: job.status,
      targetColumns: job.targetColumns,
      contactSheets: job.contactSheets.map(({ path: _path, ...sheet }) => sheet),
      viewedContactSheetIndexes: [...job.viewedContactSheetIndexes].sort((a, b) => a - b),
      candidatePages: [...job.candidatePages].sort((a, b) => a - b),
      tables: job.tables,
      exportReady: Boolean(job.exportPath),
      model: job.model,
      error: job.error
    };
  }

  setStatus(job: Job, status: JobStatus, message: string): void {
    job.status = status;
    this.emit(job, `job_${status}`, message);
  }

  emit(job: Job, type: string, message?: string, payload?: unknown, toolName?: string): HarnessEvent {
    const event: HarnessEvent = {
      seq: job.events.length + 1,
      type,
      timestamp: Date.now(),
      message,
      payload,
      toolName
    };
    job.events.push(event);
    for (const listener of job.listeners) listener(event);
    return event;
  }

  subscribe(job: Job, listener: (event: HarnessEvent) => void): () => void {
    job.listeners.add(listener);
    return () => job.listeners.delete(listener);
  }
}
