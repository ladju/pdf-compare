import * as pdfjsLib from './vendor/pdfjs/pdf.min.mjs';
import * as pdfjsWorker from './vendor/pdfjs/pdf.worker.min.mjs';
import { SAMPLE_A, SAMPLE_B } from './samples/samples.js';

globalThis.pdfjsWorker = pdfjsWorker;
pdfjsLib.GlobalWorkerOptions.workerSrc = new URL('./vendor/pdfjs/pdf.worker.min.mjs', import.meta.url).href;

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch((err) => {
      console.warn('Service worker registration failed:', err);
    });
  });
}

const state = {
  fileA: null, // { name, size, doc, pagesText: string[][] }
  fileB: null,
  pageDiffs: [], // Array of per-page diff objects
  mode: 'visual',
  changesOnly: false,
  searchQuery: '',
  changeElements: [],
  activeChangeIdx: -1,
  visualLayout: 'three-up',
  visualScale: 2.5,
  visualThreshold: 25,
  visualOpacity: 35,
  visualCanvases: new Map(), // pageNum -> { canvasA, canvasB, diffCanvas }
};

// DOM Elements
const dropzoneA = document.getElementById('dropzone-a');
const dropzoneB = document.getElementById('dropzone-b');
const fileInputA = document.getElementById('file-input-a');
const fileInputB = document.getElementById('file-input-b');
const dropzoneAEmpty = document.getElementById('dropzone-a-empty');
const dropzoneBEmpty = document.getElementById('dropzone-b-empty');
const dropzoneALoaded = document.getElementById('dropzone-a-loaded');
const dropzoneBLoaded = document.getElementById('dropzone-b-loaded');
const fileAName = document.getElementById('file-a-name');
const fileBName = document.getElementById('file-b-name');
const fileAInfo = document.getElementById('file-a-info');
const fileBInfo = document.getElementById('file-b-info');
const clearABtn = document.getElementById('clear-a-btn');
const clearBBtn = document.getElementById('clear-b-btn');
const swapBtn = document.getElementById('swap-btn');
const loadSamplesBtn = document.getElementById('load-samples-btn');
const resetBtn = document.getElementById('reset-btn');
const exportReportBtn = document.getElementById('export-report-btn');
const themeToggleBtn = document.getElementById('theme-toggle-btn');
const themeIconSun = document.getElementById('theme-icon-sun');
const themeIconMoon = document.getElementById('theme-icon-moon');

const statusBanner = document.getElementById('status-banner');
const statusText = document.getElementById('status-text');
const errorBanner = document.getElementById('error-banner');
const emptyHint = document.getElementById('empty-hint');
const resultsSection = document.getElementById('results-section');
const diffContainer = document.getElementById('diff-container');

const statPages = document.getElementById('stat-pages');
const statChangedPages = document.getElementById('stat-changed-pages');
const statAdded = document.getElementById('stat-added');
const statRemoved = document.getElementById('stat-removed');
const prevChangeBtn = document.getElementById('prev-change-btn');
const nextChangeBtn = document.getElementById('next-change-btn');
const changeCounter = document.getElementById('change-counter');

const tabButtons = document.querySelectorAll('.tab-btn');
const changesOnlyToggle = document.getElementById('changes-only-toggle');
const searchInput = document.getElementById('search-input');

const visualControls = document.getElementById('visual-controls');
const visualLayoutSelect = document.getElementById('visual-layout-select');
const visualScaleSelect = document.getElementById('visual-scale-select');
const visualThreshold = document.getElementById('visual-threshold');
const visualThresholdVal = document.getElementById('visual-threshold-val');
const visualOpacity = document.getElementById('visual-opacity');
const visualOpacityVal = document.getElementById('visual-opacity-val');

const inspectorModal = document.getElementById('inspector-modal');
const inspectorTitle = document.getElementById('inspector-title');
const inspPrevPageBtn = document.getElementById('insp-prev-page');
const inspNextPageBtn = document.getElementById('insp-next-page');
const inspectorStage = document.getElementById('inspector-stage');
const inspectorCanvasWrap = document.getElementById('inspector-canvas-wrap');
const inspectorCanvas = document.getElementById('inspector-canvas');
const inspectorBlinkBadge = document.getElementById('inspector-blink-badge');
const inspModeButtons = document.querySelectorAll('.insp-mode-btn');
const inspZoomLabel = document.getElementById('insp-zoom-label');
const inspZoomInBtn = document.getElementById('insp-zoom-in');
const inspZoomOutBtn = document.getElementById('insp-zoom-out');
const inspZoomFitBtn = document.getElementById('insp-zoom-fit');
const inspZoom200Btn = document.getElementById('insp-zoom-200');
const inspZoom350Btn = document.getElementById('insp-zoom-350');
const inspCloseBtn = document.getElementById('insp-close-btn');

// Theme
function initTheme() {
  const saved = localStorage.getItem('pdf-diff-theme');
  const theme = saved || 'light';
  applyTheme(theme);
}

function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  themeIconSun.hidden = theme !== 'dark';
  themeIconMoon.hidden = theme === 'dark';
  localStorage.setItem('pdf-diff-theme', theme);
}

themeToggleBtn.addEventListener('click', () => {
  const current = document.documentElement.getAttribute('data-theme');
  applyTheme(current === 'dark' ? 'light' : 'dark');
});

initTheme();

