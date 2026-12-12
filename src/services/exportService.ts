import * as XLSX from 'xlsx';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { db, getSetting, logActivity, type MyWorkManagerDatabase } from '../db/database';
import { formatBytes, triggerBlobDownload } from './fileStorage';

function escapeCsvCell(val: unknown): string {
  const str = String(val ?? '');
  if (str.includes(',') || str.includes('"') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export async function exportToExcel(targetDb: MyWorkManagerDatabase = db): Promise<string> {
  const [projects, customers, payments, attachments, issues, schedules, notes] = await Promise.all([
    targetDb.projects.toArray(),
    targetDb.customers.toArray(),
    targetDb.payments.toArray(),
    targetDb.attachments.toArray(),
    targetDb.issues.toArray(),
    targetDb.schedules.toArray(),
    targetDb.notes.toArray(),
  ]);

  const customerMap = new Map(customers.map((c) => [c.id, c.name]));
  const projectMap = new Map(projects.map((p) => [p.id, p.title]));

  const wb = XLSX.utils.book_new();

  const totalBudget = projects.reduce((s, p) => s + p.budgetAmount, 0);
  const totalPaid = payments.filter((p) => p.status === 'paid').reduce((s, p) => s + p.amount, 0);

  const summaryRows = [
    { Metric: 'Exported At', Value: new Date().toISOString() },
    { Metric: 'Total Projects', Value: projects.length },
    { Metric: 'Total Customers', Value: customers.length },
    { Metric: 'Total Contract Value', Value: totalBudget },
    { Metric: 'Total Collected (Paid)', Value: totalPaid },
    { Metric: 'Outstanding Balance', Value: Math.max(0, totalBudget - totalPaid) },
    { Metric: 'Total Attachments', Value: attachments.length },
    { Metric: 'Attachment Storage', Value: formatBytes(attachments.reduce((s, a) => s + a.fileSize, 0)) },
  ];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summaryRows), 'Summary');

  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(
      projects.map((p) => {
        const paid = payments
          .filter((pay) => pay.projectId === p.id && pay.status === 'paid')
          .reduce((s, pay) => s + pay.amount, 0);
        return {
          ID: p.id,
          Title: p.title,
          Customer: customerMap.get(p.customerId) || 'Unassigned',
          Status: p.status,
          Budget: p.budgetAmount,
          Paid: paid,
          Balance: Math.max(0, p.budgetAmount - paid),
          StartDate: p.startDate,
          DueDate: p.dueDate,
        };
      })
    ),
    'Projects'
  );

  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(
      customers.map((c) => ({
        ID: c.id,
        Name: c.name,
        Company: c.company,
        Email: c.email,
        Phone: c.phone,
        Address: c.address,
      }))
    ),
    'Customers'
  );

  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(
      payments.map((pay) => ({
        ID: pay.id,
        Project: projectMap.get(pay.projectId) || pay.projectId,
        Customer: customerMap.get(pay.customerId) || pay.customerId,
        Amount: pay.amount,
        Date: pay.paymentDate,
        Method: pay.method,
        Status: pay.status,
        Reference: pay.reference,
        Notes: pay.notes,
      }))
    ),
    'Payments'
  );

  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(
      attachments.map((a) => ({
        AttachmentID: a.attachmentId,
        Project: projectMap.get(a.projectId) || a.projectId,
        FileName: a.originalFileName,
        DisplayName: a.displayName,
        MimeType: a.mimeType,
        SizeBytes: a.fileSize,
        UploadDate: a.uploadDate,
        SHA256: a.sha256,
      }))
    ),
    'Attachments'
  );

  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(issues), 'Issues');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(schedules), 'Schedules');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(notes), 'Notes');

  const arrayBuffer = XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer;
  const blob = new Blob([arrayBuffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const fileName = `MyWorkManager_Export_${new Date().toISOString().slice(0, 10)}.xlsx`;
  triggerBlobDownload(blob, fileName);

  await logActivity('backup', 'excel', 'export', `Exported Excel workbook "${fileName}"`, targetDb);
  return fileName;
}

export async function exportToCsv(targetDb: MyWorkManagerDatabase = db): Promise<string> {
  const [projects, customers, payments] = await Promise.all([
    targetDb.projects.toArray(),
    targetDb.customers.toArray(),
    targetDb.payments.toArray(),
  ]);

  const customerMap = new Map(customers.map((c) => [c.id, c.name]));
  const projectMap = new Map(projects.map((p) => [p.id, p.title]));

  const headers = [
    'RecordType',
    'ID',
    'Project',
    'Customer',
    'Status',
    'Amount',
    'Date',
    'MethodOrDueDate',
    'ReferenceOrDescription',
  ];

  const rows: string[][] = [headers];

  for (const p of projects) {
    rows.push([
      'PROJECT',
      p.id,
      p.title,
      customerMap.get(p.customerId) || '',
      p.status,
      p.budgetAmount.toFixed(2),
      p.startDate,
      p.dueDate,
      p.description,
    ]);
  }

  for (const pay of payments) {
    rows.push([
      'PAYMENT',
      pay.id,
      projectMap.get(pay.projectId) || pay.projectId,
      customerMap.get(pay.customerId) || pay.customerId,
      pay.status,
      pay.amount.toFixed(2),
      pay.paymentDate,
      pay.method,
      `${pay.reference} ${pay.notes}`.trim(),
    ]);
  }

  const csvContent = rows.map((r) => r.map(escapeCsvCell).join(',')).join('\r\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const fileName = `MyWorkManager_Ledger_${new Date().toISOString().slice(0, 10)}.csv`;
  triggerBlobDownload(blob, fileName);

  await logActivity('backup', 'csv', 'export', `Exported CSV ledger "${fileName}"`, targetDb);
  return fileName;
}

export async function exportToPdf(targetDb: MyWorkManagerDatabase = db): Promise<string> {
  const [projects, customers, payments, attachments, businessName, currency] = await Promise.all([
    targetDb.projects.toArray(),
    targetDb.customers.toArray(),
    targetDb.payments.toArray(),
    targetDb.attachments.toArray(),
    getSetting('businessName', 'My Personal Studio', targetDb),
    getSetting('currency', 'USD', targetDb),
  ]);

  const customerMap = new Map(customers.map((c) => [c.id, c.name]));
  const projectMap = new Map(projects.map((p) => [p.id, p.title]));

  const totalBudget = projects.reduce((s, p) => s + p.budgetAmount, 0);
  const totalPaid = payments.filter((p) => p.status === 'paid').reduce((s, p) => s + p.amount, 0);
  const totalAttachmentBytes = attachments.reduce((s, a) => s + a.fileSize, 0);

  const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
  doc.setFontSize(18);
  doc.text('My Work Manager — Local Business Report', 40, 48);
  doc.setFontSize(10);
  doc.setTextColor(100);
  doc.text(
    `${businessName}  |  Generated: ${new Date().toLocaleString()}  |  Currency: ${currency}`,
    40,
    66
  );

  doc.setTextColor(20);
  doc.setFontSize(11);
  doc.text(
    `Projects: ${projects.length}   |   Customers: ${customers.length}   |   Contract Total: ${currency} ${totalBudget.toFixed(2)}   |   Collected: ${currency} ${totalPaid.toFixed(2)}`,
    40,
    92
  );
  doc.text(
    `Stored Attachments: ${attachments.length} (${formatBytes(totalAttachmentBytes)})`,
    40,
    110
  );

  autoTable(doc, {
    startY: 130,
    head: [['Project', 'Customer', 'Status', 'Budget', 'Paid', 'Due Date']],
    body: projects.map((p) => {
      const paid = payments
        .filter((pay) => pay.projectId === p.id && pay.status === 'paid')
        .reduce((s, pay) => s + pay.amount, 0);
      return [
        p.title,
        customerMap.get(p.customerId) || '—',
        p.status,
        `${currency} ${p.budgetAmount.toFixed(2)}`,
        `${currency} ${paid.toFixed(2)}`,
        p.dueDate || '—',
      ];
    }),
    styles: { fontSize: 8.5 },
    headStyles: { fillColor: [15, 23, 42] },
  });

  const afterProjectsY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 220;

  autoTable(doc, {
    startY: afterProjectsY + 24,
    head: [['Date', 'Project', 'Status', 'Method', 'Reference', 'Amount']],
    body: payments.map((pay) => [
      pay.paymentDate,
      projectMap.get(pay.projectId) || pay.projectId,
      pay.status,
      pay.method,
      pay.reference || '—',
      `${currency} ${pay.amount.toFixed(2)}`,
    ]),
    styles: { fontSize: 8.5 },
    headStyles: { fillColor: [30, 41, 59] },
  });

  const fileName = `MyWorkManager_Report_${new Date().toISOString().slice(0, 10)}.pdf`;
  doc.save(fileName);

  await logActivity('backup', 'pdf', 'export', `Exported PDF report "${fileName}"`, targetDb);
  return fileName;
}
