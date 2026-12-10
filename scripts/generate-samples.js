const fs = require('fs');
const path = require('path');

/**
 * Minimal, standards-compliant PDF 1.4 generator for creating realistic multi-page sample PDFs.
 */
function buildPdf(pages) {
  const objects = [];
  const addObj = (body) => {
    objects.push(body);
    return objects.length;
  };

  const fontRegularId = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const fontBoldId = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>');

  const pageIds = [];
  const pagesPlaceholderId = addObj(''); // filled later

  for (const page of pages) {
    const streamContent = page.commands.join('\n');
    const contentId = addObj(
      `<< /Length ${Buffer.byteLength(streamContent, 'utf8')} >>\nstream\n${streamContent}\nendstream`
    );
    const pageId = addObj(
      `<< /Type /Page /Parent ${pagesPlaceholderId} 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${fontRegularId} 0 R /F2 ${fontBoldId} 0 R >> >> /Contents ${contentId} 0 R >>`
    );
    pageIds.push(pageId);
  }

  objects[pagesPlaceholderId - 1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`;
  const catalogId = addObj(`<< /Type /Catalog /Pages ${pagesPlaceholderId} 0 R >>`);

  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (let i = 0; i < objects.length; i++) {
    offsets.push(Buffer.byteLength(pdf, 'utf8'));
    pdf += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`;
  }

  const xrefOffset = Buffer.byteLength(pdf, 'utf8');
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += '0000000000 65535 f \n';
  for (let i = 1; i <= objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

  return Buffer.from(pdf, 'utf8');
}

function esc(text) {
  return text.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function textLine(x, y, text, font = 'F1', size = 11, color = '0.12 0.14 0.18') {
  return `BT /${font} ${size} Tf ${color} rg 1 0 0 1 ${x} ${y} Tm (${esc(text)}) Tj ET`;
}

function rect(x, y, w, h, fillColor, strokeColor) {
  let cmd = '';
  if (fillColor) {
    cmd += `${fillColor} rg ${x} ${y} ${w} ${h} re f `;
  }
  if (strokeColor) {
    cmd += `${strokeColor} RG 1 w ${x} ${y} ${w} ${h} re S`;
  }
  return cmd.trim();
}

const v1Pages = [
  {
    commands: [
      rect(54, 710, 504, 44, '0.95 0.96 0.98', '0.82 0.85 0.90'),
      textLine(70, 734, 'MASTER SERVICES AGREEMENT', 'F2', 16, '0.08 0.11 0.16'),
      textLine(70, 718, 'Version 1.0  |  Effective Date: January 15, 2026', 'F1', 10, '0.38 0.43 0.50'),

      textLine(54, 676, '1. Scope of Services', 'F2', 13),
      textLine(54, 656, 'Provider agrees to deliver cloud infrastructure monitoring, automated backup', 'F1', 11),
      textLine(54, 640, 'management, and quarterly security audits for Client production workloads.', 'F1', 11),
      textLine(54, 624, 'Standard support hours are Monday through Friday, 9:00 AM to 5:00 PM PST.', 'F1', 11),

      textLine(54, 588, '2. Service Level Agreement (SLA)', 'F2', 13),
      textLine(54, 568, 'Provider guarantees 99.9% monthly uptime for all covered production systems.', 'F1', 11),
      textLine(54, 552, 'Critical incident response time shall not exceed 4 hours from ticket submission.', 'F1', 11),
      textLine(54, 536, 'Scheduled maintenance windows occur on Sundays between 02:00 and 04:00 UTC.', 'F1', 11),

      textLine(54, 500, '3. Compensation & Payment Terms', 'F2', 13),
      textLine(54, 480, 'Client shall pay a monthly retainer fee of $4,500 USD, invoiced on the first', 'F1', 11),
      textLine(54, 464, 'business day of each calendar month. Invoices are due Net 30 days.', 'F1', 11),
      textLine(54, 448, 'Late payments accrue interest at 1.0% per month.', 'F1', 11),

      textLine(54, 412, '4. Term and Termination', 'F2', 13),
      textLine(54, 392, 'This Agreement remains in effect for an initial term of 12 months.', 'F1', 11),
      textLine(54, 376, 'Either party may terminate with 30 days written notice prior to renewal.', 'F1', 11),

      textLine(54, 60, 'Page 1 of 2  -  Confidential', 'F1', 9, '0.45 0.50 0.56'),
    ],
  },
  {
    commands: [
      textLine(54, 730, 'SCHEDULE A: PRICING & DELIVERABLES', 'F2', 14),
      rect(54, 610, 504, 100, '0.97 0.98 0.99', '0.82 0.85 0.90'),
      textLine(70, 686, 'Tier: Standard Managed Cloud', 'F2', 11),
      textLine(70, 666, '- Monitored Nodes: Up to 25 instances', 'F1', 11),
      textLine(70, 648, '- Backup Retention: 30 days', 'F1', 11),
      textLine(70, 630, '- Monthly Fee: $4,500 USD', 'F1', 11),

      textLine(54, 574, '5. Data Protection & Confidentiality', 'F2', 13),
      textLine(54, 554, 'All Client data is encrypted at rest using AES-256 and in transit via TLS 1.3.', 'F1', 11),
      textLine(54, 538, 'Provider shall notify Client within 48 hours of any confirmed security breach.', 'F1', 11),

      textLine(54, 60, 'Page 2 of 2  -  Confidential', 'F1', 9, '0.45 0.50 0.56'),
    ],
  },
];

const v2Pages = [
  {
    commands: [
      rect(54, 710, 504, 44, '0.93 0.96 0.99', '0.58 0.72 0.92'),
      textLine(70, 734, 'MASTER SERVICES AGREEMENT', 'F2', 16, '0.08 0.11 0.16'),
      textLine(70, 718, 'Version 2.0  |  Effective Date: March 1, 2026', 'F1', 10, '0.38 0.43 0.50'),

      textLine(54, 676, '1. Scope of Services', 'F2', 13),
      textLine(54, 656, 'Provider agrees to deliver cloud infrastructure monitoring, automated backup', 'F1', 11),
      textLine(54, 640, 'management, and monthly security audits for Client production workloads.', 'F1', 11),
      textLine(54, 624, '24/7 on-call support is included for all Priority-1 production incidents.', 'F1', 11),

      textLine(54, 588, '2. Service Level Agreement (SLA)', 'F2', 13),
      textLine(54, 568, 'Provider guarantees 99.95% monthly uptime for all covered production systems.', 'F1', 11),
      textLine(54, 552, 'Critical incident response time shall not exceed 1 hour from ticket submission.', 'F1', 11),
      textLine(54, 536, 'Scheduled maintenance windows occur on Sundays between 02:00 and 04:00 UTC.', 'F1', 11),

      textLine(54, 500, '3. Compensation & Payment Terms', 'F2', 13),
      textLine(54, 480, 'Client shall pay a monthly retainer fee of $5,200 USD, invoiced on the first', 'F1', 11),
      textLine(54, 464, 'business day of each calendar month. Invoices are due Net 45 days.', 'F1', 11),
      textLine(54, 448, 'Late payments accrue interest at 1.5% per month.', 'F1', 11),

      textLine(54, 412, '4. Term and Termination', 'F2', 13),
      textLine(54, 392, 'This Agreement remains in effect for an initial term of 24 months.', 'F1', 11),
      textLine(54, 376, 'Either party may terminate with 60 days written notice prior to renewal.', 'F1', 11),

      textLine(54, 60, 'Page 1 of 2  -  Confidential', 'F1', 9, '0.45 0.50 0.56'),
    ],
  },
  {
    commands: [
      textLine(54, 730, 'SCHEDULE A: PRICING & DELIVERABLES', 'F2', 14),
      rect(54, 592, 504, 118, '0.94 0.98 0.96', '0.52 0.78 0.65'),
      textLine(70, 686, 'Tier: Enterprise Managed Cloud', 'F2', 11),
      textLine(70, 666, '- Monitored Nodes: Up to 50 instances', 'F1', 11),
      textLine(70, 648, '- Backup Retention: 90 days (geo-replicated)', 'F1', 11),
      textLine(70, 630, '- Monthly Fee: $5,200 USD', 'F1', 11),
      textLine(70, 612, '- Dedicated Technical Account Manager included', 'F1', 11),

      textLine(54, 556, '5. Data Protection & Confidentiality', 'F2', 13),
      textLine(54, 536, 'All Client data is encrypted at rest using AES-256 and in transit via TLS 1.3.', 'F1', 11),
      textLine(54, 520, 'Provider shall notify Client within 24 hours of any confirmed security breach.', 'F1', 11),
      textLine(54, 504, 'Annual SOC 2 Type II compliance reports will be shared upon request.', 'F1', 11),

      textLine(54, 60, 'Page 2 of 2  -  Confidential', 'F1', 9, '0.45 0.50 0.56'),
    ],
  },
];

const outDir = path.join(__dirname, '..', 'public', 'samples');
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'Service_Agreement_v1.pdf'), buildPdf(v1Pages));
fs.writeFileSync(path.join(outDir, 'Service_Agreement_v2.pdf'), buildPdf(v2Pages));
console.log('Generated sample PDFs in', outDir);
