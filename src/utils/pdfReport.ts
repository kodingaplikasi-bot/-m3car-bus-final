import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { ADMIN_BRAND, BOS_BRAND, formatIndonesianDate, formatRupiah } from '../constants/busConfig.ts';
import type { AdminOverviewResponse, BookingRecord, BosOverviewResponse, BusUnit } from '../types/bus.ts';

export type PdfReportPeriod = 'daily' | 'weekly' | 'monthly' | 'by_bus';

export interface PdfReportFilter {
  period: PdfReportPeriod;
  referenceDate: string; // YYYY-MM-DD
  busId?: string;
}

export function filterTransactionsForReport(
  transactions: BookingRecord[],
  filter: PdfReportFilter,
): BookingRecord[] {
  const activeOnly = transactions.filter(
    (b) =>
      !b.archived &&
      (b.paymentStatus === 'paid' || b.paymentStatus === 'recovered') &&
      Boolean(b.bookingCode || b.id.startsWith('M3C-')),
  );
  const ref = filter.referenceDate;

  if (filter.period === 'by_bus') {
    return filter.busId
      ? activeOnly.filter((b) => b.busId === filter.busId)
      : activeOnly;
  }

  if (filter.period === 'daily') {
    return activeOnly.filter((b) => b.date === ref);
  }

  if (filter.period === 'monthly') {
    const monthPrefix = ref.slice(0, 7); // YYYY-MM
    return activeOnly.filter((b) => b.date.startsWith(monthPrefix));
  }

  // weekly: 7 days ending on referenceDate inclusive
  const endDt = new Date(`${ref}T23:59:59`);
  const startDt = new Date(endDt.getTime() - 6 * 24 * 60 * 60 * 1000);
  startDt.setHours(0, 0, 0, 0);
  const startIso = startDt.toISOString().slice(0, 10);
  return activeOnly.filter((b) => b.date >= startIso && b.date <= ref);
}

function getPeriodTitle(filter: PdfReportFilter, buses: BusUnit[]): string {
  if (filter.period === 'daily') return `Laporan Harian (${formatIndonesianDate(filter.referenceDate)})`;
  if (filter.period === 'weekly') return `Laporan Mingguan (7 Hari hingga ${formatIndonesianDate(filter.referenceDate)})`;
  if (filter.period === 'monthly') return `Laporan Bulanan (${filter.referenceDate.slice(0, 7)})`;
  const busName =
    buses.find((b) => b.id === filter.busId)?.name || 'Semua Armada Bus';
  return `Laporan per Armada (${busName})`;
}

export function buildFinancialReportPdf(
  overview: AdminOverviewResponse,
  filter: PdfReportFilter,
): { doc: jsPDF; filename: string; summaryText: string } {
  const rows = filterTransactionsForReport(overview.allTransactions, filter);
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const title = getPeriodTitle(filter, overview.buses);

  const grossTotal = rows.reduce((s, r) => s + r.totalPrice, 0);
  const commTotal = rows.reduce((s, r) => s + (r.commissionAmount ?? 0), 0);
  const netBusTotal = rows.reduce(
    (s, r) => s + (r.netBusRevenue ?? r.totalPrice - (r.commissionAmount ?? 0)),
    0,
  );

  // Header
  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, 210, 30, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(16);
  doc.text(`${ADMIN_BRAND} — LAPORAN KEUANGAN RESMI`, 14, 13);
  doc.setFontSize(10);
  doc.setTextColor(249, 115, 22);
  doc.text(title, 14, 21);
  doc.setFontSize(8);
  doc.setTextColor(148, 163, 184);
  doc.text(`Dicetak: ${new Date().toLocaleString('id-ID')}`, 14, 26);

  // Summary KPIs
  doc.setTextColor(15, 23, 42);
  doc.setFontSize(11);
  doc.text('Ringkasan Pendapatan Armada', 14, 40);

  autoTable(doc, {
    startY: 43,
    head: [['Total Pemasukan', 'Komisi M3CAR', 'Pendapatan Bersih Bus']],
    body: [
      [
        formatRupiah(grossTotal),
        formatRupiah(commTotal),
        formatRupiah(netBusTotal),
      ],
    ],
    theme: 'grid',
    headStyles: { fillColor: [249, 115, 22], textColor: [15, 23, 42], fontStyle: 'bold' },
    styles: { fontSize: 9 },
  });

  // Per-Bus Revenue Breakdown
  const busRows = overview.buses.map((bus) => {
    const busTx = rows.filter((r) => r.busId === bus.id);
    const gross = busTx.reduce((s, r) => s + r.totalPrice, 0);
    const comm = busTx.reduce((s, r) => s + (r.commissionAmount ?? 0), 0);
    const net = busTx.reduce(
      (s, r) => s + (r.netBusRevenue ?? r.totalPrice - (r.commissionAmount ?? 0)),
      0,
    );
    const boss = overview.bosses.find((bs) => bs.id === bus.ownerBossId);
    return [
      `${bus.name}\n(${bus.codeNumber})`,
      boss?.name || '-',
      String(busTx.length),
      formatRupiah(gross),
      formatRupiah(comm),
      formatRupiah(net),
    ];
  });

  const afterKpiY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 62;
  doc.setFontSize(11);
  doc.text('Pendapatan per Unit Bus', 14, afterKpiY + 8);

  autoTable(doc, {
    startY: afterKpiY + 11,
    head: [['Armada Bus', 'Pemilik', 'Trx', 'Pemasukan', 'Komisi', 'Bersih Bus']],
    body: busRows,
    theme: 'striped',
    headStyles: { fillColor: [15, 23, 42], textColor: [255, 255, 255] },
    styles: { fontSize: 8 },
  });

  // Detailed Transactions
  const filename = `Laporan-Bos-${overview.boss.id}-${filter.period}-${filter.referenceDate}.pdf`;
  const summaryText = `${BOS_BRAND} · ${overview.boss.name}\n${title}\nPendapatan Kotor: ${formatRupiah(grossTotal)}\nKomisi: ${formatRupiah(commTotal)}\nBersih: ${formatRupiah(netBusTotal)}`;

  return { doc, filename, summaryText };
}

export function downloadBosFinancialPdf(
  overview: BosOverviewResponse,
  filter: PdfReportFilter,
): string {
  const { doc, filename } = buildBosFinancialReportPdf(overview, filter);
  doc.save(filename);
  return filename;
}

export async function shareBosFinancialPdf(
  overview: BosOverviewResponse,
  filter: PdfReportFilter,
): Promise<{ shared: boolean; method: 'native' | 'fallback_download' }> {
  const { doc, filename, summaryText } = buildBosFinancialReportPdf(overview, filter);
  const blob = doc.output('blob');
  const file = new File([blob], filename, { type: 'application/pdf' });

  if (navigator.canShare && navigator.canShare({ files: [file] }) && navigator.share) {
    try {
      await navigator.share({
        title: `Laporan Keuangan Armada (${overview.boss.name})`,
        text: summaryText,
        files: [file],
      });
      return { shared: true, method: 'native' };
    } catch {
      // Fallback
    }
  }

  doc.save(filename);
  try {
    await navigator.clipboard.writeText(summaryText);
  } catch {
    // Clipboard unavailable
  }
  return { shared: true, method: 'fallback_download' };
}
