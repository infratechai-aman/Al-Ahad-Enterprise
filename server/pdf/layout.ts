import { createRequire } from 'node:module';
import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';

const resolve = createRequire(import.meta.url).resolve;
const ink = '#24211D';
export const muted = '#6B645A';
export const danger = '#A63A2B';
const gold = '#A9812F';
const segmenter = new Intl.Segmenter('hi', { granularity: 'grapheme' });
const digits: PDFKit.Mixins.TextOptions = { features: ['tnum'] };

export interface Cell {
  text: string;
  x?: number;
  width?: number;
  size?: number;
  bold?: boolean;
  color?: string;
  right?: boolean;
  fit?: boolean;
}

type Draw = () => void;

export class Paper {
  private doc = new PDFDocument({ autoFirstPage: false, margin: 0 });
  private pages: Draw[][] = [[]];
  readonly width: number;
  readonly margin: number;
  readonly limit: number;
  private roll: boolean;
  y: number;
  header?: () => void;
  tableHeader?: () => void;

  constructor(title: string, roll = false) {
    this.roll = roll;
    this.doc.info.Title = title;
    this.width = roll ? 80 * 72 / 25.4 : 595.28;
    this.margin = roll ? 12 : 42;
    this.limit = roll ? 14340 : 790;
    this.y = this.margin;
    for (const weight of ['400Regular', '600SemiBold']) {
      this.doc.registerFont('Inter' + weight, resolve('@expo-google-fonts/inter/' + weight + '/Inter_' + weight + '.ttf'));
      this.doc.registerFont('Noto' + weight, resolve('@expo-google-fonts/noto-sans-devanagari/' + weight + '/NotoSansDevanagari_' + weight + '.ttf'));
    }
  }

  get span() { return this.width - 2 * this.margin; }
  get page() { return this.pages.length; }

  ensure(height: number) {
    if (this.y + height <= this.limit) return;
    this.pages.push([]);
    this.y = this.margin;
    this.header?.();
    this.tableHeader?.();
  }

  private draw(fn: Draw) { this.pages.at(-1)!.push(fn); }

  rule(color = '#DCD7CE', x = 0, width = this.span) {
    const left = this.margin + x;
    const top = this.y;
    this.draw(() => this.doc.moveTo(left, top).lineTo(left + width, top).lineWidth(0.55).stroke(color));
  }

  brand(name: string, width: number, size: number) {
    const top = this.y;
    this.draw(() => {
      const doc = this.doc;
      doc.save().translate(this.margin, top).scale(size / 18);
      doc.path('M 15 5 C 23 9 15 26 6 24 C -4 22 3 1 15 5 Z').fill(gold);
      doc.path('M 14 4 Q 17 -1 23 1 Q 19 6 14 4 Z').fill(gold);
      doc.path('M 12 8 Q 5 12 6 19').lineWidth(1.1).stroke('#FFFEFA').restore();
    });
    this.row([{ text: name, x: size * 1.6, width: width - size * 1.6, size, bold: true }]);
  }

  goldRule() { this.rule(gold); }

  qr(link: string, x: number, side: number) {
    const { modules } = QRCode.create(link);
    const unit = side / (modules.size + 8);
    const top = this.y;
    this.draw(() => {
      const doc = this.doc;
      doc.save().translate(this.margin + x, top).rect(0, 0, side, side).fill('white');
      for (let r = 0; r < modules.size; r++) {
        for (let c = 0; c < modules.size; c++) {
          if (!modules.get(r, c)) continue;
          const start = c;
          while (c + 1 < modules.size && modules.get(r, c + 1)) c++;
          doc.rect((4 + start) * unit, (4 + r) * unit, (c - start + 1) * unit, unit);
        }
      }
      doc.fill(ink).restore();
    });
  }

  private runs(text: string, size: number, bold?: boolean) {
    const parts = text.match(/[\p{Script=Devanagari}\u200c\u200d]+|[^\p{Script=Devanagari}\u200c\u200d]+/gu) ?? [];
    return parts.map(part => {
      const hindi = /\p{Script=Devanagari}/u.test(part);
      const font = (hindi ? 'Noto' : 'Inter') + (bold ? '600SemiBold' : '400Regular');
      const options = !hindi && /\d/.test(part) ? digits : {};
      const width = this.doc.font(font).fontSize(size).widthOfString(part, options);
      return { part, font, width, options };
    });
  }

  private wrap(cell: Cell, width: number, size: number) {
    const measure = (s: string) => this.runs(s, size, cell.bold).reduce((sum, r) => sum + r.width, 0);
    const lines: string[] = [];
    for (const paragraph of cell.text.trim().split(/\r?\n/)) {
      let line = '';
      for (const word of paragraph.trim().split(/\s+/)) {
        const next = line ? line + ' ' + word : word;
        if (measure(next) <= width) {
          line = next;
          continue;
        }
        if (line) lines.push(line);
        line = word;
        if (measure(word) <= width) continue;
        line = '';
        for (const { segment } of segmenter.segment(word)) {
          if (line && measure(line + segment) > width) {
            lines.push(line);
            line = '';
          }
          line += segment;
        }
      }
      lines.push(line);
    }
    return lines;
  }

  // Measure before paging. Receipts only acquire their final paper height after layout.
  row(cells: Cell[], keepTogether = true) {
    const height = Math.max(...cells.map(c => c.size ?? 9)) * 1.52;
    const columns = cells.map(cell => {
      const size = cell.size ?? 9;
      const width = cell.width ?? this.span - (cell.x ?? 0);
      const lines = cell.fit ? [cell.text] : this.wrap(cell, width, size);
      return { cell, width, size, lines };
    });
    const count = Math.max(...columns.map(c => c.lines.length));
    if (keepTogether && count * height < 500) this.ensure(count * height);
    for (let i = 0; i < count; i++) {
      this.ensure(height);
      const baseline = this.y + height * 0.72;
      for (const { cell, width, size, lines } of columns) {
        const line = lines[i];
        if (!line) continue;
        const runs = this.runs(line, size, cell.bold);
        const length = runs.reduce((sum, run) => sum + run.width, 0);
        const scale = Math.min(1, width / length);
        const left = this.margin + (cell.x ?? 0) + (cell.right ? width - length * scale : 0);
        this.draw(() => {
          let x = left;
          for (const run of runs) {
            this.doc.font(run.font).fontSize(size * scale).fillColor(cell.color ?? ink)
              .text(run.part, x, baseline, { ...run.options, baseline: 'alphabetic', lineBreak: false });
            x += run.width * scale;
          }
        });
      }
      this.y += height;
    }
  }

  async finish(): Promise<Buffer> {
    const doc = this.doc;
    const chunks: Buffer[] = [];
    const result = new Promise<Buffer>((resolve, reject) => {
      doc.on('data', chunk => chunks.push(chunk));
      doc.on('error', reject);
      doc.on('end', () => resolve(Buffer.concat(chunks)));
    });
    for (const [index, page] of this.pages.entries()) {
      const height = !this.roll ? 841.89 : index === this.page - 1 ? Math.ceil(this.y + this.margin) : 14400;
      doc.addPage({ size: [this.width, height], margin: 0 });
      doc.rect(0, 0, this.width, height).fill('#FFFEFA');
      for (const draw of page) draw();
      if (!this.roll && this.pages.length > 1) {
        doc.font('Inter400Regular').fontSize(8).fillColor(muted)
          .text(`Page ${index + 1} of ${this.pages.length}`, this.margin, 806, { width: this.span, align: 'center', lineBreak: false });
      }
    }
    doc.end();
    return result;
  }
}