// Helpers
function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function showError(msg) {
  errorBanner.textContent = msg;
  errorBanner.hidden = false;
}

function clearError() {
  errorBanner.hidden = true;
  errorBanner.textContent = '';
}

function setStatus(msg) {
  if (msg) {
    statusText.textContent = msg;
    statusBanner.hidden = false;
  } else {
    statusBanner.hidden = true;
  }
}

function escapeHtml(str) {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const PDFJS_ASSET_BASE = new URL('./vendor/pdfjs/', import.meta.url).href;

/**
 * Extract structured text lines from a PDF.js page (including form fields and FreeText annotations)
 * by grouping items on similar Y baselines.
 */
async function extractPageLines(page) {
  const [content, annotations] = await Promise.all([
    page.getTextContent(),
    page.getAnnotations().catch(() => []),
  ]);

  const items = content.items
    .filter((item) => item.str && item.str.trim().length > 0)
    .map((item) => ({
      str: item.str,
      width: item.width || 0,
      transform: item.transform,
    }));

  for (const annot of annotations) {
    let rawText = '';
    if (annot.subtype === 'Widget' && annot.fieldType === 'Tx' && typeof annot.fieldValue === 'string') {
      rawText = annot.fieldValue;
    } else if (annot.subtype === 'FreeText' && typeof annot.contentsObj?.str === 'string') {
      rawText = annot.contentsObj.str;
    }
    if (rawText && rawText.trim()) {
      const x = Array.isArray(annot.rect) ? annot.rect[0] : 0;
      const topY = Array.isArray(annot.rect) ? annot.rect[3] : 0;
      const annotLines = rawText.split(/\r\n?|\n/).filter((l) => l.trim().length > 0);
      annotLines.forEach((lineStr, idx) => {
        items.push({
          str: lineStr.trim(),
          width: lineStr.length * 6,
          transform: [1, 0, 0, 1, x, topY - idx * 12],
        });
      });
    }
  }

  if (items.length === 0) return [];

  // Sort top-to-bottom (PDF Y grows upward, so higher Y first), then left-to-right
  items.sort((a, b) => {
    const yDiff = b.transform[5] - a.transform[5];
    if (Math.abs(yDiff) > 3.5) return yDiff;
    return a.transform[4] - b.transform[4];
  });

  const lines = [];
  let currentLine = [];
  let currentY = null;

  for (const item of items) {
    const y = item.transform[5];
    if (currentY === null || Math.abs(y - currentY) <= 3.5) {
      currentLine.push(item);
      if (currentY === null) currentY = y;
    } else {
      lines.push(joinLineItems(currentLine));
      currentLine = [item];
      currentY = y;
    }
  }
  if (currentLine.length > 0) {
    lines.push(joinLineItems(currentLine));
  }
  return lines;
}

function joinLineItems(items) {
  items.sort((a, b) => a.transform[4] - b.transform[4]);
  let result = '';
  let prevEnd = null;
  for (const item of items) {
    const x = item.transform[4];
    if (prevEnd !== null && x - prevEnd > 2.5 && !result.endsWith(' ') && !item.str.startsWith(' ')) {
      result += ' ';
    }
    result += item.str;
    prevEnd = x + (item.width || 0);
  }
  return result.trim();
}

async function loadPdfFromBuffer(buffer, name, size) {
  const loadingTask = pdfjsLib.getDocument({
    data: buffer,
    isEvalSupported: false,
    cMapUrl: `${PDFJS_ASSET_BASE}cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${PDFJS_ASSET_BASE}standard_fonts/`,
    wasmUrl: `${PDFJS_ASSET_BASE}wasm/`,
    iccUrl: `${PDFJS_ASSET_BASE}iccs/`,
  });
  const doc = await loadingTask.promise;
  const pagesText = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const lines = await extractPageLines(page);
    pagesText.push(lines);
  }
  return { name, size, doc, pagesText };
}

function updateDropzoneUI(side) {
  const file = side === 'a' ? state.fileA : state.fileB;
  const dz = side === 'a' ? dropzoneA : dropzoneB;
  const emptyEl = side === 'a' ? dropzoneAEmpty : dropzoneBEmpty;
  const loadedEl = side === 'a' ? dropzoneALoaded : dropzoneBLoaded;
  const nameEl = side === 'a' ? fileAName : fileBName;
  const infoEl = side === 'a' ? fileAInfo : fileBInfo;

  if (file) {
    dz.classList.add('has-file');
    emptyEl.hidden = true;
    loadedEl.hidden = false;
    nameEl.textContent = file.name;
    infoEl.textContent = `${file.doc.numPages} page${file.doc.numPages === 1 ? '' : 's'} · ${formatBytes(file.size)}`;
  } else {
    dz.classList.remove('has-file');
    emptyEl.hidden = false;
    loadedEl.hidden = true;
    nameEl.textContent = '';
    infoEl.textContent = '';
  }
  resetBtn.disabled = !state.fileA && !state.fileB;
}

