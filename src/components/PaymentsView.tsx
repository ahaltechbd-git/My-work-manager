import React, { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { CreditCard, Edit3, Plus, Search, Trash2, X } from 'lucide-react';
import { createId, db, logActivity } from '../db/database';
import type { Payment, PaymentMethod, PaymentStatus } from '../db/types';
import { ConfirmDialog } from './ConfirmDialog';

interface PaymentsViewProps {
  currency: string;
}

const METHOD_LABELS: Record<PaymentMethod, string> = {
  bank_transfer: 'Bank Transfer',
  cash: 'Cash',
  card: 'Card',
  check: 'Check',
  mobile_money: 'Mobile Money',
  other: 'Other',
};

const STATUS_STYLES: Record<PaymentStatus, string> = {
  paid: 'text-emerald-600 dark:text-emerald-400',
  partial: 'text-sky-600 dark:text-sky-400',
  pending: 'text-amber-600 dark:text-amber-400',
  refunded: 'text-red-600 dark:text-red-400',
};

export const PaymentsView: React.FC<PaymentsViewProps> = ({ currency }) => {
  const payments = useLiveQuery(() => db.payments.orderBy('paymentDate').reverse().toArray(), []) ?? [];
  const projects = useLiveQuery(() => db.projects.orderBy('title').toArray(), []) ?? [];
  const customers = useLiveQuery(() => db.customers.orderBy('name').toArray(), []) ?? [];

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<PaymentStatus | 'all'>('all');
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<Payment | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const [projectId, setProjectId] = useState('');
  const [amount, setAmount] = useState('');
  const [paymentDate, setPaymentDate] = useState(new Date().toISOString().slice(0, 10));
  const [method, setMethod] = useState<PaymentMethod>('bank_transfer');
  const [status, setStatus] = useState<PaymentStatus>('paid');
  const [reference, setReference] = useState('');
  const [notes, setNotes] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const projectMap = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);
  const customerMap = useMemo(() => new Map(customers.map((c) => [c.id, c.name])), [customers]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return payments.filter((pay) => {
      if (statusFilter !== 'all' && pay.status !== statusFilter) return false;
      if (q) {
        const pTitle = (projectMap.get(pay.projectId)?.title || '').toLowerCase();
        const cName = (customerMap.get(pay.customerId) || '').toLowerCase();
        return (
          pTitle.includes(q) ||
          cName.includes(q) ||
          pay.reference.toLowerCase().includes(q) ||
          pay.notes.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [payments, statusFilter, searchQuery, projectMap, customerMap]);

  const totals = useMemo(() => {
    const collected = payments
      .filter((p) => p.status === 'paid' || p.status === 'partial')
      .reduce((s, p) => s + p.amount, 0);
    const pending = payments.filter((p) => p.status === 'pending').reduce((s, p) => s + p.amount, 0);
    const refunded = payments.filter((p) => p.status === 'refunded').reduce((s, p) => s + p.amount, 0);
    return { collected, pending, refunded };
  }, [payments]);

  const openCreate = () => {
    setEditing(null);
    setProjectId(projects[0]?.id || '');
    setAmount('');
    setPaymentDate(new Date().toISOString().slice(0, 10));
    setMethod('bank_transfer');
    setStatus('paid');
    setReference('');
    setNotes('');
    setFormError(null);
    setShowForm(true);
  };

  const openEdit = (pay: Payment) => {
    setEditing(pay);
    setProjectId(pay.projectId);
    setAmount(String(pay.amount));
    setPaymentDate(pay.paymentDate);
    setMethod(pay.method);
    setStatus(pay.status);
    setReference(pay.reference);
    setNotes(pay.notes);
    setFormError(null);
    setShowForm(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!projectId) {
      setFormError('Select a project for this payment.');
      return;
    }
    const parsedAmount = Number(amount);
    if (Number.isNaN(parsedAmount) || parsedAmount <= 0) {
      setFormError('Amount must be greater than zero.');
      return;
    }

    const proj = projectMap.get(projectId);
    const resolvedCustomerId = proj?.customerId || '';
    const now = new Date().toISOString();

    await db.transaction('rw', [db.payments, db.projects, db.activityLogs], async () => {
      if (editing) {
        await db.payments.update(editing.id, {
          projectId,
          customerId: resolvedCustomerId,
          amount: parsedAmount,
          paymentDate,
          method,
          status,
          reference: reference.trim(),
          notes: notes.trim(),
          updatedAt: now,
        });
        await logActivity(
          'payment',
          editing.id,
          'update',
          `Updated payment of ${currency} ${parsedAmount.toFixed(2)} (${status})`
        );
      } else {
        const id = createId('pay');
        await db.payments.add({
          id,
          projectId,
          customerId: resolvedCustomerId,
          amount: parsedAmount,
          paymentDate,
          method,
          status,
          reference: reference.trim(),
          notes: notes.trim(),
          createdAt: now,
          updatedAt: now,
        });
        await logActivity(
          'payment',
          id,
          'create',
          `Recorded payment of ${currency} ${parsedAmount.toFixed(2)} for "${proj?.title || projectId}"`
        );
      }
      if (proj) {
        await db.projects.update(proj.id, { updatedAt: now });
      }
    });

    setShowForm(false);
  };

  const handleDelete = async () => {
    if (!confirmDeleteId) return;
    await db.transaction('rw', [db.payments, db.activityLogs], async () => {
      const existing = await db.payments.get(confirmDeleteId);
      if (!existing) return;
      await db.payments.delete(confirmDeleteId);
      await logActivity(
        'payment',
        confirmDeleteId,
        'delete',
        `Deleted payment record ${existing.reference || existing.id} (${currency} ${existing.amount.toFixed(2)})`
      );
    });
    setConfirmDeleteId(null);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
            Payments & Financial Ledger
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Track received deposits, milestone installments, and pending invoices locally.
          </p>
        </div>
        <button
          type="button"
          onClick={openCreate}
          disabled={projects.length === 0}
          className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-sky-600 dark:hover:bg-sky-500 whitespace-nowrap shrink-0"
        >
          <Plus className="h-4 w-4" />
          Record Payment
        </button>
      </div>

      {/* Summary Strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-xs text-slate-500 dark:text-slate-400">Collected Revenue</div>
          <div className="mt-1 font-mono text-xl font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
            {currency} {totals.collected.toLocaleString(undefined, { minimumFractionDigits: 2 })}
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-xs text-slate-500 dark:text-slate-400">Pending Invoices</div>
          <div className="mt-1 font-mono text-xl font-semibold tabular-nums text-amber-600 dark:text-amber-400">
            {currency} {totals.pending.toLocaleString(undefined, { minimumFractionDigits: 2 })}
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-xs text-slate-500 dark:text-slate-400">Refunded</div>
          <div className="mt-1 font-mono text-xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
            {currency} {totals.refunded.toLocaleString(undefined, { minimumFractionDigits: 2 })}
          </div>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800 dark:bg-slate-900">
        <div className="relative max-w-xs flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search project, reference, notes..."
            className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pr-3 pl-9 text-sm focus:border-slate-900 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950"
          />
        </div>
        <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
          {(['all', 'paid', 'partial', 'pending', 'refunded'] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`rounded-md px-2.5 py-1 text-xs font-medium capitalize transition-colors whitespace-nowrap shrink-0 ${
                statusFilter === st
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-950 dark:text-slate-100'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
              }`}
            >
              {st}
            </button>
          ))}
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-xl border border-slate-200 bg-white px-6 py-14 text-center dark:border-slate-800 dark:bg-slate-900">
          <CreditCard className="h-9 w-9 text-slate-300 dark:text-slate-600" />
          <p className="mt-3 text-sm font-medium text-slate-900 dark:text-slate-100">
            No payment records found
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {projects.length === 0
              ? 'Create a project first before recording financial transactions.'
              : 'Record a payment to track project revenue and outstanding balances.'}
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500 dark:border-slate-800 dark:bg-slate-950/50 dark:text-slate-400">
                <th className="px-4 py-3">Date</th>
                <th className="px-3 py-3">Project & Client</th>
                <th className="px-3 py-3">Method & Reference</th>
                <th className="px-3 py-3">Status</th>
                <th className="px-3 py-3 text-right">Amount</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {filtered.map((pay) => (
                <tr key={pay.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                  <td className="px-4 py-3 font-mono text-xs tabular-nums text-slate-600 dark:text-slate-300">
                    {pay.paymentDate}
                  </td>
                  <td className="px-3 py-3">
                    <div className="font-medium text-slate-900 dark:text-slate-100">
                      {projectMap.get(pay.projectId)?.title || 'Deleted Project'}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      {customerMap.get(pay.customerId) || 'Personal'}
                    </div>
                  </td>
                  <td className="px-3 py-3 text-xs text-slate-600 dark:text-slate-300">
                    <div>{METHOD_LABELS[pay.method]}</div>
                    <div className="font-mono text-slate-400">{pay.reference || '—'}</div>
                  </td>
                  <td className="px-3 py-3 text-xs">
                    <span className={`font-medium capitalize ${STATUS_STYLES[pay.status]}`}>{pay.status}</span>
                  </td>
                  <td className="px-3 py-3 text-right font-mono text-xs font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    {currency} {pay.amount.toFixed(2)}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => openEdit(pay)}
                        className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:hover:bg-slate-800 dark:hover:text-slate-100"
                        title="Edit payment"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(pay.id)}
                        className="rounded-md p-1.5 text-slate-500 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40 dark:hover:text-red-400"
                        title="Delete payment"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {showForm && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-lg rounded-xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                {editing ? 'Edit Payment Record' : 'Record Payment'}
              </h3>
              <button
                type="button"
                onClick={() => setShowForm(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleSave} className="mt-4 space-y-3.5">
              {formError && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">
                  {formError}
                </div>
              )}

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Project
                </label>
                <select
                  value={projectId}
                  onChange={(e) => setProjectId(e.target.value)}
                  required
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                >
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.title}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Amount ({currency})
                  </label>
                  <input
                    type="number"
                    min="0.01"
                    step="0.01"
                    required
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-sm dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Payment Date
                  </label>
                  <input
                    type="date"
                    required
                    value={paymentDate}
                    onChange={(e) => setPaymentDate(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Method
                  </label>
                  <select
                    value={method}
                    onChange={(e) => setMethod(e.target.value as PaymentMethod)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                  >
                    {Object.entries(METHOD_LABELS).map(([k, label]) => (
                      <option key={k} value={k}>
                        {label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Status
                  </label>
                  <select
                    value={status}
                    onChange={(e) => setStatus(e.target.value as PaymentStatus)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                  >
                    <option value="paid">Paid</option>
                    <option value="partial">Partial</option>
                    <option value="pending">Pending</option>
                    <option value="refunded">Refunded</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Reference / Invoice #
                </label>
                <input
                  type="text"
                  value={reference}
                  onChange={(e) => setReference(e.target.value)}
                  placeholder="e.g. INV-2026-041"
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Notes
                </label>
                <textarea
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                />
              </div>

              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setShowForm(false)}
                  className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700 dark:border-slate-700 dark:text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white dark:bg-sky-600"
                >
                  {editing ? 'Save Changes' : 'Record Payment'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={confirmDeleteId !== null}
        title="Delete Payment Record"
        message="Permanently delete this financial payment record from MyWorkManagerDB? Project balance totals will recalculate immediately."
        confirmLabel="Delete Payment"
        onConfirm={handleDelete}
        onCancel={() => setConfirmDeleteId(null)}
      />
    </div>
  );
};
