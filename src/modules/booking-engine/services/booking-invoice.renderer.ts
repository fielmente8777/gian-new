import { PdfDocument, type Rgb } from "../../../shared/pdf/pdf-document.js";
import { InvoiceBuilder } from "../../billing/index.js";
import type { BookingInvoice, BookingPayment } from "../repositories/payment.repository.js";

const NAVY: Rgb = [0.082, 0.145, 0.278];
const MUTED: Rgb = [0.42, 0.45, 0.5];
const RULE: Rgb = [0.85, 0.87, 0.9];
const BAND: Rgb = [0.95, 0.96, 0.98];
const LEFT = 40;
const RIGHT = 555;
const BOTTOM = 770;

const money = (paise: number) => (paise / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const day = (d: Date, timeZone: string) => d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone });

/** A guest's invoice for what they paid online (the deposit or the full amount), on A4. */
export class BookingInvoiceRenderer {
  static render(payment: BookingPayment, invoice: BookingInvoice): Buffer {
    const pdf = new PdfDocument();
    const advance = invoice.due > 0;
    const { hotel, guest, stay } = invoice;

    const name = PdfDocument.wrap(hotel.name, 290, 16, true);
    let y = pdf.lines(name, LEFT, 56, { size: 16, bold: true, color: NAVY, lineHeight: 19 });
    pdf.text(advance ? "ADVANCE PAYMENT INVOICE" : "INVOICE", RIGHT, 56, { size: 14, bold: true, color: NAVY, align: "right" });
    const from = [hotel.address, [hotel.phone, hotel.email].filter(Boolean).join("  |  ")].filter(Boolean);
    y = pdf.lines(from.flatMap((r) => PdfDocument.wrap(r, 290, 9)), LEFT, y, { size: 9, color: MUTED, lineHeight: 12.5 });

    const meta: [string, string][] = [
      ["Invoice no.", invoice.number],
      ["Invoice date", day(new Date(invoice.issuedAt), "Asia/Kolkata")],
      ["Booking ID", payment.bookingRef],
      ["Payment ID", payment.paymentId ?? "-"],
    ];
    meta.forEach(([label, value], i) => {
      pdf.text(label, 350, 80 + i * 14, { size: 9, color: MUTED });
      pdf.text(value, RIGHT, 80 + i * 14, { size: 9, bold: i === 0, align: "right" });
    });
    y = Math.max(y, 80 + meta.length * 14) + 14;

    pdf.line(LEFT, y, RIGHT, y, { color: RULE });
    y += 18;
    pdf.text("BILL TO", LEFT, y, { size: 8, bold: true, color: MUTED });
    pdf.text("STAY", 320, y, { size: 8, bold: true, color: MUTED });
    const buyer = [
      guest.company ?? guest.name,
      ...(guest.company ? [guest.name] : []),
      ...(guest.gstin ? [`GSTIN: ${guest.gstin}`] : []),
      guest.phone,
      guest.email,
    ].flatMap((r) => PdfDocument.wrap(r, 260, 9));
    const when = [
      `Check-in: ${day(new Date(stay.checkIn), "UTC")}`,
      `Check-out: ${day(new Date(stay.checkOut), "UTC")}`,
      `${stay.nights} ${stay.nights === 1 ? "night" : "nights"}`,
      stay.guests,
    ].flatMap((r) => PdfDocument.wrap(r, 230, 9));
    const buyerEnd = pdf.lines(buyer, LEFT, y + 14, { size: 9, lineHeight: 12.5 });
    y = Math.max(buyerEnd, pdf.lines(when, 320, y + 14, { size: 9, lineHeight: 12.5 })) + 8;

    const room = (height: number) => {
      if (y + height <= BOTTOM) return;
      pdf.addPage();
      y = 56;
    };
    const amountX = RIGHT - 8;
    pdf.rect(LEFT, y, RIGHT - LEFT, 22, { fill: BAND });
    pdf.text("DESCRIPTION", LEFT + 8, y + 14.5, { size: 8, bold: true, color: MUTED });
    pdf.text("AMOUNT (INR)", amountX, y + 14.5, { size: 8, bold: true, color: MUTED, align: "right" });
    y += 22;
    for (const line of invoice.lines) {
      const wrapped = PdfDocument.wrap(line.label.replace(/ · /g, " - ").replace(/×/g, "x"), 380, 9);
      const height = wrapped.length * 12 + 12;
      room(height);
      pdf.lines(wrapped, LEFT + 8, y + 15, { size: 9, lineHeight: 12 });
      pdf.text(money(line.amount), amountX, y + 15, { size: 9, align: "right" });
      y += height;
      pdf.line(LEFT, y, RIGHT, y, { color: RULE });
    }

    room(200);
    y += 16;
    const row = (text: string, value: string, bold = false) => {
      pdf.text(text, 430, y, { size: 9, bold, color: bold ? NAVY : MUTED, align: "right" });
      pdf.text(value, amountX, y, { size: 9, bold, align: "right" });
      y += 15;
    };
    if (invoice.discount) row("Discount", `- ${money(invoice.discount)}`);
    if (invoice.tax) row(`Taxes (${invoice.taxLabel})`, money(invoice.tax));
    row("Booking total", money(invoice.total), true);
    y += 4;
    const percent = Math.round((invoice.paid / invoice.total) * 100);
    pdf.rect(250, y - 11, RIGHT - 250, 24, { fill: BAND });
    pdf.text(advance ? `Advance paid (${percent}%)` : "Paid", 430, y + 4, { size: 11, bold: true, color: NAVY, align: "right" });
    pdf.text(`INR ${money(invoice.paid)}`, amountX, y + 4, { size: 11, bold: true, align: "right" });
    y += 30;
    row("Balance due at the hotel", money(invoice.due), true);

    y += 10;
    pdf.text("Amount paid in words", LEFT, y, { size: 8, bold: true, color: MUTED });
    const words = PdfDocument.wrap(InvoiceBuilder.amountInWords(invoice.paid), RIGHT - LEFT, 9);
    y = pdf.lines(words, LEFT, y + 13, { size: 9 }) + 6;
    const note =
      `Paid online through Razorpay${payment.paymentId ? ` (payment ${payment.paymentId})` : ""}. ` +
      "This invoice is for the amount paid to confirm the reservation. It is not a GST tax invoice: ask the hotel for that at check-out.";
    pdf.lines(PdfDocument.wrap(note, RIGHT - LEFT, 9), LEFT, y, { size: 9, color: MUTED });
    pdf.line(LEFT, 790, RIGHT, 790, { color: RULE });
    pdf.text("This is a computer-generated invoice and does not need a signature.", LEFT, 806, { size: 8, color: MUTED });
    return pdf.toBuffer();
  }
}