async function handleFileSelect(side, fileObj) {
  if (!fileObj) return;
  clearError();
  if (fileObj.type && fileObj.type !== 'application/pdf' && !fileObj.name.toLowerCase().endsWith('.pdf')) {
    showError(`"${fileObj.name}" does not appear to be a PDF file.`);
    return;
  }

  try {
    setStatus(`Reading ${fileObj.name}...`);
    const buffer = await fileObj.arrayBuffer();
    const parsed = await loadPdfFromBuffer(buffer, fileObj.name, fileObj.size);
    if (side === 'a') state.fileA = parsed;
    else state.fileB = parsed;
    updateDropzoneUI(side);

    if (state.fileA && state.fileB) {
      await runComparison();
    } else {
      setStatus(null);
    }
  } catch (err) {
    console.error(err);
    setStatus(null);
    showError(`Failed to parse "${fileObj.name}": ${err.message}`);
  }
}

function setupDropzone(dz, input, side) {
  dz.addEventListener('click', (e) => {
    if (e.target.closest('.btn-clear')) return;
    if ((side === 'a' && state.fileA) || (side === 'b' && state.fileB)) return;
    input.click();
  });

  dz.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      input.click();
    }
  });

  input.addEventListener('change', () => {
    if (input.files && input.files[0]) {
      handleFileSelect(side, input.files[0]);
      input.value = '';
    }
  });

  dz.addEventListener('dragover', (e) => {
    e.preventDefault();
    dz.classList.add('drag-over');
  });

  dz.addEventListener('dragleave', () => {
    dz.classList.remove('drag-over');
  });

  dz.addEventListener('drop', (e) => {
    e.preventDefault();
    dz.classList.remove('drag-over');
    const file = e.dataTransfer?.files?.[0];
    if (file) handleFileSelect(side, file);
  });
}

setupDropzone(dropzoneA, fileInputA, 'a');
setupDropzone(dropzoneB, fileInputB, 'b');

clearABtn.addEventListener('click', (e) => {
  e.stopPropagation();
  state.fileA = null;
  updateDropzoneUI('a');
  resetResults();
});

clearBBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  state.fileB = null;
  updateDropzoneUI('b');
  resetResults();
});

resetBtn.addEventListener('click', () => {
  state.fileA = null;
  state.fileB = null;
  state.visualCanvases.clear();
  updateDropzoneUI('a');
  updateDropzoneUI('b');
  clearError();
  setStatus(null);
  resetResults();
});

swapBtn.addEventListener('click', async () => {
  const temp = state.fileA;
  state.fileA = state.fileB;
  state.fileB = temp;
  updateDropzoneUI('a');
  updateDropzoneUI('b');
  if (state.fileA && state.fileB) {
    await runComparison();
  }
});

