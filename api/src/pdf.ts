import PDFDocument from 'pdfkit';

// Offerte of factuur als PDF voor in de mail. Bewust eenvoudig: dezelfde indeling als het scherm, zonder logo.

export type PdfAddress = Record<string, unknown> | null;
export type PdfLine = { description: string; quantity: number; unit: string; unit_price: number; vat_rate: number; is_note?: boolean };
export type PdfDocInput = {
  kind: 'Offerte' | 'Factuur';
  number: string | null;
  title?: string | null;
  notes?: string | null;
  tenant: { name: string; address: PdfAddress; phone: string | null; email: string | null; kvk_number: string | null; vat_number: string | null; iban: string | null };
  customer: { name: string; address: PdfAddress; vat_number: string | null };
  meta: { label: string; value: string | null }[];
  lines: PdfLine[];
  totals: { total_excl: number; total_vat: number; total_incl: number; vat_breakdown: { rate: number; excl: number; vat: number }[] };
};

const money = new Intl.NumberFormat('nl-NL', { style: 'currency', currency: 'EUR' });
const number = new Intl.NumberFormat('nl-NL', { maximumFractionDigits: 3 });
const GREY = '#666666';

export function addressLine(address: PdfAddress): string {
  const a = (address ?? {}) as Record<string, unknown>;
  return [a.street, [a.postal_code, a.city].filter(Boolean).join(' ')].filter(Boolean).join(', ');
}

