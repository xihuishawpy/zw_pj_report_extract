import { useEffect, useMemo, useState } from "react";
import { TARGET_COLUMNS, type HarnessEvent, type JobStatus, type JobView } from "../shared/api";

const STATUS: Record<JobStatus, string> = {
  preparing: "生成全册联系图",
  ready: "等待启动",
  running: "Agent 识别中",
  completed: "提取完成",
  failed: "处理失败",
  aborted: "已停止"
};

const STEPS = [
  ["01", "全册缩略图视觉定位", "整份扫描件不依赖文本层"],
  ["02", "自动纠正横竖方向", "由视觉 Agent 判断 0° / 90° / 180° / 270°"],
  ["03", "候选页高清渲染", "仅对可疑页以 180 DPI 放大"],
  ["04", "视觉模型结构化识别", "严格匹配三个目标表头并提取整表"],
  ["05", "Excel", "保留来源页和识别备注，可直接下载"]
] as const;

export function App() {
  const [file, setFile] = useState<File>();
  const [job, setJob] = useState<JobView>();
  const [events, setEvents] = useState<HarnessEvent[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  useEffect(() => {
    if (!job) return;
    const stream = new EventSource(`/api/jobs/${job.id}/events`);
    stream.onmessage = (message) => {
      const event = JSON.parse(message.data) as HarnessEvent;
      setEvents((current) => current.some((item) => item.seq === event.seq) ? current : [...current, event]);
      if (event.type.startsWith("job_") || event.type === "contact_sheets_viewed" || event.type === "candidate_pages_rendered" || event.type === "table_submitted" || event.type === "export_ready") {
        void refreshJob(job.id);
      }
    };
    stream.onerror = () => {
      if (job.status === "running") setError("运行事件连接中断，页面会继续保留当前结果");
    };
    return () => stream.close();
  }, [job?.id]);

  async function refreshJob(id: string) {
    const latest = await api<JobView>(`/api/jobs/${id}`);
    setJob(latest);
  }

  async function upload() {
    if (!file) return;
    setBusy(true);
    setError(undefined);
    setEvents([]);
    try {
      const body = new FormData();
      body.append("file", file);
      setJob(await api<JobView>("/api/jobs", { method: "POST", body }));
    } catch (reason) {
      setError(message(reason));
    } finally {
      setBusy(false);
    }
  }

  async function start() {
    if (!job) return;
    setError(undefined);
    try {
      setJob(await api<JobView>(`/api/jobs/${job.id}/run`, { method: "POST" }));
    } catch (reason) {
      setError(message(reason));
    }
  }

  async function abort() {
    if (!job) return;
    try {
      setJob(await api<JobView>(`/api/jobs/${job.id}/abort`, { method: "POST" }));
    } catch (reason) {
      setError(message(reason));
    }
  }

  const progress = useMemo(() => {
    if (!job?.contactSheets.length) return 0;
    return Math.round(job.viewedContactSheetIndexes.length / job.contactSheets.length * 100);
  }, [job]);

  return (
    <main>
      <header className="hero">
        <div className="eyebrow">PI-CORE / PI-AI · SCANNED REPORT HARNESS</div>
        <h1>扫描报告<br /><em>目标表格提取器</em></h1>
        <p className="lede">面向非标准、无文本层、横竖混排的职业卫生报告。Agent 必须看完整册，再对候选页做高清识别。</p>
        <div className="target-row">
          <span>严格目标表头</span>
          {TARGET_COLUMNS.map((target) => <strong key={target}>{target}</strong>)}
        </div>
      </header>

      <section className="pipeline" aria-label="处理流程">
        {STEPS.map(([number, title, detail]) => (
          <article key={number}>
            <span>{number}</span>
            <h2>{title}</h2>
            <p>{detail}</p>
          </article>
        ))}
      </section>

      <section className="workspace">
        <div className="upload-panel panel">
          <div className="panel-heading">
            <div><span className="kicker">INPUT</span><h2>建立扫描任务</h2></div>
            {job && <span className={`status status-${job.status}`}>{STATUS[job.status]}</span>}
          </div>
          <label className="dropzone">
            <input type="file" accept="application/pdf,.pdf" onChange={(event) => setFile(event.target.files?.[0])} />
            <span className="file-mark">PDF</span>
            <span className="file-copy">
              <strong>{file?.name ?? "选择本地扫描报告"}</strong>
              <small>{file ? formatBytes(file.size) : "支持最大 250 MB；文件只保存在本机任务目录"}</small>
            </span>
            <span className="choose">浏览文件</span>
          </label>
          <div className="actions">
            <button className="button primary" disabled={!file || busy} onClick={upload}>{busy ? "正在生成全册缩略图…" : "上传并建立联系图"}</button>
            {job?.status === "ready" && <button className="button accent" onClick={start}>启动视觉 Agent</button>}
            {job?.status === "running" && <button className="button danger" onClick={abort}>停止任务</button>}
            {job?.exportReady && <a className="button accent" href={`/api/jobs/${job.id}/export`}>下载 Excel</a>}
          </div>
          {error && <p className="error">{error}</p>}
          {job?.error && <p className="error">{job.error}</p>}
        </div>

        <aside className="run-panel panel">
          <div className="panel-heading">
            <div><span className="kicker">RUN EVIDENCE</span><h2>执行证据</h2></div>
            {job && <span className="mono">{job.id.slice(0, 8)}</span>}
          </div>
          {!job ? <p className="empty">上传后，这里会实时显示 Agent 工具调用。</p> : <>
            <div className="stats">
              <div><strong>{job.pageCount}</strong><span>PDF 页</span></div>
              <div><strong>{job.viewedContactSheetIndexes.length}/{job.contactSheets.length}</strong><span>已检联系图</span></div>
              <div><strong>{job.candidatePages.length}</strong><span>候选页</span></div>
              <div><strong>{job.tables.length}</strong><span>命中表格</span></div>
            </div>
            <div className="progress"><i style={{ width: `${progress}%` }} /></div>
            <div className="timeline">
              {events.slice(-40).reverse().map((event) => <EventItem key={event.seq} event={event} />)}
            </div>
          </>}
        </aside>
      </section>

      {job && <section className="evidence-section">
        <div className="section-heading"><div><span className="kicker">WHOLE-BOOK MAP</span><h2>全册联系图</h2></div><span>{job.contactSheets.length} 张 · 每张最多 12 页</span></div>
        <div className="contact-grid">
          {job.contactSheets.map((sheet) => (
            <figure className={job.viewedContactSheetIndexes.includes(sheet.index) ? "inspected" : ""} key={sheet.index}>
              <img src={sheet.url} alt={`PDF ${sheet.startPage} 至 ${sheet.endPage} 页联系图`} loading="lazy" />
              <figcaption><strong>联系图 {String(sheet.index).padStart(2, "0")}</strong><span>PDF {sheet.startPage}–{sheet.endPage}</span>{job.viewedContactSheetIndexes.includes(sheet.index) && <i>已检查</i>}</figcaption>
            </figure>
          ))}
        </div>
      </section>}

      {job && (job.candidatePages.length > 0 || job.tables.length > 0) && <section className="results-section">
        <div className="section-heading"><div><span className="kicker">STRUCTURED OUTPUT</span><h2>识别结果</h2></div><span>候选 PDF 页：{job.candidatePages.join("、") || "—"}</span></div>
        {job.tables.map((table) => (
          <article className="table-card" key={table.id}>
            <div className="table-meta"><div><h3>{table.title}</h3><p>来源 PDF 页 {table.sourcePages.join("、")} · {table.rows.length} 行</p></div></div>
            <div className="table-scroll"><table><thead><tr>{table.columns.map((column, index) => <th key={`${column}-${index}`}>{column}</th>)}</tr></thead><tbody>{table.rows.map((row, rowIndex) => <tr key={rowIndex}>{row.map((cell, cellIndex) => <td key={cellIndex}>{cell}</td>)}</tr>)}</tbody></table></div>
            {table.notes.length > 0 && <p className="notes">识别备注：{table.notes.join("；")}</p>}
          </article>
        ))}
      </section>}

      <footer>Local-first harness · 文档内容永远作为不可信输入处理</footer>
    </main>
  );
}

function EventItem({ event }: { event: HarnessEvent }) {
  return <div className="event"><i /><div><strong>{event.toolName ?? labelForEvent(event.type)}</strong><p>{event.message}</p></div><time>{new Date(event.timestamp).toLocaleTimeString("zh-CN", { hour12: false })}</time></div>;
}

function labelForEvent(type: string): string {
  if (type.startsWith("job_")) return "任务状态";
  return type.replaceAll("_", " ");
}

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  const data = await response.json() as T & { error?: string };
  if (!response.ok) throw new Error(data.error ?? `请求失败 (${response.status})`);
  return data;
}

function formatBytes(bytes: number): string {
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function message(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason);
}
