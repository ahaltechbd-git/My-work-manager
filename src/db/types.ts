export type ProjectStatus = 'planning' | 'active' | 'on_hold' | 'completed' | 'cancelled';
export type PaymentStatus = 'paid' | 'pending' | 'partial' | 'refunded';
export type PaymentMethod = 'bank_transfer' | 'cash' | 'card' | 'check' | 'mobile_money' | 'other';
export type IssueStatus = 'open' | 'in_progress' | 'resolved' | 'closed';
export type IssuePriority = 'low' | 'medium' | 'high' | 'critical';
export type ScheduleStatus = 'scheduled' | 'completed' | 'missed' | 'cancelled';
export type BackupReminderFrequency = 'daily' | 'weekly' | 'monthly' | 'disabled';

export interface Customer {
  id: string;
  name: string;
  company: string;
  email: string;
  phone: string;
  address: string;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export interface Project {
  id: string;
  customerId: string;
  title: string;
  description: string;
  status: ProjectStatus;
  budgetAmount: number;
  startDate: string;
  dueDate: string;
  createdAt: string;
  updatedAt: string;
}

export interface Payment {
  id: string;
  projectId: string;
  customerId: string;
  amount: number;
  paymentDate: string;
  method: PaymentMethod;
  status: PaymentStatus;
  reference: string;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export interface AttachmentRecord {
  attachmentId: string;
  projectId: string;
  originalFileName: string;
  displayName: string;
  mimeType: string;
  fileSize: number;
  uploadDate: string;
  fileBlob: Blob;
  description: string;
  sha256: string;
}

export interface Issue {
  id: string;
  projectId: string;
  title: string;
  description: string;
  status: IssueStatus;
  priority: IssuePriority;
  dueDate: string;
  createdAt: string;
  updatedAt: string;
}

export interface ScheduleItem {
  id: string;
  projectId: string;
  title: string;
  description: string;
  scheduledDate: string;
  scheduledTime: string;
  durationMinutes: number;
  status: ScheduleStatus;
  createdAt: string;
  updatedAt: string;
}

export interface NoteItem {
  id: string;
  projectId: string;
  title: string;
  content: string;
  pinned: number; // 0 or 1 for IndexedDB indexing
  createdAt: string;
  updatedAt: string;
}

export interface AppSetting {
  id: string;
  key: string;
  value: string;
  updatedAt: string;
}

export interface ActivityLog {
  id: string;
  entityType:
    | 'project'
    | 'customer'
    | 'payment'
    | 'attachment'
    | 'issue'
    | 'schedule'
    | 'note'
    | 'setting'
    | 'backup'
    | 'restore'
    | 'system';
  entityId: string;
  action: 'create' | 'update' | 'delete' | 'backup' | 'restore' | 'export' | 'verify';
  summary: string;
  timestamp: string;
}

export interface ProjectFinancialSummary {
  project: Project;
  customerName: string;
  totalPaid: number;
  pendingAmount: number;
  balanceDue: number;
  collectionPercent: number;
  attachmentCount: number;
  openIssuesCount: number;
}