export function renderPdf(doc: PdfDocInput): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const pdf = new PDFDocument({ size: 'A4', margin: 50, info: { Title: `${doc.kind} ${doc.number ?? ''}`.trim() } });
    const chunks: Buffer[] = [];
    pdf.on('data', (chunk: Buffer) => chunks.push(chunk));
    pdf.on('end', () => resolve(Buffer.concat(chunks)));
    pdf.on('error', reject);

    const left = 50;
    const right = pdf.page.width - 50;
    const width = right - left;

    // Kop: bedrijf links, soort en nummer rechts.
    pdf.font('Helvetica-Bold').fontSize(13).fillColor('black').text(doc.tenant.name, left, 50, { width: width / 2 });
    pdf.font('Helvetica').fontSize(9).fillColor(GREY);
    for (const line of [addressLine(doc.tenant.address), [doc.tenant.phone, doc.tenant.email].filter(Boolean).join(' · ')]) {
      if (line) pdf.text(line, left, pdf.y, { width: width / 2 });
    }
    pdf.font('Helvetica-Bold').fontSize(22).fillColor('black').text(doc.kind, left + width / 2, 50, { width: width / 2, align: 'right' });
    pdf.font('Helvetica').fontSize(10).fillColor(GREY).text(doc.number ?? 'concept', left + width / 2, pdf.y, { width: width / 2, align: 'right' });

    // Klant en gegevens.
    let y = 130;
    pdf.font('Helvetica').fontSize(8).fillColor(GREY).text('AAN', left, y);
    pdf.font('Helvetica-Bold').fontSize(11).fillColor('black').text(doc.customer.name, left, y + 12, { width: width / 2 });
    pdf.font('Helvetica').fontSize(9).fillColor(GREY);
    const customerAddress = addressLine(doc.customer.address);
    if (customerAddress) pdf.text(customerAddress, left, pdf.y, { width: width / 2 });
    if (doc.customer.vat_number) pdf.text(`Btw: ${doc.customer.vat_number}`, left, pdf.y, { width: width / 2 });

    let metaY = y;
    for (const m of doc.meta.filter((m) => m.value)) {
      pdf.font('Helvetica').fontSize(9).fillColor(GREY).text(m.label, left + width / 2, metaY, { width: width / 4 });
      pdf.fillColor('black').text(m.value ?? '', left + (width * 3) / 4, metaY, { width: width / 4, align: 'right' });
      metaY += 14;
    }

    y = Math.max(pdf.y, metaY) + 24;
    if (doc.title) {
      pdf.font('Helvetica-Bold').fontSize(12).fillColor('black').text(doc.title, left, y, { width });
      y = pdf.y + 12;
    }

    // Regels.
    const col = { desc: left, qty: left + width * 0.5, price: left + width * 0.66, vat: left + width * 0.82, amount: left + width * 0.88 };
    const header = (at: number) => {
      pdf.font('Helvetica-Bold').fontSize(8).fillColor(GREY);
      pdf.text('OMSCHRIJVING', col.desc, at, { width: width * 0.48 });
      pdf.text('AANTAL', col.qty, at, { width: width * 0.15, align: 'right' });
      pdf.text('PRIJS', col.price, at, { width: width * 0.15, align: 'right' });
      pdf.text('BTW', col.vat, at, { width: width * 0.05, align: 'right' });
      pdf.text('BEDRAG', col.amount, at, { width: width * 0.12, align: 'right' });
      pdf.moveTo(left, at + 13).lineTo(right, at + 13).strokeColor('#cccccc').lineWidth(0.5).stroke();
      return at + 20;
    };
    y = header(y);
    for (const l of doc.lines) {
      const height = pdf.heightOfString(l.description, { width: l.is_note ? width : width * 0.48 });
      if (y + height + 10 > pdf.page.height - 90) {
        pdf.addPage();
        y = header(50);
      }
      pdf.font('Helvetica').fontSize(9).fillColor('black');
      if (l.is_note) {
        pdf.fillColor(GREY).text(l.description, col.desc, y, { width });
      } else {
        pdf.text(l.description, col.desc, y, { width: width * 0.48 });
        pdf.text(`${number.format(l.quantity)} ${l.unit}`.trim(), col.qty, y, { width: width * 0.15, align: 'right' });
        pdf.text(money.format(l.unit_price), col.price, y, { width: width * 0.15, align: 'right' });
        pdf.text(`${l.vat_rate}%`, col.vat, y, { width: width * 0.05, align: 'right' });
        pdf.text(money.format(l.quantity * l.unit_price), col.amount, y, { width: width * 0.12, align: 'right' });
      }
      y += Math.max(height, 12) + 6;
    }

    // Totalen.
    if (y + 20 + doc.totals.vat_breakdown.length * 14 + 40 > pdf.page.height - 90) {
      pdf.addPage();
      y = 50;
    }
    pdf.moveTo(left + width * 0.5, y).lineTo(right, y).strokeColor('#cccccc').stroke();
    y += 8;
    const row = (label: string, value: string, bold = false) => {
      pdf.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(bold ? 11 : 9).fillColor('black');
      pdf.text(label, left + width * 0.5, y, { width: width * 0.28 });
      pdf.text(value, left + width * 0.78, y, { width: width * 0.22, align: 'right' });
      y += bold ? 18 : 14;
    };
    row('Subtotaal excl. btw', money.format(doc.totals.total_excl));
    for (const b of doc.totals.vat_breakdown.filter((b) => b.excl !== 0 || b.vat !== 0)) row(`Btw ${b.rate}% over ${money.format(b.excl)}`, money.format(b.vat));
    row('Totaal incl. btw', money.format(doc.totals.total_incl), true);

    if (doc.notes) {
      y += 12;
      pdf.font('Helvetica').fontSize(9).fillColor('black').text(doc.notes, left, y, { width });
    }

    // Voet: bedrijfsgegevens.
    const footer = [doc.tenant.kvk_number && `KvK ${doc.tenant.kvk_number}`, doc.tenant.vat_number && `Btw ${doc.tenant.vat_number}`, doc.tenant.iban && `IBAN ${doc.tenant.iban}`].filter(Boolean).join(' · ');
    if (footer) pdf.font('Helvetica').fontSize(8).fillColor(GREY).text(footer, left, pdf.page.height - 70, { width, align: 'center', lineBreak: false });
    pdf.end();
  });
}