function base64ToUint8Array(base64) {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

loadSamplesBtn.addEventListener('click', async () => {
  clearError();
  try {
    setStatus('Loading sample PDFs...');
    const bufA = base64ToUint8Array(SAMPLE_A.base64);
    const bufB = base64ToUint8Array(SAMPLE_B.base64);
    state.fileA = await loadPdfFromBuffer(bufA, SAMPLE_A.name, bufA.byteLength);
    state.fileB = await loadPdfFromBuffer(bufB, SAMPLE_B.name, bufB.byteLength);
    updateDropzoneUI('a');
    updateDropzoneUI('b');
    await runComparison();
  } catch (err) {
    console.error(err);
    setStatus(null);
    showError(`Failed to load samples: ${err.message}`);
  }
});

function resetResults() {
  state.pageDiffs = [];
  resultsSection.hidden = true;
  emptyHint.hidden = false;
  exportReportBtn.disabled = true;
  diffContainer.innerHTML = '';
}

/**
 * Compute line-by-line + paired word-level diff for each page.
 */
function computePageDiff(linesA, linesB, pageNum, existsA, existsB) {
  const textA = linesA.join('\n') + (linesA.length ? '\n' : '');
  const textB = linesB.join('\n') + (linesB.length ? '\n' : '');

  const rawParts = window.Diff.diffLines(textA, textB);
  const rows = []; // { type: 'equal' | 'removed' | 'added' | 'modified', left, right, leftNum, rightNum, leftHtml, rightHtml }

  let numA = 1;
  let numB = 1;
  let addedCount = 0;
  let removedCount = 0;

  for (let i = 0; i < rawParts.length; i++) {
    const part = rawParts[i];
    const partLines = part.value.replace(/\n$/, '').split('\n');
    if (part.value === '') continue;

    // Pair consecutive removed + added blocks for side-by-side & word-level diffing
    if (part.removed && i + 1 < rawParts.length && rawParts[i + 1].added) {
      const nextPart = rawParts[i + 1];
      const remLines = partLines;
      const addLines = nextPart.value.replace(/\n$/, '').split('\n');
      const maxLen = Math.max(remLines.length, addLines.length);

      for (let j = 0; j < maxLen; j++) {
        const l = remLines[j];
        const r = addLines[j];
        if (l !== undefined && r !== undefined) {
          const { leftHtml, rightHtml } = computeWordDiffHtml(l, r);
          rows.push({
            type: 'modified',
            left: l,
            right: r,
            leftNum: numA++,
            rightNum: numB++,
            leftHtml,
            rightHtml,
          });
          removedCount++;
          addedCount++;
        } else if (l !== undefined) {
          rows.push({
            type: 'removed',
            left: l,
            right: null,
            leftNum: numA++,
            rightNum: null,
            leftHtml: escapeHtml(l),
            rightHtml: '',
          });
          removedCount++;
        } else if (r !== undefined) {
          rows.push({
            type: 'added',
            left: null,
            right: r,
            leftNum: null,
            rightNum: numB++,
            leftHtml: '',
            rightHtml: escapeHtml(r),
          });
          addedCount++;
        }
      }
      i++; // skip paired added block
    } else if (part.removed) {
      for (const l of partLines) {
        rows.push({
          type: 'removed',
          left: l,
          right: null,
          leftNum: numA++,
          rightNum: null,
          leftHtml: escapeHtml(l),
          rightHtml: '',
        });
        removedCount++;
      }
    } else if (part.added) {
      for (const r of partLines) {
        rows.push({
          type: 'added',
          left: null,
          right: r,
          leftNum: null,
          rightNum: numB++,
          leftHtml: '',
          rightHtml: escapeHtml(r),
        });
        addedCount++;
      }
    } else {
      for (const line of partLines) {
        const escaped = escapeHtml(line);
        rows.push({
          type: 'equal',
          left: line,
          right: line,
          leftNum: numA++,
          rightNum: numB++,
          leftHtml: escaped,
          rightHtml: escaped,
        });
      }
    }
  }

  let status = 'identical';
  if (!existsA && existsB) status = 'added';
  else if (existsA && !existsB) status = 'removed';
  else if (addedCount > 0 || removedCount > 0) status = 'modified';

  return {
    pageNum,
    existsA,
    existsB,
    status,
    rows,
    addedCount,
    removedCount,
    pixelDiffPct: null,
  };
}

function computeWordDiffHtml(lineA, lineB) {
  const parts = window.Diff.diffWordsWithSpace(lineA, lineB);
  let leftHtml = '';
  let rightHtml = '';
  for (const p of parts) {
    const safe = escapeHtml(p.value);
    if (p.removed) {
      leftHtml += `<span class="word-removed">${safe}</span>`;
    } else if (p.added) {
      rightHtml += `<span class="word-added">${safe}</span>`;
    } else {
      leftHtml += safe;
      rightHtml += safe;
    }
  }
  return { leftHtml, rightHtml };
}

async function runComparison() {
  setStatus('Comparing PDF documents...');
  clearError();
  emptyHint.hidden = true;

  const maxPages = Math.max(state.fileA.doc.numPages, state.fileB.doc.numPages);
  const pageDiffs = [];
  let totalAdded = 0;
  let totalRemoved = 0;
  let changedPages = 0;

  for (let p = 1; p <= maxPages; p++) {
    const existsA = p <= state.fileA.doc.numPages;
    const existsB = p <= state.fileB.doc.numPages;
    const linesA = existsA ? state.fileA.pagesText[p - 1] : [];
    const linesB = existsB ? state.fileB.pagesText[p - 1] : [];
    const diff = computePageDiff(linesA, linesB, p, existsA, existsB);
    pageDiffs.push(diff);
    totalAdded += diff.addedCount;
    totalRemoved += diff.removedCount;
    if (diff.status !== 'identical') changedPages++;
  }

  state.pageDiffs = pageDiffs;
  statPages.textContent = String(maxPages);
  statChangedPages.textContent = String(changedPages);
  statAdded.textContent = `+${totalAdded}`;
  statRemoved.textContent = `-${totalRemoved}`;

  resultsSection.hidden = false;
  exportReportBtn.disabled = false;
  setStatus(null);

  await renderDiffView();
}

async function renderDiffView() {
  diffContainer.innerHTML = '';
  state.changeElements = [];
  state.activeChangeIdx = -1;

  const query = state.searchQuery.trim().toLowerCase();
  const filteredPages = state.pageDiffs.filter((pd) => {
    if (state.changesOnly && pd.status === 'identical') return false;
    return true;
  });

  if (filteredPages.length === 0) {
    diffContainer.innerHTML = '<div class="page-card no-changes-msg">No pages match the current filter.</div>';
    updateChangeCounter();
    return;
  }

  for (const pd of filteredPages) {
    const card = document.createElement('article');
    card.className = 'page-card';
    card.dataset.page = String(pd.pageNum);

    const statusLabel =
      pd.status === 'identical'
        ? 'No text changes'
        : pd.status === 'added'
          ? 'Page added in B'
          : pd.status === 'removed'
            ? 'Page removed in B'
            : 'Modified';

    const header = document.createElement('div');
    header.className = 'page-card-header';
    header.innerHTML = `
      <div class="page-title">
        <span>Page ${pd.pageNum}</span>
        <span class="page-status-badge status-${pd.status}">${statusLabel}</span>
      </div>
      <div class="page-metrics">
        <span>+${pd.addedCount} lines</span>
        <span>-${pd.removedCount} lines</span>
        <span id="pixel-metric-${pd.pageNum}" class="pixel-metric" ${state.mode !== 'visual' ? 'hidden' : ''}></span>
      </div>
    `;
    card.appendChild(header);

    if (state.mode === 'side-by-side') {
      renderSideBySidePage(card, pd, query);
    } else if (state.mode === 'unified') {
      renderUnifiedPage(card, pd, query);
    } else if (state.mode === 'visual') {
      await renderVisualPage(card, pd);
    }

    diffContainer.appendChild(card);
  }

  state.changeElements = Array.from(diffContainer.querySelectorAll('[data-is-change="true"]'));
  updateChangeCounter();
}

function rowMatchesQuery(row, query) {
  if (!query) return true;
  const l = (row.left || '').toLowerCase();
  const r = (row.right || '').toLowerCase();
  return l.includes(query) || r.includes(query);
}

function renderSideBySidePage(card, pd, query) {
  const grid = document.createElement('div');
  grid.className = 'sbs-grid';

  const leftCol = document.createElement('div');
  leftCol.className = 'sbs-col sbs-col-left';
  leftCol.innerHTML = `<div class="sbs-col-header">${escapeHtml(state.fileA.name)} (Original)</div>`;

  const rightCol = document.createElement('div');
  rightCol.className = 'sbs-col';
  rightCol.innerHTML = `<div class="sbs-col-header">${escapeHtml(state.fileB.name)} (Modified)</div>`;

  let renderedCount = 0;
  for (const row of pd.rows) {
    if (!rowMatchesQuery(row, query)) continue;
    renderedCount++;

    const isChange = row.type !== 'equal';

    // Left line
    const leftLine = document.createElement('div');
    leftLine.className = 'diff-line';
    if (row.type === 'removed' || row.type === 'modified') {
      leftLine.classList.add('line-removed');
      if (isChange) leftLine.dataset.isChange = 'true';
    } else if (row.type === 'added') {
      leftLine.classList.add('line-empty');
    }
    leftLine.innerHTML = `
      <span class="line-num">${row.leftNum ?? ''}</span>
      <span class="line-marker">${row.type === 'removed' || row.type === 'modified' ? '-' : ''}</span>
      <span class="line-text">${row.leftHtml || '&nbsp;'}</span>
    `;
    leftCol.appendChild(leftLine);

    // Right line
    const rightLine = document.createElement('div');
    rightLine.className = 'diff-line';
    if (row.type === 'added' || row.type === 'modified') {
      rightLine.classList.add('line-added');
      if (row.type === 'added') rightLine.dataset.isChange = 'true';
    } else if (row.type === 'removed') {
      rightLine.classList.add('line-empty');
    }
    rightLine.innerHTML = `
      <span class="line-num">${row.rightNum ?? ''}</span>
      <span class="line-marker">${row.type === 'added' || row.type === 'modified' ? '+' : ''}</span>
      <span class="line-text">${row.rightHtml || '&nbsp;'}</span>
    `;
    rightCol.appendChild(rightLine);
  }

  if (renderedCount === 0) {
    const empty = document.createElement('div');
    empty.className = 'no-changes-msg';
    empty.textContent = query ? 'No lines match your search on this page.' : 'No text extracted on this page.';
    card.appendChild(empty);
    return;
  }

  grid.appendChild(leftCol);
  grid.appendChild(rightCol);
  card.appendChild(grid);
}

function renderUnifiedPage(card, pd, query) {
  const list = document.createElement('div');
  list.className = 'unified-list';

  let renderedCount = 0;
  for (const row of pd.rows) {
    if (!rowMatchesQuery(row, query)) continue;
    renderedCount++;

    if (row.type === 'equal') {
      const el = document.createElement('div');
      el.className = 'diff-line';
      el.innerHTML = `
        <span class="line-num">${row.leftNum}</span>
        <span class="line-num">${row.rightNum}</span>
        <span class="line-marker"></span>
        <span class="line-text">${row.leftHtml}</span>
      `;
      list.appendChild(el);
    } else if (row.type === 'removed') {
      const el = document.createElement('div');
      el.className = 'diff-line line-removed';
      el.dataset.isChange = 'true';
      el.innerHTML = `
        <span class="line-num">${row.leftNum}</span>
        <span class="line-num"></span>
        <span class="line-marker">-</span>
        <span class="line-text">${row.leftHtml}</span>
      `;
      list.appendChild(el);
    } else if (row.type === 'added') {
      const el = document.createElement('div');
      el.className = 'diff-line line-added';
      el.dataset.isChange = 'true';
      el.innerHTML = `
        <span class="line-num"></span>
        <span class="line-num">${row.rightNum}</span>
        <span class="line-marker">+</span>
        <span class="line-text">${row.rightHtml}</span>
      `;
      list.appendChild(el);
    } else if (row.type === 'modified') {
      const remEl = document.createElement('div');
      remEl.className = 'diff-line line-removed';
      remEl.dataset.isChange = 'true';
      remEl.innerHTML = `
        <span class="line-num">${row.leftNum}</span>
        <span class="line-num"></span>
        <span class="line-marker">-</span>
        <span class="line-text">${row.leftHtml}</span>
      `;
      list.appendChild(remEl);

      const addEl = document.createElement('div');
      addEl.className = 'diff-line line-added';
      addEl.innerHTML = `
        <span class="line-num"></span>
        <span class="line-num">${row.rightNum}</span>
        <span class="line-marker">+</span>
        <span class="line-text">${row.rightHtml}</span>
      `;
      list.appendChild(addEl);
    }
  }

  if (renderedCount === 0) {
    const empty = document.createElement('div');
    empty.className = 'no-changes-msg';
    empty.textContent = query ? 'No lines match your search on this page.' : 'No text extracted on this page.';
    card.appendChild(empty);
    return;
  }

  card.appendChild(list);
}

async function renderPageToCanvas(doc, pageNum, scale = 1.5) {
  const page = await doc.getPage(pageNum);
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.floor(viewport.width);
  canvas.height = Math.floor(viewport.height);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport }).promise;
  return canvas;
}

