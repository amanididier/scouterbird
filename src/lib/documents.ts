import * as pdfjs from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import mammoth from "mammoth/mammoth.browser";

pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

const MAX_EXTRACTED_CHARS = 500_000;

export async function extractDocumentText(file: File): Promise<string> {
  const name = file.name.toLowerCase();
  if (file.size > 25 * 1024 * 1024) throw new Error("Files must be smaller than 25 MB.");
  if (file.type === "application/pdf" || name.endsWith(".pdf")) {
    const pdf = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
    const pages: string[] = [];
    let total = 0;
    for (let pageNumber = 1; pageNumber <= pdf.numPages && total < MAX_EXTRACTED_CHARS; pageNumber++) {
      const page = await pdf.getPage(pageNumber);
      const content = await page.getTextContent();
      const text = content.items.map((item) => ("str" in item ? item.str : "")).join(" ").replace(/\s+/g, " ").trim();
      if (text) {
        const section = `## Page ${pageNumber}\n${text}`;
        pages.push(section);
        total += section.length;
      }
    }
    if (!pages.length) throw new Error("No selectable text was found. This PDF may be a scanned image; OCR is not available yet.");
    return pages.join("\n\n").slice(0, MAX_EXTRACTED_CHARS);
  }
  if (name.endsWith(".docx") || file.type.includes("wordprocessingml")) {
    const result = await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() });
    if (!result.value.trim()) throw new Error("No readable text was found in this Word document.");
    return result.value.slice(0, MAX_EXTRACTED_CHARS);
  }
  if (file.type.startsWith("text/") || /\.(md|txt|csv|json|ts|tsx|js|py|html|css|xml)$/i.test(name)) {
    return (await file.text()).slice(0, MAX_EXTRACTED_CHARS);
  }
  throw new Error("Supported documents: PDF, DOCX, TXT, Markdown, CSV, JSON and source-code files.");
}
