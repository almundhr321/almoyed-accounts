import { AccountRecord, LedgerTransaction, SaleRecord, VoucherRecord } from '../db/database';

export function calcLineTotal(qty: number, unitPrice: number): number {
  const q = Math.round(qty);
  const p = Math.round(unitPrice);
  if (q <= 0 || p < 0) throw new Error('الكمية أو السعر غير صالح');
  return q * p;
}

export function calcCommission(
  grossAmount: number,
  ratePercent: number,
  rounding: 'round' | 'floor' | 'ceil' = 'round'
): number {
  const raw = (grossAmount * ratePercent) / 100;
  if (rounding === 'floor') return Math.floor(raw);
  if (rounding === 'ceil') return Math.ceil(raw);
  return Math.round(raw);
}

export function buildSaleTransactions(sale: SaleRecord, nowIso: string): LedgerTransaction[] {
  if (sale.voided) return [];

  const txs: LedgerTransaction[] = [];
  const supplierTotals = new Map<string, number>();

  for (const item of sale.items) {
    const lineTotal = calcLineTotal(item.qty, item.unitPrice);
    supplierTotals.set(item.supplierId, (supplierTotals.get(item.supplierId) ?? 0) + lineTotal);
  }

  const grossTotal = [...supplierTotals.values()].reduce((a, b) => a + b, 0);
  const commissionTotal = calcCommission(grossTotal, sale.commissionRateBps / 100, 'round');

  txs.push({
    id: `tx_${sale.id}_buyer`,
    txKey: `sale:${sale.id}:buyer`,
    accountId: sale.buyerId,
    type: 'SALE_DEBIT_BUYER',
    amount: grossTotal,
    signedBalanceDelta: grossTotal,
    cashDelta: 0,
    date: sale.date,
    referenceId: sale.id,
    status: 'posted',
    createdAt: nowIso,
  });

  for (const [supplierId, supplierGross] of supplierTotals.entries()) {
    const supplierComm = calcCommission(supplierGross, sale.commissionRateBps / 100, 'round');
    const supplierNet = supplierGross - supplierComm;
    txs.push({
      id: `tx_${sale.id}_sup_${supplierId}`,
      txKey: `sale:${sale.id}:supplier:${supplierId}`,
      accountId: supplierId,
      type: 'SALE_CREDIT_SUPPLIER',
      amount: supplierNet,
      signedBalanceDelta: supplierNet,
      cashDelta: 0,
      date: sale.date,
      referenceId: sale.id,
      status: 'posted',
      createdAt: nowIso,
    });
  }

  txs.push({
    id: `tx_${sale.id}_comm`,
    txKey: `sale:${sale.id}:commission`,
    accountId: 'commission_account',
    type: 'COMMISSION_INCOME',
    amount: commissionTotal,
    signedBalanceDelta: commissionTotal,
    cashDelta: 0,
    date: sale.date,
    referenceId: sale.id,
    status: 'posted',
    createdAt: nowIso,
  });

  return txs;
}

export function buildVoucherTransaction(voucher: VoucherRecord, nowIso: string): LedgerTransaction {
  if (voucher.voided) {
    throw new Error('لا يمكن ترحيل سند ملغى');
  }

  const isCash = voucher.method === 'cash';
  if (voucher.kind === 'receipt') {
    return {
      id: `tx_${voucher.id}`,
      txKey: `voucher:${voucher.id}`,
      accountId: voucher.accountId,
      type: isCash ? 'RECEIPT_CASH' : 'RECEIPT_OTHER',
      amount: voucher.amount,
      signedBalanceDelta: -voucher.amount,
      cashDelta: isCash ? voucher.amount : 0,
      date: voucher.date,
      referenceId: voucher.id,
      status: 'posted',
      createdAt: nowIso,
    };
  }

  return {
    id: `tx_${voucher.id}`,
    txKey: `voucher:${voucher.id}`,
    accountId: voucher.accountId,
    type: isCash ? 'PAYMENT_CASH' : 'PAYMENT_OTHER',
    amount: voucher.amount,
    signedBalanceDelta: -voucher.amount,
    cashDelta: isCash ? -voucher.amount : 0,
    date: voucher.date,
    referenceId: voucher.id,
    status: 'posted',
    createdAt: nowIso,
  };
}

export function recomputeBalances(
  accounts: AccountRecord[],
  transactions: LedgerTransaction[],
  openingCashBalance: number
) {
  const accountBalances = new Map<string, number>();
  for (const acc of accounts) accountBalances.set(acc.id, 0);

  let cashBalance = openingCashBalance;
  let commissionTotal = 0;
  const seenKeys = new Set<string>();

  for (const tx of transactions) {
    if (tx.status !== 'posted') continue;
    if (seenKeys.has(tx.txKey)) continue;
    seenKeys.add(tx.txKey);

    if (tx.type === 'COMMISSION_INCOME') {
      commissionTotal += tx.amount;
      continue;
    }

    const current = accountBalances.get(tx.accountId) ?? 0;
    accountBalances.set(tx.accountId, current + tx.signedBalanceDelta);
    cashBalance += tx.cashDelta;
  }

  return { accountBalances, cashBalance, commissionTotal };
}
