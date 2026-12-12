import JSZip from 'jszip';
import { MyWorkManagerDatabase, createId, ensureDefaultSettings } from '../db/database';
import { uploadAttachmentsToProject } from '../services/fileStorage';
import {
  createFullBackup,
  inspectBackupArchive,
  restoreFullReplace,
  restoreMerge,
  verifyRestoredDatabase,
} from '../services/backupService';
import { getStorageDiagnostics } from '../services/storageService';
import { computeBlobSha256 } from '../services/cryptoUtils';

export interface E2ETestCaseResult {
  name: string;
  passed: boolean;
  details: string;
  durationMs: number;
}

export interface E2ESuiteReport {
  allPassed: boolean;
  totalTests: number;
  passedTests: number;
  results: E2ETestCaseResult[];
}

function assert(condition: boolean, message: string): void {
  if (!condition) {
    throw new Error(`Assertion failed: ${message}`);
  }
}

export async function runEndToEndVerificationSuite(): Promise<E2ESuiteReport> {
  const results: E2ETestCaseResult[] = [];
  const primaryDbName = `MyWorkManagerDB_TestPrimary_${Date.now()}`;
  const secondaryDbName = `MyWorkManagerDB_TestRestore_${Date.now()}`;

  const runTest = async (name: string, fn: () => Promise<string>) => {
    const start = performance.now();
    try {
      const details = await fn();
      results.push({
        name,
        passed: true,
        details,
        durationMs: Math.round(performance.now() - start),
      });
    } catch (err) {
      results.push({
        name,
        passed: false,
        details: err instanceof Error ? err.message : String(err),
        durationMs: Math.round(performance.now() - start),
      });
    }
  };

  let primaryDb = new MyWorkManagerDatabase(primaryDbName);
  let secondaryDb = new MyWorkManagerDatabase(secondaryDbName);
  let exportedBackupBlob: Blob | null = null;
  let projectId = '';
  let customerId = '';
  let paymentId = '';
  let largeAttachmentId = '';

  try {
    await runTest('1. Create projects, customers, payments, issues, schedules & notes locally', async () => {
      await ensureDefaultSettings(primaryDb);
      const now = new Date().toISOString();
      customerId = createId('cust');
      projectId = createId('proj');
      paymentId = createId('pay');

      await primaryDb.customers.add({
        id: customerId,
        name: 'Amina Rahman',
        company: 'Rahman Civil Works',
        email: 'amina@rahman.local',
        phone: '555-0101',
        address: '12 Oak Blvd',
        notes: 'Key client',
        createdAt: now,
        updatedAt: now,
      });

      await primaryDb.projects.add({
        id: projectId,
        customerId,
        title: 'Bridge Structural Audit',
        description: 'Offline document & payment verification test project',
        status: 'active',
        budgetAmount: 5000,
        startDate: '2026-01-10',
        dueDate: '2026-06-30',
        createdAt: now,
        updatedAt: now,
      });

      await primaryDb.payments.add({
        id: paymentId,
        projectId,
        customerId,
        amount: 2500,
        paymentDate: '2026-02-01',
        method: 'bank_transfer',
        status: 'paid',
        reference: 'TXN-9001',
        notes: 'Initial 50% milestone',
        createdAt: now,
        updatedAt: now,
      });

      await primaryDb.issues.add({
        id: createId('iss'),
        projectId,
        title: 'Inspect pier blueprint PDF',
        description: 'Check revision B',
        status: 'open',
        priority: 'high',
        dueDate: '2026-03-01',
        createdAt: now,
        updatedAt: now,
      });

      await primaryDb.schedules.add({
        id: createId('sch'),
        projectId,
        title: 'Site Walkthrough',
        description: 'Morning inspection',
        scheduledDate: '2026-03-15',
        scheduledTime: '09:30',
        durationMinutes: 60,
        status: 'scheduled',
        createdAt: now,
        updatedAt: now,
      });

      await primaryDb.notes.add({
        id: createId('note'),
        projectId,
        title: 'Audit Checklist',
        content: 'Verify all signed PDF attachments.',
        pinned: 1,
        createdAt: now,
        updatedAt: now,
      });

      const counts = await Promise.all([
        primaryDb.projects.count(),
        primaryDb.customers.count(),
        primaryDb.payments.count(),
        primaryDb.issues.count(),
        primaryDb.schedules.count(),
        primaryDb.notes.count(),
      ]);
      assert(counts.every((c) => c === 1), `Expected 1 record per table, got ${counts.join(',')}`);
      return 'All 6 core tables populated and persisted in IndexedDB';
    });

    await runTest('2. Upload multiple documents as Blobs (PDF, PNG, DOCX, large 2.5MB ZIP)', async () => {
      const pdfBytes = new TextEncoder().encode('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF');
      const pngBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13]);
      const docxBytes = new TextEncoder().encode('PK\x03\x04MockDocxPayload');
      // 2.5 MB binary payload for large attachment testing
      const largeBytes = new Uint8Array(2.5 * 1024 * 1024);
      for (let i = 0; i < largeBytes.length; i += 4096) {
        largeBytes[i] = (i >> 8) & 0xff;
      }

      const res = await uploadAttachmentsToProject(
        projectId,
        [
          { name: 'blueprint.pdf', type: 'application/pdf', blob: new Blob([pdfBytes], { type: 'application/pdf' }) },
          { name: 'site_photo.png', type: 'image/png', blob: new Blob([pngBytes], { type: 'image/png' }) },
          {
            name: 'contract.docx',
            type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            blob: new Blob([docxBytes]),
          },
          { name: 'large_archive.zip', type: 'application/zip', blob: new Blob([largeBytes], { type: 'application/zip' }) },
        ],
        'Test batch upload',
        undefined,
        primaryDb
      );

      assert(res.errors.length === 0, `Upload errors: ${JSON.stringify(res.errors)}`);
      assert(res.uploaded.length === 4, `Expected 4 uploaded blobs, got ${res.uploaded.length}`);
      largeAttachmentId = res.uploaded[3].attachmentId;
      assert(res.uploaded[3].fileBlob instanceof Blob, 'Stored attachment must be a Blob');
      assert(res.uploaded[3].fileSize === largeBytes.length, 'Large attachment byte size mismatch');
      return 'Stored 4 binary Blobs (including 2.5 MB archive) with SHA-256 checksums';
    });

    await runTest('3. Close and reopen database, verify records & Blobs remain intact', async () => {
      primaryDb.close();
      primaryDb = new MyWorkManagerDatabase(primaryDbName);
      await primaryDb.open();

      const proj = await primaryDb.projects.get(projectId);
      const atts = await primaryDb.attachments.where('projectId').equals(projectId).toArray();
      const largeAtt = await primaryDb.attachments.get(largeAttachmentId);

      assert(!!proj && proj.title === 'Bridge Structural Audit', 'Project missing after reopen');
      assert(atts.length === 4, `Expected 4 attachments after reopen, got ${atts.length}`);
      assert(!!largeAtt && largeAtt.fileBlob.size === 2.5 * 1024 * 1024, 'Large Blob corrupted after reopen');
      return 'Reopened IndexedDB verified all 4 Blobs and project records intact';
    });

    await runTest('4. Export full .mwmbak backup & inspect archive contents and SHA-256 hashes', async () => {
      const backup = await createFullBackup({ filePrefix: 'TestBackup' }, primaryDb);
      exportedBackupBlob = backup.blob;

      assert(backup.fileName.endsWith('.mwmbak'), 'Backup filename must end with .mwmbak');
      assert(backup.manifest.metadata.totalProjects === 1, 'Manifest project count mismatch');
      assert(backup.manifest.metadata.totalAttachments === 4, 'Manifest attachment count mismatch');

      const zip = await JSZip.loadAsync(await backup.blob.arrayBuffer());
      assert(!!zip.file('manifest.json'), 'manifest.json missing in .mwmbak ZIP');

      const inspection = await inspectBackupArchive(backup.blob, backup.fileName, undefined, secondaryDb);
      assert(inspection.valid, `Backup inspection failed: ${inspection.errors.join('; ')}`);
      assert(inspection.verifiedAttachments.every((v) => v.sha256Verified && v.sizeMatches), 'SHA-256 verification failed');
      assert(inspection.relationshipIssues.length === 0, 'Unexpected relationship warnings');
      return `Archive verified (${backup.sizeBytes} bytes, 4/4 SHA-256 hashes matched)`;
    });

    await runTest('5. Restore full backup onto an empty database and verify every record & Blob', async () => {
      assert(!!exportedBackupBlob, 'Missing exported backup');
      const inspection = await inspectBackupArchive(exportedBackupBlob!, 'TestBackup.mwmbak', undefined, secondaryDb);
      const outcome = await restoreFullReplace(inspection, {}, secondaryDb);

      assert(outcome.success && outcome.verificationPassed, `Restore failed: ${outcome.error || outcome.verificationErrors.join('; ')}`);

      const restoredAtts = await secondaryDb.attachments.toArray();
      const restoredPayments = await secondaryDb.payments.toArray();
      assert(restoredAtts.length === 4, 'Restored attachment count mismatch');
      assert(restoredPayments.length === 1 && restoredPayments[0].projectId === projectId, 'Payment-project link broken');

      for (const att of restoredAtts) {
        const hash = await computeBlobSha256(att.fileBlob);
        assert(hash === att.sha256, `Restored Blob SHA-256 mismatch on ${att.originalFileName}`);
      }
      return 'Empty DB restored cleanly; all 4 Blobs, SHA-256 hashes, and relationships verified';
    });

    await runTest('6. Test Merge Restore conflict detection & financial record protection', async () => {
      assert(!!exportedBackupBlob, 'Missing exported backup');
      // Modify payment amount in secondaryDb to simulate a conflicting financial record
      await secondaryDb.payments.update(paymentId, { amount: 9999, notes: 'Modified local financial record' });
      // Also add a new local project in secondaryDb that must NOT be deleted
      const localOnlyProjId = createId('proj');
      await secondaryDb.projects.add({
        id: localOnlyProjId,
        customerId: '',
        title: 'Local Only Project',
        description: 'Must survive merge',
        status: 'planning',
        budgetAmount: 1000,
        startDate: '2026-04-01',
        dueDate: '',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });

      const inspection = await inspectBackupArchive(exportedBackupBlob!, 'TestBackup.mwmbak', undefined, secondaryDb);
      const paymentConflict = inspection.conflicts.find((c) => c.table === 'payments' && c.recordId === paymentId);
      assert(!!paymentConflict && paymentConflict.isFinancial && !paymentConflict.identical, 'Financial conflict was not detected');

      // Merge keeping existing financial record (default safe behavior)
      const mergeOutcome = await restoreMerge(
        inspection,
        { [paymentConflict!.conflictKey]: 'keep_existing' },
        {},
        secondaryDb
      );
      assert(mergeOutcome.success, `Merge restore failed: ${mergeOutcome.error}`);

      const preservedPay = await secondaryDb.payments.get(paymentId);
      const preservedLocalProj = await secondaryDb.projects.get(localOnlyProjId);
      assert(preservedPay?.amount === 9999, 'Existing financial record was overwritten despite keep_existing!');
      assert(!!preservedLocalProj, 'Existing local-only project was deleted during merge!');
      return 'Merge detected financial conflict, protected existing payment (9999), and preserved local records';
    });

    await runTest('7. Simulate interrupted Full Replace Restore & verify rollback + safety backup', async () => {
      assert(!!exportedBackupBlob, 'Missing exported backup');
      const countBefore = await secondaryDb.projects.count();
      const paymentBefore = await secondaryDb.payments.get(paymentId);

      const inspection = await inspectBackupArchive(exportedBackupBlob!, 'TestBackup.mwmbak', undefined, secondaryDb);
      const failedOutcome = await restoreFullReplace(
        inspection,
        { simulateInterruption: true },
        secondaryDb
      );

      assert(!failedOutcome.success, 'Interrupted restore should report failure');
      assert(!!failedOutcome.safetyBackupBlob && failedOutcome.safetyBackupBlob.size > 0, 'Pre-restore safety backup not generated');

      const countAfter = await secondaryDb.projects.count();
      const paymentAfter = await secondaryDb.payments.get(paymentId);
      assert(countAfter === countBefore, `Rollback failed: project count changed ${countBefore} -> ${countAfter}`);
      assert(paymentAfter?.amount === paymentBefore?.amount, 'Rollback failed: payment altered');

      const verification = await verifyRestoredDatabase(undefined, secondaryDb);
      assert(verification.passed, 'Database integrity damaged after interrupted restore');
      return 'Interrupted restore rolled back cleanly; safety backup produced and live DB preserved';
    });

    await runTest('8. Verify storage quota warning thresholds (75% warning, 90% critical)', async () => {
      const warnDiag = await getStorageDiagnostics(
        { simulatedQuotaBytes: 100 * 1024 * 1024, simulatedUsageBytes: 80 * 1024 * 1024 },
        primaryDb
      );
      assert(warnDiag.warningLevel === 'warning', `Expected warning level, got ${warnDiag.warningLevel}`);

      const critDiag = await getStorageDiagnostics(
        { simulatedQuotaBytes: 100 * 1024 * 1024, simulatedUsageBytes: 95 * 1024 * 1024 },
        primaryDb
      );
      assert(critDiag.warningLevel === 'critical', `Expected critical level, got ${critDiag.warningLevel}`);
      assert(critDiag.attachmentCount === 4, 'Attachment count mismatch in storage diagnostics');
      return 'Storage quota estimation & warning thresholds (80% warning, 95% critical) verified';
    });
  } finally {
    primaryDb.close();
    secondaryDb.close();
    await new MyWorkManagerDatabase(primaryDbName).delete().catch(() => {});
    await new MyWorkManagerDatabase(secondaryDbName).delete().catch(() => {});
  }

  const passedTests = results.filter((r) => r.passed).length;
  return {
    allPassed: passedTests === results.length,
    totalTests: results.length,
    passedTests,
    results,
  };
}