async function renderVisualPage(card, pd) {
  const grid = document.createElement('div');
  grid.className = `visual-grid ${state.visualLayout === 'overlay' ? 'overlay-only' : ''}`;

  const scale = state.visualScale;
  const canvasA = pd.existsA ? await renderPageToCanvas(state.fileA.doc, pd.pageNum, scale) : null;
  const canvasB = pd.existsB ? await renderPageToCanvas(state.fileB.doc, pd.pageNum, scale) : null;

  const width = Math.max(canvasA?.width || 0, canvasB?.width || 0) || 600;
  const height = Math.max(canvasA?.height || 0, canvasB?.height || 0) || 800;

  const diffCanvas = document.createElement('canvas');
  diffCanvas.width = width;
  diffCanvas.height = height;
  const diffCtx = diffCanvas.getContext('2d');

  const dataA = canvasA ? canvasA.getContext('2d').getImageData(0, 0, canvasA.width, canvasA.height) : null;
  const dataB = canvasB ? canvasB.getContext('2d').getImageData(0, 0, canvasB.width, canvasB.height) : null;

  const out = diffCtx.createImageData(width, height);
  const threshold = state.visualThreshold;
  const baseAlpha = state.visualOpacity / 100;
  let changedPixels = 0;
  const totalPixels = width * height;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      const inA = dataA && x < dataA.width && y < dataA.height;
      const inB = dataB && x < dataB.width && y < dataB.height;

      const idxA = inA ? (y * dataA.width + x) * 4 : -1;
      const idxB = inB ? (y * dataB.width + x) * 4 : -1;

      const rA = inA ? dataA.data[idxA] : 255;
      const gA = inA ? dataA.data[idxA + 1] : 255;
      const bA = inA ? dataA.data[idxA + 2] : 255;

      const rB = inB ? dataB.data[idxB] : 255;
      const gB = inB ? dataB.data[idxB + 1] : 255;
      const bB = inB ? dataB.data[idxB + 2] : 255;

      const delta = Math.abs(rA - rB) + Math.abs(gA - gB) + Math.abs(bA - bB);
      if (delta > threshold * 3) {
        changedPixels++;
        // Highlight changed pixels in vivid rose/magenta
        out.data[idx] = 225;
        out.data[idx + 1] = 29;
        out.data[idx + 2] = 72;
        out.data[idx + 3] = 235;
      } else {
        // Dimmed grayscale context from Modified (or Original)
        const lum = Math.round(0.299 * rB + 0.587 * gB + 0.114 * bB);
        const faded = Math.round(255 - (255 - lum) * baseAlpha);
        out.data[idx] = faded;
        out.data[idx + 1] = faded;
        out.data[idx + 2] = faded;
        out.data[idx + 3] = 255;
      }
    }
  }

  diffCtx.putImageData(out, 0, 0);
  const pct = ((changedPixels / totalPixels) * 100).toFixed(2);
  pd.pixelDiffPct = pct;

  state.visualCanvases.set(pd.pageNum, { canvasA, canvasB, diffCanvas });

  const metricEl = card.querySelector(`#pixel-metric-${pd.pageNum}`);
  if (metricEl) {
    metricEl.textContent = `${pct}% pixels changed`;
    metricEl.hidden = false;
  }

  if (state.visualLayout === 'three-up') {
    const paneA = document.createElement('div');
    paneA.className = 'canvas-pane';
    paneA.innerHTML = `<div class="canvas-label"><span>Original (A)</span></div>`;
    const frameA = document.createElement('div');
    frameA.className = 'canvas-frame';
    frameA.title = 'Click to zoom & pan';
    if (canvasA) {
      frameA.appendChild(canvasA);
      frameA.addEventListener('click', () => openInspector(pd.pageNum, 'a'));
    } else {
      frameA.innerHTML = '<div class="no-changes-msg">No page</div>';
    }
    paneA.appendChild(frameA);
    grid.appendChild(paneA);
  }

  const paneDiff = document.createElement('div');
  paneDiff.className = 'canvas-pane';
  paneDiff.innerHTML = `<div class="canvas-label"><span>Visual Diff Overlay</span><span>${pct}% diff</span></div>`;
  const frameDiff = document.createElement('div');
  frameDiff.className = 'canvas-frame';
  frameDiff.title = 'Click to zoom & pan';
  frameDiff.appendChild(diffCanvas);
  frameDiff.addEventListener('click', () => openInspector(pd.pageNum, 'diff'));
  paneDiff.appendChild(frameDiff);
  grid.appendChild(paneDiff);

  if (state.visualLayout === 'three-up') {
    const paneB = document.createElement('div');
    paneB.className = 'canvas-pane';
    paneB.innerHTML = `<div class="canvas-label"><span>Modified (B)</span></div>`;
    const frameB = document.createElement('div');
    frameB.className = 'canvas-frame';
    frameB.title = 'Click to zoom & pan';
    if (canvasB) {
      frameB.appendChild(canvasB);
      frameB.addEventListener('click', () => openInspector(pd.pageNum, 'b'));
    } else {
      frameB.innerHTML = '<div class="no-changes-msg">No page</div>';
    }
    paneB.appendChild(frameB);
    grid.appendChild(paneB);
  }

  card.appendChild(grid);
}

