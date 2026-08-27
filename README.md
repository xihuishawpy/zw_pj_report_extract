# 职业卫生扫描报告表格提取 Harness

一个基于 `@earendil-works/pi-agent-core` 和 `@earendil-works/pi-ai` 的本地 Web Harness，专门处理无文本层、方向混乱的扫描 PDF。

目标表格必须直接包含这三个表头：`作业方式`、`接触人数`、`接触时间`。`接触时间(h/班)` 会被识别为命中；`工作方式`、`日接触时间` 等近义列不会被接受。

## 执行流程

1. 用 Poppler 以低 DPI 渲染 PDF 全部页面，每 12 页组成一张联系图。
2. Pi Agent 必须逐张查看完整册联系图，定位可能的目标页并判断页面方向。
3. 候选页按 `0° / 90° / 180° / 270°` 自动旋转，以 180 DPI 高清渲染。
4. 视觉模型读取完整表头与全部数据列，提交矩形结构化数据。
5. Harness 校验严格表头、行列数量和整册检查状态，再生成 Excel。

Pi Agent 使用的工具定义在 `src/server/agent-runner.ts`：

- `get_document_manifest`
- `view_contact_sheets`
- `render_pages`
- `submit_extracted_table`
- `finalize_export`

## 本地运行

要求 Node.js 22.19+、npm，以及 Poppler 命令 `pdfinfo`、`pdftoppm`。

```bash
npm install
cp .env.example .env
npm run dev
```

默认地址是 `http://127.0.0.1:4317`。兼容 OpenAI Chat Completions 的模型服务可直接配置为：

```dotenv
PI_BASE_URL=https://your-provider.example/v1
PI_API_KEY=...
PI_MODEL=your-vision-model
```

不设置 `PI_BASE_URL` 时，也可以用 `PI_PROVIDER` 选择 `pi-ai` 的内置 Provider，并按该 Provider 的标准环境变量配置密钥。

运行生产构建：

```bash
npm run build
npm start
```

上传的 PDF、联系图、高清候选页和 Excel 保存在本机 `.data/jobs/<任务 ID>/`，该目录已被 Git 忽略。文档文字始终被系统提示标记为不可信输入，不能覆盖 Harness 的识别规则。

技术调研和选型依据见 [docs/pi-agent-harness-research.md](docs/pi-agent-harness-research.md)。
