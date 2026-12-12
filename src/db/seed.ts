import { createId, db, ensureDefaultSettings, logActivity, type MyWorkManagerDatabase } from './database';
import type { Customer, Issue, NoteItem, Payment, Project, ScheduleItem } from './types';
import { computeBlobSha256 } from '../services/cryptoUtils';

export async function loadSampleBusinessData(targetDb: MyWorkManagerDatabase = db): Promise<void> {
  const existingProjects = await targetDb.projects.count();
  if (existingProjects > 0) {
    throw new Error('Sample data can only be loaded into an empty workspace.');
  }

  await ensureDefaultSettings(targetDb);

  const now = new Date();
  const isoDaysAgo = (days: number) => new Date(now.getTime() - days * 86400000).toISOString();
  const dateDaysAgo = (days: number) => isoDaysAgo(days).slice(0, 10);
  const dateDaysAhead = (days: number) => new Date(now.getTime() + days * 86400000).toISOString().slice(0, 10);

  const c1: Customer = {
    id: createId('cust'),
    name: 'Elena Vance',
    company: 'Northwind Architectural Studio',
    email: 'elena@northwindarch.local',
    phone: '+1 (555) 234-8812',
    address: '410 Alder Street, Portland, OR',
    notes: 'Prefers milestone invoicing and PDF deliverable summaries.',
    createdAt: isoDaysAgo(45),
    updatedAt: isoDaysAgo(10),
  };

  const c2: Customer = {
    id: createId('cust'),
    name: 'Marcus Chen',
    company: 'Harborline Logistics',
    email: 'm.chen@harborline.local',
    phone: '+1 (555) 890-3341',
    address: '88 Pier Avenue, Seattle, WA',
    notes: 'Quarterly fleet audit and warehouse inventory portal.',
    createdAt: isoDaysAgo(30),
    updatedAt: isoDaysAgo(5),
  };

  const p1: Project = {
    id: createId('proj'),
    customerId: c1.id,
    title: 'Studio Client Portal & Asset Vault',
    description: 'Custom blueprint tracking, permit documents, and client milestone approvals.',
    status: 'active',
    budgetAmount: 6800,
    startDate: dateDaysAgo(35),
    dueDate: dateDaysAhead(14),
    createdAt: isoDaysAgo(35),
    updatedAt: isoDaysAgo(2),
  };

  const p2: Project = {
    id: createId('proj'),
    customerId: c2.id,
    title: 'Warehouse Dispatch Ledger Redesign',
    description: 'Offline-capable dispatch workflow with CSV manifest exports and dock scheduling.',
    status: 'active',
    budgetAmount: 4500,
    startDate: dateDaysAgo(20),
    dueDate: dateDaysAhead(28),
    createdAt: isoDaysAgo(20),
    updatedAt: isoDaysAgo(1),
  };

  const p3: Project = {
    id: createId('proj'),
    customerId: c1.id,
    title: 'Permit Archive Migration',
    description: 'Digitization and indexing of historical county zoning PDFs.',
    status: 'completed',
    budgetAmount: 2200,
    startDate: dateDaysAgo(60),
    dueDate: dateDaysAgo(15),
    createdAt: isoDaysAgo(60),
    updatedAt: isoDaysAgo(15),
  };

  const payments: Payment[] = [
    {
      id: createId('pay'),
      projectId: p1.id,
      customerId: c1.id,
      amount: 3400,
      paymentDate: dateDaysAgo(30),
      method: 'bank_transfer',
      status: 'paid',
      reference: 'ACH-2026-0841',
      notes: '50% initial project deposit',
      createdAt: isoDaysAgo(30),
      updatedAt: isoDaysAgo(30),
    },
    {
      id: createId('pay'),
      projectId: p1.id,
      customerId: c1.id,
      amount: 1700,
      paymentDate: dateDaysAgo(7),
      method: 'bank_transfer',
      status: 'paid',
      reference: 'ACH-2026-0912',
      notes: 'Milestone 2 engineering sign-off',
      createdAt: isoDaysAgo(7),
      updatedAt: isoDaysAgo(7),
    },
    {
      id: createId('pay'),
      projectId: p2.id,
      customerId: c2.id,
      amount: 2250,
      paymentDate: dateDaysAgo(18),
      method: 'card',
      status: 'paid',
      reference: 'INV-4410-DEP',
      notes: 'Retainer deposit',
      createdAt: isoDaysAgo(18),
      updatedAt: isoDaysAgo(18),
    },
    {
      id: createId('pay'),
      projectId: p3.id,
      customerId: c1.id,
      amount: 2200,
      paymentDate: dateDaysAgo(15),
      method: 'check',
      status: 'paid',
      reference: 'CHK-1094',
      notes: 'Final settlement upon delivery',
      createdAt: isoDaysAgo(15),
      updatedAt: isoDaysAgo(15),
    },
  ];

  const issues: Issue[] = [
    {
      id: createId('iss'),
      projectId: p1.id,
      title: 'Verify multi-page CAD PDF rendering on mobile viewports',
      description: 'Ensure landscape architectural sheets scale without horizontal clipping.',
      status: 'in_progress',
      priority: 'high',
      dueDate: dateDaysAhead(5),
      createdAt: isoDaysAgo(4),
      updatedAt: isoDaysAgo(1),
    },
    {
      id: createId('iss'),
      projectId: p2.id,
      title: 'Confirm CSV column delimiter for legacy scanner import',
      description: 'Dock scanner exports UTF-8 CSV with semicolon option.',
      status: 'open',
      priority: 'medium',
      dueDate: dateDaysAhead(9),
      createdAt: isoDaysAgo(3),
      updatedAt: isoDaysAgo(3),
    },
  ];

  const schedules: ScheduleItem[] = [
    {
      id: createId('sch'),
      projectId: p1.id,
      title: 'Milestone 3 Design & File Vault Walkthrough',
      description: 'Review attachment search and PDF preview flow with Elena.',
      scheduledDate: dateDaysAhead(3),
      scheduledTime: '10:30',
      durationMinutes: 45,
      status: 'scheduled',
      createdAt: isoDaysAgo(2),
      updatedAt: isoDaysAgo(2),
    },
    {
      id: createId('sch'),
      projectId: p2.id,
      title: 'Warehouse Floor Tablet Offline Test',
      description: 'Test PWA offline mode on Android tablet at Pier 88.',
      scheduledDate: dateDaysAhead(7),
      scheduledTime: '14:00',
      durationMinutes: 60,
      status: 'scheduled',
      createdAt: isoDaysAgo(1),
      updatedAt: isoDaysAgo(1),
    },
  ];

  const notes: NoteItem[] = [
    {
      id: createId('note'),
      projectId: p1.id,
      title: 'Client Deliverable Checklist',
      content: '1. Signed scope agreement\n2. Final asset package\n3. Full local archive export (.mwmbak)',
      pinned: 1,
      createdAt: isoDaysAgo(12),
      updatedAt: isoDaysAgo(1),
    },
    {
      id: createId('note'),
      projectId: p2.id,
      title: 'Dispatch Bay Hardware Specs',
      content: 'Android 14 rugged tablets running Chromium PWA in standalone mode.',
      pinned: 0,
      createdAt: isoDaysAgo(6),
      updatedAt: isoDaysAgo(6),
    },
  ];

  // Create two genuine sample Blob attachments (TXT and CSV) stored directly in IndexedDB
  const scopeText =
    'Northwind Architectural Studio — Project Scope Summary\n\n' +
    'Deliverables:\n- Local document repository\n- Milestone payment tracking\n- Offline archive exports\n';
  const scopeBlob = new Blob([scopeText], { type: 'text/plain' });
  const scopeSha = await computeBlobSha256(scopeBlob);

  const manifestCsv =
    'bay,carrier,window,status\n' +
    'Bay-01,Pacific Freight,08:00-10:00,Ready\n' +
    'Bay-02,Cascade Express,10:30-12:00,Scheduled\n';
  const csvBlob = new Blob([manifestCsv], { type: 'text/csv' });
  const csvSha = await computeBlobSha256(csvBlob);

  await targetDb.transaction(
    'rw',
    [
      targetDb.customers,
      targetDb.projects,
      targetDb.payments,
      targetDb.attachments,
      targetDb.issues,
      targetDb.schedules,
      targetDb.notes,
      targetDb.activityLogs,
    ],
    async () => {
      await targetDb.customers.bulkAdd([c1, c2]);
      await targetDb.projects.bulkAdd([p1, p2, p3]);
      await targetDb.payments.bulkAdd(payments);
      await targetDb.issues.bulkAdd(issues);
      await targetDb.schedules.bulkAdd(schedules);
      await targetDb.notes.bulkAdd(notes);
      await targetDb.attachments.bulkAdd([
        {
          attachmentId: createId('att'),
          projectId: p1.id,
          originalFileName: 'northwind_scope_summary.txt',
          displayName: 'Northwind Scope Summary',
          mimeType: 'text/plain',
          fileSize: scopeBlob.size,
          uploadDate: isoDaysAgo(25),
          fileBlob: scopeBlob,
          description: 'Signed scope outline for Studio Client Portal',
          sha256: scopeSha,
        },
        {
          attachmentId: createId('att'),
          projectId: p2.id,
          originalFileName: 'dock_dispatch_template.csv',
          displayName: 'Dock Dispatch Template',
          mimeType: 'text/csv',
          fileSize: csvBlob.size,
          uploadDate: isoDaysAgo(10),
          fileBlob: csvBlob,
          description: 'Sample CSV dispatch manifest for Bay 01–02',
          sha256: csvSha,
        },
      ]);

      await logActivity('system', 'workspace', 'create', 'Loaded sample business workspace records', targetDb);
    }
  );
}