// Change navigation
function updateChangeCounter() {
  const total = state.changeElements.length;
  const current = state.activeChangeIdx >= 0 ? state.activeChangeIdx + 1 : 0;
  changeCounter.textContent = `${current} / ${total}`;
  prevChangeBtn.disabled = total === 0;
  nextChangeBtn.disabled = total === 0;
}

function jumpToChange(delta) {
  const total = state.changeElements.length;
  if (total === 0) return;

  if (state.activeChangeIdx >= 0 && state.changeElements[state.activeChangeIdx]) {
    state.changeElements[state.activeChangeIdx].classList.remove('active-change');
  }

  if (state.activeChangeIdx === -1) {
    state.activeChangeIdx = delta > 0 ? 0 : total - 1;
  } else {
    state.activeChangeIdx = (state.activeChangeIdx + delta + total) % total;
  }

  const target = state.changeElements[state.activeChangeIdx];
  target.classList.add('active-change');
  target.scrollIntoView({ behavior: 'smooth', block: 'center' });
  updateChangeCounter();
}

prevChangeBtn.addEventListener('click', () => jumpToChange(-1));
nextChangeBtn.addEventListener('click', () => jumpToChange(1));

// View Mode Tabs
tabButtons.forEach((btn) => {
  btn.addEventListener('click', async () => {
    const mode = btn.dataset.mode;
    if (mode === state.mode) return;
    state.mode = mode;
    tabButtons.forEach((b) => {
      const active = b.dataset.mode === mode;
      b.classList.toggle('active', active);
      b.setAttribute('aria-selected', String(active));
    });
    visualControls.hidden = mode !== 'visual';
    if (state.fileA && state.fileB) {
      await renderDiffView();
    }
  });
});

