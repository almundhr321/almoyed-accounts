import Dexie, { Table } from 'dexie';

export type AccountRole = 'supplier' | 'buyer' | 'cashbox' | 'commission' | 'customer';
export type TxType =
  | 'SALE_DEBIT_BUYER'
  | 'SALE_CREDIT_SUPPLIER'
  | 'COMMISSION_INCOME'
  | 'RECEIPT_CASH'
  | 'RECEIPT_OTHER'
  | 'PAYMENT_CASH'
  | 'PAYMENT_OTHER'
  | 'VOID_REVERSAL';

export interface AccountRecord {
  id: string;
  role: AccountRole;
  name: string;
  phone?: string;
  address?: string;
  notes?: string;
  archived?: boolean;
  createdAt: string;
}

export interface SaleItemInput {
  supplierId: string;
  itemName?: string;
  qty: number;
  unitPrice: number;
}

export interface SaleRecord {
  id: string;
  date: string;
  buyerId: string;
  commissionRateBps: number;
  items: SaleItemInput[];
  totalAmount: number;
  commissionAmount: number;
  notes?: string;
  voided?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface VoucherRecord {
  id: string;
  voucherNo: string;
  kind: 'receipt' | 'payment';
  accountId: string;
  amount: number;
  method: 'cash' | 'transfer' | 'other';
  date: string;
  description: string;
  notes?: string;
  voided?: boolean;
  reversesVoucherId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface LedgerTransaction {
  id: string;
  txKey: string;
  accountId: string;
  type: TxType;
  amount: number;
  signedBalanceDelta: number;
  cashDelta: number;
  date: string;
  referenceId: string;
  status: 'posted' | 'voided';
  createdAt: string;
}

export interface SettingsRecord {
  id: 'app_settings';
  businessName: string;
  ownerName: string;
  currency: string;
  commissionRatePercent: number;
  commissionRounding: 'round' | 'floor' | 'ceil';
  openingCashBalance: number;
  darkMode: boolean;
}

export interface SyncQueueItem {
  id: string;
  entity: 'accounts' | 'sales' | 'vouchers' | 'settings';
  entityId: string;
  operation: 'create' | 'update' | 'void';
  payload: unknown;
  status: 'pending' | 'synced' | 'conflict';
  createdAt: string;
}

export interface AuditLogRecord {
  id: string;
  action: string;
  entity: string;
  entityId: string;
  detail: string;
  createdAt: string;
}

export class AlmoyedDatabase extends Dexie {
  accounts!: Table<AccountRecord, string>;
  sales!: Table<SaleRecord, string>;
  vouchers!: Table<VoucherRecord, string>;
  transactions!: Table<LedgerTransaction, string>;
  settings!: Table<SettingsRecord, string>;
  syncQueue!: Table<SyncQueueItem, string>;
  auditLogs!: Table<AuditLogRecord, string>;

  constructor() {
    super('almoyed_muraisi_db');
    this.version(1).stores({
      accounts: 'id, role, name, archived',
      sales: 'id, date, buyerId, voided',
      vouchers: 'id, voucherNo, kind, accountId, date, voided',
      transactions: 'id, &txKey, accountId, type, date, referenceId, status',
      settings: 'id',
      syncQueue: 'id, entity, status, createdAt',
      auditLogs: 'id, entity, entityId, createdAt',
    });
  }
}

export const db = new AlmoyedDatabase();
