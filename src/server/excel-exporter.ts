import path from "node:path";
import ExcelJS from "exceljs";
import type { Job } from "./job-store.js";

export async function exportWorkbook(job: Job): Promise<string> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "职业卫生报告表格提取 Harness";
  workbook.created = new Date();

  for (const [tableIndex, table] of job.tables.entries()) {
    const worksheet = workbook.addWorksheet(sheetName(table.title, tableIndex));
    worksheet.views = [{ state: "frozen", ySplit: 1 }];
    worksheet.addRow(table.columns);
    for (const row of table.rows) worksheet.addRow(row.map(excelValue));
    worksheet.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } };
    worksheet.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF315F52" } };
    worksheet.getRow(1).alignment = { horizontal: "center", vertical: "middle", wrapText: true };
    worksheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: table.columns.length } };
    worksheet.columns.forEach((column, columnIndex) => {
      const values = [table.columns[columnIndex], ...table.rows.map((row) => row[columnIndex] ?? "")];
      column.width = Math.min(48, Math.max(12, ...values.map((value) => String(value).length + 2)));
      column.alignment = { vertical: "top", wrapText: true };
    });
  }

  const runInfo = workbook.addWorksheet("运行信息");
  runInfo.addRows([
    ["源文件", job.fileName],
    ["PDF 页数", job.pageCount],
    ["目标列", job.targetColumns.join("、")],
    ["模型", job.model ?? ""],
    ["识别表格数", job.tables.length],
    ["来源页", [...new Set(job.tables.flatMap((table) => table.sourcePages))].sort((a, b) => a - b).join(", ")]
  ]);
  runInfo.getColumn(1).font = { bold: true };
  runInfo.getColumn(1).width = 18;
  runInfo.getColumn(2).width = 72;

  const outputPath = path.join(job.directory, "extracted-tables.xlsx");
  await workbook.xlsx.writeFile(outputPath);
  return outputPath;
}

function sheetName(title: string, index: number): string {
  const cleaned = title.replace(/[\\/*?:\[\]]/g, " ").trim();
  return `${index + 1}-${cleaned || "表格"}`.slice(0, 31);
}

function excelValue(value: string): string | number {
  const normalized = value.trim();
  if (/^-?(0|[1-9]\d*)(\.\d+)?$/.test(normalized) && !/^0\d/.test(normalized)) return Number(normalized);
  return value;
}