changesOnlyToggle.addEventListener('change', async () => {
  state.changesOnly = changesOnlyToggle.checked;
  if (state.fileA && state.fileB) await renderDiffView();
});

searchInput.addEventListener('input', async () => {
  state.searchQuery = searchInput.value;
  if (state.fileA && state.fileB) await renderDiffView();
});

visualLayoutSelect.addEventListener('change', async () => {
  state.visualLayout = visualLayoutSelect.value;
  if (state.mode === 'visual' && state.fileA && state.fileB) await renderDiffView();
});

visualScaleSelect.addEventListener('change', async () => {
  state.visualScale = Number(visualScaleSelect.value);
  if (state.mode === 'visual' && state.fileA && state.fileB) await renderDiffView();
});

// Full-Screen Visual Zoom Inspector
const insp = {
  open: false,
  pageNum: 1,
  layer: 'diff', // 'a' | 'diff' | 'b' | 'blink'
  zoom: 1,
  panX: 0,
  panY: 0,
  dragging: false,
  startX: 0,
  startY: 0,
  blinkTimer: null,
  blinkSide: 'a',
};

function updateInspectorTransform() {
  inspectorCanvasWrap.style.transform = `translate(${insp.panX}px, ${insp.panY}px) scale(${insp.zoom})`;
  inspZoomLabel.textContent = `${Math.round(insp.zoom * 100)}%`;
}

function drawInspectorLayer() {
  const entry = state.visualCanvases.get(insp.pageNum);
  if (!entry) return;

  let src = entry.diffCanvas;
  if (insp.layer === 'a') src = entry.canvasA || entry.diffCanvas;
  else if (insp.layer === 'b') src = entry.canvasB || entry.diffCanvas;
  else if (insp.layer === 'blink') {
    src = insp.blinkSide === 'a' ? (entry.canvasA || entry.diffCanvas) : (entry.canvasB || entry.diffCanvas);
    inspectorBlinkBadge.textContent = insp.blinkSide === 'a' ? 'ORIGINAL (A)' : 'MODIFIED (B)';
    inspectorBlinkBadge.hidden = false;
  }

  if (insp.layer !== 'blink') {
    inspectorBlinkBadge.hidden = true;
  }

  if (!src) return;
  if (inspectorCanvas.width !== src.width || inspectorCanvas.height !== src.height) {
    inspectorCanvas.width = src.width;
    inspectorCanvas.height = src.height;
  }
  const ctx = inspectorCanvas.getContext('2d');
  ctx.clearRect(0, 0, inspectorCanvas.width, inspectorCanvas.height);
  ctx.drawImage(src, 0, 0);
}

function setInspectorLayer(layer) {
  insp.layer = layer;
  inspModeButtons.forEach((btn) => btn.classList.toggle('active', btn.dataset.layer === layer));
  if (insp.blinkTimer) {
    clearInterval(insp.blinkTimer);
    insp.blinkTimer = null;
  }
  if (layer === 'blink') {
    insp.blinkSide = 'a';
    insp.blinkTimer = setInterval(() => {
      insp.blinkSide = insp.blinkSide === 'a' ? 'b' : 'a';
      drawInspectorLayer();
    }, 650);
  }
  drawInspectorLayer();
}

function fitInspectorToScreen() {
  const stageRect = inspectorStage.getBoundingClientRect();
  const w = inspectorCanvas.width || 1;
  const h = inspectorCanvas.height || 1;
  const scaleX = (stageRect.width - 32) / w;
  const scaleY = (stageRect.height - 32) / h;
  insp.zoom = Math.max(0.2, Math.min(4, Math.min(scaleX, scaleY)));
  insp.panX = 0;
  insp.panY = 0;
  updateInspectorTransform();
}

function setInspectorZoom(newZoom) {
  insp.zoom = Math.max(0.2, Math.min(6, newZoom));
  updateInspectorTransform();
}

