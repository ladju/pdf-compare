# PDF Diff

Compare two PDF files side-by-side with **Visual / Pixel Diff**, **Side-by-Side Text Diff**, and **Unified Text Diff**.

## Features

- **Visual / Pixel Diff** (default): Renders each page to canvas and highlights pixel-level changes with configurable sensitivity and overlay opacity.
- **Side-by-Side & Unified Text Diff**: Extracts text lines in reading order and highlights line-level and inline word-level additions and deletions.
- **Client-side Privacy**: All PDF parsing, text extraction, and pixel comparison run locally in the browser using `pdfjs-dist` and `diff`.
- **Built-in Sample PDFs**: Click **Load Sample PDFs** to test immediately without uploading files.
- **Export Report**: Download a Markdown summary of all page-by-page changes.

## Getting Started

```bash
npm install
npm start
```

Then open `http://localhost:3456` in your browser.
