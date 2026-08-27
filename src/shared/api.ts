export const TARGET_COLUMNS = ["作业方式", "接触人数", "接触时间"] as const;

export type JobStatus = "preparing" | "ready" | "running" | "completed" | "failed" | "aborted";

export interface ContactSheetView {
  index: number;
  startPage: number;
  endPage: number;
  url: string;
}

export interface ExtractedTable {
  id: string;
  title: string;
  sourcePages: number[];
  columns: string[];
  rows: string[][];
  notes: string[];
}

export interface JobView {
  id: string;
  fileName: string;
  pageCount: number;
  fileSize: number;
  status: JobStatus;
  targetColumns: readonly string[];
  contactSheets: ContactSheetView[];
  viewedContactSheetIndexes: number[];
  candidatePages: number[];
  tables: ExtractedTable[];
  exportReady: boolean;
  model?: string;
  error?: string;
}

export interface HarnessEvent {
  seq: number;
  type: string;
  timestamp: number;
  message?: string;
  toolName?: string;
  payload?: unknown;
}