function setInspectorPage(pageNum) {
  const totalPages = state.pageDiffs.length || 1;
  const clamped = Math.max(1, Math.min(totalPages, pageNum));
  insp.pageNum = clamped;
  inspectorTitle.textContent = `Page ${clamped} / ${totalPages}`;
  inspPrevPageBtn.disabled = clamped <= 1;
  inspNextPageBtn.disabled = clamped >= totalPages;
  drawInspectorLayer();
}

function openInspector(pageNum, initialLayer = 'diff') {
  insp.open = true;
  inspectorModal.hidden = false;
  document.body.style.overflow = 'hidden';
  setInspectorPage(pageNum);
  setInspectorLayer(initialLayer);
  requestAnimationFrame(() => fitInspectorToScreen());
}

function closeInspector() {
  insp.open = false;
  inspectorModal.hidden = true;
  document.body.style.overflow = '';
  if (insp.blinkTimer) {
    clearInterval(insp.blinkTimer);
    insp.blinkTimer = null;
  }
}

inspPrevPageBtn.addEventListener('click', () => setInspectorPage(insp.pageNum - 1));
inspNextPageBtn.addEventListener('click', () => setInspectorPage(insp.pageNum + 1));

inspModeButtons.forEach((btn) => {
  btn.addEventListener('click', () => setInspectorLayer(btn.dataset.layer));
});

inspZoomInBtn.addEventListener('click', () => setInspectorZoom(insp.zoom * 1.25));
inspZoomOutBtn.addEventListener('click', () => setInspectorZoom(insp.zoom / 1.25));
inspZoomFitBtn.addEventListener('click', fitInspectorToScreen);
inspZoom200Btn.addEventListener('click', () => {
  insp.panX = 0;
  insp.panY = 0;
  setInspectorZoom(2);
});
inspZoom350Btn.addEventListener('click', () => {
  insp.panX = 0;
  insp.panY = 0;
  setInspectorZoom(3.5);
});
inspCloseBtn.addEventListener('click', closeInspector);

inspectorStage.addEventListener('wheel', (e) => {
  if (!insp.open) return;
  e.preventDefault();
  const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
  setInspectorZoom(insp.zoom * factor);
}, { passive: false });

inspectorStage.addEventListener('mousedown', (e) => {
  if (!insp.open) return;
  insp.dragging = true;
  insp.startX = e.clientX - insp.panX;
  insp.startY = e.clientY - insp.panY;
  inspectorStage.classList.add('panning');
});

window.addEventListener('mousemove', (e) => {
  if (!insp.dragging) return;
  insp.panX = e.clientX - insp.startX;
  insp.panY = e.clientY - insp.startY;
  updateInspectorTransform();
});

window.addEventListener('mouseup', () => {
  if (!insp.dragging) return;
  insp.dragging = false;
  inspectorStage.classList.remove('panning');
});

window.addEventListener('keydown', (e) => {
  if (!insp.open) return;
  if (e.key === 'Escape') closeInspector();
  else if (e.key === 'ArrowLeft') setInspectorPage(insp.pageNum - 1);
  else if (e.key === 'ArrowRight') setInspectorPage(insp.pageNum + 1);
  else if (e.key === '1') setInspectorLayer('a');
  else if (e.key === '2') setInspectorLayer('diff');
  else if (e.key === '3') setInspectorLayer('b');
  else if (e.key === '4') setInspectorLayer('blink');
  else if (e.key === '+' || e.key === '=') setInspectorZoom(insp.zoom * 1.25);
  else if (e.key === '-') setInspectorZoom(insp.zoom / 1.25);
});

visualThreshold.addEventListener('input', () => {
  state.visualThreshold = Number(visualThreshold.value);
  visualThresholdVal.textContent = String(state.visualThreshold);
});
visualThreshold.addEventListener('change', async () => {
  if (state.mode === 'visual' && state.fileA && state.fileB) await renderDiffView();
});

visualOpacity.addEventListener('input', () => {
  state.visualOpacity = Number(visualOpacity.value);
  visualOpacityVal.textContent = `${state.visualOpacity}%`;
});
visualOpacity.addEventListener('change', async () => {
  if (state.mode === 'visual' && state.fileA && state.fileB) await renderDiffView();
});

// Export Markdown Report
exportReportBtn.addEventListener('click', () => {
  if (!state.fileA || !state.fileB || state.pageDiffs.length === 0) return;

  const lines = [
    `# PDF Comparison Report`,
    ``,
    `- **Original (A):** ${state.fileA.name} (${state.fileA.doc.numPages} pages)`,
    `- **Modified (B):** ${state.fileB.name} (${state.fileB.doc.numPages} pages)`,
    `- **Generated:** ${new Date().toISOString()}`,
    ``,
  ];

  for (const pd of state.pageDiffs) {
    lines.push(`## Page ${pd.pageNum} — ${pd.status.toUpperCase()}`);
    if (pd.status === 'identical') {
      lines.push(`No text differences detected.\n`);
      continue;
    }
    lines.push('```diff');
    for (const row of pd.rows) {
      if (row.type === 'removed') {
        lines.push(`- ${row.left}`);
      } else if (row.type === 'added') {
        lines.push(`+ ${row.right}`);
      } else if (row.type === 'modified') {
        lines.push(`- ${row.left}`);
        lines.push(`+ ${row.right}`);
      }
    }
    lines.push('```\n');
  }

  const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `pdf-diff-report.md`;
  a.click();
  URL.revokeObjectURL(url);
});
