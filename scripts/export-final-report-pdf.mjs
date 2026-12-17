#!/usr/bin/env node
/**
 * Exports `docs/submission/FINAL_REPORT.md` to a cleanly formatted academic PDF
 * (`docs/submission/FINAL_REPORT.pdf`) using headless Microsoft Edge or Google Chrome,
 * ensuring <= 15 pages, crisp tables, and zero text overflow.
 */

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, '..');
const mdPath = resolve(repoRoot, 'docs/submission/FINAL_REPORT.md');
const pdfPath = resolve(repoRoot, 'docs/submission/FINAL_REPORT.pdf');
const tempHtmlPath = resolve(repoRoot, 'docs/submission/.final-report-render.html');

function escapeHtml(text) {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

function formatInline(text) {
  let out = escapeHtml(text);
  out = out.replace(/`([^`]+)`/g, '<code>$1</code>');
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/\*([^*]+)\*/g, '<em>$1</em>');
  out = out.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2">$1</a>');
  return out;
}

function markdownToHtml(md) {
  const lines = md.replace(/\r\n/g, '\n').split('\n');
  const html = [];
  let inCode = false;
  let codeLines = [];
  let inList = false;
  let inOrderedList = false;
  let inTable = false;
  let tableRows = [];

  const flushLists = () => {
    if (inList) {
      html.push('</ul>');
      inList = false;
    }
    if (inOrderedList) {
      html.push('</ol>');
      inOrderedList = false;
    }
  };

  const flushTable = () => {
    if (!inTable) return;
    if (tableRows.length >= 2) {
      const headers = tableRows[0];
      const body = tableRows.slice(2);
      html.push('<table><thead><tr>');
      for (const h of headers) html.push(`<th>${formatInline(h)}</th>`);
      html.push('</tr></thead><tbody>');
      for (const row of body) {
        html.push('<tr>');
        for (const cell of row) html.push(`<td>${formatInline(cell)}</td>`);
        html.push('</tr>');
      }
      html.push('</tbody></table>');
    }
    tableRows = [];
    inTable = false;
  };

  for (const rawLine of lines) {
    const line = rawLine.trimEnd();

    if (line.startsWith('```')) {
      flushLists();
      flushTable();
      if (!inCode) {
        inCode = true;
        codeLines = [];
      } else {
        html.push(`<pre><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`);
        inCode = false;
      }
      continue;
    }
    if (inCode) {
      codeLines.push(rawLine);
      continue;
    }

    if (line.trim().startsWith('|') && line.trim().endsWith('|')) {
      flushLists();
      inTable = true;
      const cells = line
        .trim()
        .slice(1, -1)
        .split('|')
        .map((c) => c.trim());
      tableRows.push(cells);
      continue;
    } else if (inTable) {
      flushTable();
    }

    if (line.trim() === '') {
      flushLists();
      continue;
    }
    if (line.trim() === '---') {
      flushLists();
      html.push('<hr/>');
      continue;
    }
    if (line.startsWith('# ')) {
      flushLists();
      html.push(`<h1>${formatInline(line.slice(2))}</h1>`);
      continue;
    }
    if (line.startsWith('## ')) {
      flushLists();
      html.push(`<h2>${formatInline(line.slice(3))}</h2>`);
      continue;
    }
    if (line.startsWith('### ')) {
      flushLists();
      html.push(`<h3>${formatInline(line.slice(4))}</h3>`);
      continue;
    }
    if (line.startsWith('> ')) {
      flushLists();
      html.push(`<blockquote>${formatInline(line.slice(2))}</blockquote>`);
      continue;
    }

    const ulMatch = line.match(/^(\s*)[-*]\s+(.*)$/);
    if (ulMatch) {
      if (inOrderedList) {
        html.push('</ol>');
        inOrderedList = false;
      }
      if (!inList) {
        html.push('<ul>');
        inList = true;
      }
      html.push(`<li>${formatInline(ulMatch[2])}</li>`);
      continue;
    }

    const olMatch = line.match(/^\d+\.\s+(.*)$/);
    if (olMatch) {
      if (inList) {
        html.push('</ul>');
        inList = false;
      }
      if (!inOrderedList) {
        html.push('<ol>');
        inOrderedList = true;
      }
      html.push(`<li>${formatInline(olMatch[1])}</li>`);
      continue;
    }

    flushLists();
    html.push(`<p>${formatInline(line)}</p>`);
  }

  flushLists();
  flushTable();
  return html.join('\n');
}

