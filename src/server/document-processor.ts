import { execFile } from "node:child_process";
import { access, mkdir, readdir, readFile, unlink } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import sharp, { type OverlayOptions } from "sharp";
import type { ContactSheet, Job } from "./job-store.js";

const execFileAsync = promisify(execFile);
const CONTACT_COLUMNS = 3;
const CONTACT_ROWS = 4;
const PAGES_PER_SHEET = CONTACT_COLUMNS * CONTACT_ROWS;
const THUMB_WIDTH = 320;
const THUMB_HEIGHT = 414;
const LABEL_HEIGHT = 34;
const CELL_GAP = 10;

export class DocumentProcessor {
  async prepare(job: Job): Promise<void> {
    const { stdout } = await execFileAsync("pdfinfo", [job.pdfPath]);
    const pages = Number(stdout.match(/^Pages:\s+(\d+)$/m)?.[1]);
    if (!Number.isInteger(pages) || pages < 1) throw new Error("无法读取 PDF 页数");
    job.pageCount = pages;
    job.contactSheets = await this.createContactSheets(job);
  }

  async renderPage(job: Job, page: number, rotation: 0 | 90 | 180 | 270): Promise<string> {
    if (!Number.isInteger(page) || page < 1 || page > job.pageCount) throw new Error(`页码超出范围: ${page}`);
    const pagesDirectory = path.join(job.directory, "pages");
    await mkdir(pagesDirectory, { recursive: true });
    const outputPath = path.join(pagesDirectory, `page-${String(page).padStart(3, "0")}-r${rotation}.png`);

    try {
      await access(outputPath);
      return outputPath;
    } catch {
      const rawPrefix = path.join(pagesDirectory, `page-${String(page).padStart(3, "0")}-r${rotation}-source`);
      await execFileAsync("pdftoppm", [
        "-f", String(page),
        "-l", String(page),
        "-singlefile",
        "-png",
        "-r", "180",
        job.pdfPath,
        rawPrefix
      ]);
      const rawPath = `${rawPrefix}.png`;
      await sharp(rawPath).rotate(rotation).png().toFile(outputPath);
      await unlink(rawPath);
      return outputPath;
    }
  }

  async imageBlock(filePath: string): Promise<{ type: "image"; data: string; mimeType: "image/jpeg" | "image/png" }> {
    const data = await readFile(filePath);
    return {
      type: "image",
      data: data.toString("base64"),
      mimeType: filePath.endsWith(".png") ? "image/png" : "image/jpeg"
    };
  }

  private async createContactSheets(job: Job): Promise<ContactSheet[]> {
    const thumbnailDirectory = path.join(job.directory, "thumbnails");
    const sheetDirectory = path.join(job.directory, "contact-sheets");
    await mkdir(thumbnailDirectory, { recursive: true });
    await mkdir(sheetDirectory, { recursive: true });

    const thumbnailPrefix = path.join(thumbnailDirectory, "page");
    await execFileAsync("pdftoppm", ["-jpeg", "-r", "48", "-jpegopt", "quality=60", job.pdfPath, thumbnailPrefix]);
    const pageFiles = (await readdir(thumbnailDirectory))
      .filter((name) => name.endsWith(".jpg"))
      .sort((a, b) => this.pageNumber(a) - this.pageNumber(b));
    if (pageFiles.length !== job.pageCount) throw new Error(`缩略图数量不完整：预期 ${job.pageCount} 页，实际 ${pageFiles.length} 页`);

    const sheets: ContactSheet[] = [];
    for (let start = 0; start < pageFiles.length; start += PAGES_PER_SHEET) {
      const batch = pageFiles.slice(start, start + PAGES_PER_SHEET);
      const index = sheets.length + 1;
      const width = CONTACT_COLUMNS * (THUMB_WIDTH + CELL_GAP) + CELL_GAP;
      const height = CONTACT_ROWS * (THUMB_HEIGHT + LABEL_HEIGHT + CELL_GAP) + CELL_GAP;
      const composites: OverlayOptions[] = [];

      for (let offset = 0; offset < batch.length; offset += 1) {
        const pageNumber = this.pageNumber(batch[offset]);
        const column = offset % CONTACT_COLUMNS;
        const row = Math.floor(offset / CONTACT_COLUMNS);
        const left = CELL_GAP + column * (THUMB_WIDTH + CELL_GAP);
        const top = CELL_GAP + row * (THUMB_HEIGHT + LABEL_HEIGHT + CELL_GAP);
        const image = await sharp(path.join(thumbnailDirectory, batch[offset]))
          .resize({ width: THUMB_WIDTH, height: THUMB_HEIGHT, fit: "contain", background: "#ffffff" })
          .jpeg({ quality: 72 })
          .toBuffer();
        const label = Buffer.from(
          `<svg width="${THUMB_WIDTH}" height="${LABEL_HEIGHT}"><rect width="100%" height="100%" fill="#e8eee9"/><text x="12" y="23" font-family="Arial,sans-serif" font-size="18" font-weight="700" fill="#16201d">PDF ${pageNumber}</text></svg>`
        );
        composites.push({ input: label, left, top });
        composites.push({ input: image, left, top: top + LABEL_HEIGHT });
      }

      const outputPath = path.join(sheetDirectory, `contact-${String(index).padStart(2, "0")}.jpg`);
      await sharp({ create: { width, height, channels: 3, background: "#f6f7f2" } })
        .composite(composites)
        .jpeg({ quality: 76 })
        .toFile(outputPath);
      const startPage = this.pageNumber(batch[0]);
      const endPage = this.pageNumber(batch[batch.length - 1]);
      sheets.push({ index, startPage, endPage, path: outputPath, url: `/api/jobs/${job.id}/contact-sheets/${index}` });
    }
    return sheets;
  }

  private pageNumber(fileName: string): number {
    const page = Number(fileName.match(/-(\d+)\.jpg$/)?.[1]);
    if (!Number.isInteger(page)) throw new Error(`无法解析缩略图页码: ${fileName}`);
    return page;
  }
}