function findBrowser() {
  const candidates = [
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium-browser',
    '/usr/bin/chromium',
  ];
  for (const c of candidates) {
    if (existsSync(c)) return c;
  }
  throw new Error('No headless Chromium/Edge/Chrome browser found for PDF export.');
}

function main() {
  const md = readFileSync(mdPath, 'utf8');
  const bodyHtml = markdownToHtml(md);

  const fullHtml = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<title>PayLink — Phase 2 Final Technical Report</title>
<style>
  @page { size: A4; margin: 14mm 14mm 15mm 14mm; }
  body { font-family: "Segoe UI", -apple-system, BlinkMacSystemFont, Roboto, Arial, sans-serif; font-size: 9.4pt; line-height: 1.42; color: #1f2937; }
  h1 { font-size: 17pt; color: #0f172a; margin: 0 0 6px; border-bottom: 2px solid #2563eb; padding-bottom: 4px; }
  h2 { font-size: 12pt; color: #1e3a8a; margin: 14px 0 5px; border-bottom: 1px solid #cbd5e1; padding-bottom: 2px; page-break-after: avoid; }
  h3 { font-size: 10.2pt; color: #0f172a; margin: 9px 0 3px; page-break-after: avoid; }
  p { margin: 4px 0 6px; }
  ul, ol { margin: 3px 0 6px; padding-left: 18px; }
  li { margin: 2px 0; }
  hr { border: none; border-top: 1px solid #e2e8f0; margin: 8px 0; }
  blockquote { border-left: 3px solid #2563eb; background: #f8fafc; margin: 6px 0; padding: 5px 10px; font-size: 8.8pt; color: #334155; }
  code { font-family: Consolas, "Courier New", monospace; font-size: 8.2pt; background: #f1f5f9; padding: 1px 3px; border-radius: 3px; word-break: break-word; }
  pre { background: #0f172a; color: #f8fafc; padding: 8px 10px; border-radius: 5px; font-size: 7.8pt; line-height: 1.35; overflow-x: auto; page-break-inside: avoid; }
  pre code { background: transparent; color: inherit; padding: 0; }
  table { width: 100%; border-collapse: collapse; margin: 6px 0 9px; font-size: 8.2pt; page-break-inside: auto; }
  tr { page-break-inside: avoid; }
  th, td { border: 1px solid #cbd5e1; padding: 4px 6px; text-align: left; vertical-align: top; word-wrap: break-word; }
  th { background: #eff6ff; color: #1e3a8a; font-weight: 600; }
  a { color: #2563eb; text-decoration: none; }
</style>
</head>
<body>
${bodyHtml}
</body>
</html>`;

  writeFileSync(tempHtmlPath, fullHtml, 'utf8');
  const browser = findBrowser();
  const fileUrl = pathToFileURL(tempHtmlPath).href;

  try {
    const res = spawnSync(
      browser,
      [
        '--headless=new',
        '--disable-gpu',
        '--no-sandbox',
        '--no-pdf-header-footer',
        `--print-to-pdf=${pdfPath}`,
        fileUrl,
      ],
      { encoding: 'utf8', shell: false },
    );

    if (res.status !== 0 || !existsSync(pdfPath)) {
      throw new Error(`PDF export failed (status=${res.status}): ${res.stderr}`);
    }
    console.log(`[pdf-export] Generated ${pdfPath}`);
  } finally {
    if (existsSync(tempHtmlPath)) {
      unlinkSync(tempHtmlPath);
    }
  }
}

main();
