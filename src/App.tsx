import React, { useEffect, useMemo, useRef, useState } from 'react';
import Dexie, { type Table } from 'dexie';

type SectionKey =
  | 'sales'
  | 'herder'
  | 'buyer'
  | 'customers'
  | 'debts'
  | 'vouchers'
  | 'commission'
  | 'settings';

type AccountFolder = 'herder' | 'buyer' | 'customers' | 'debts';
type VoucherKind = 'receipt' | 'payment';

interface AccountItem {
  id?: number;
  name: string;
  folder: AccountFolder;
  phone?: string;
  note?: string;
  createdAt: string;
}

interface SaleEntry {
  id?: number;
  dayKey: string;
  herderName: string; // الرعوي
  buyerName: string; // المجبري
  qty: number;
  price: number;
  total: number; // المبلغ الأساسي للبيع
  commission?: number; // دلالة الشريحة (تُخصم من الرعوي وتُضاف لدخل الدلايل)
  createdAt: string;
}

interface VoucherEntry {
  id?: number;
  kind: VoucherKind;
  accountId: number;
  accountName: string;
  method: 'cash' | 'transfer';
  amount: number;
  note?: string;
  createdAt: string;
}

interface AppSettings {
  id: string;
  commissionRate: number;
  currency: string;
}

class AlmoyedDB extends Dexie {
  accounts!: Table<AccountItem, number>;
  sales!: Table<SaleEntry, number>;
  vouchers!: Table<VoucherEntry, number>;
  settings!: Table<AppSettings, string>;

  constructor() {
    super('AlmoyedAccountsV4');
    this.version(1).stores({
      accounts: '++id, name, folder, createdAt',
      sales: '++id, dayKey, herderName, buyerName, createdAt',
      vouchers: '++id, kind, accountId, createdAt',
      settings: 'id',
    });
  }
}

const db = new AlmoyedDB();

// دالة حساب الدلالة حسب الشرائح المعتمدة (لكل 100,000 = 3,000 + شريحة الباقي)
function calcTierCommission(amount: number): number {
  if (!Number.isFinite(amount) || amount < 3000) return 0;

  const fullHundreds = Math.floor(amount / 100000);
  const rem = amount % 100000;

  let remComm = 0;
  if (rem >= 95000) remComm = 3000;
  else if (rem >= 89000) remComm = 2700;
  else if (rem >= 79000) remComm = 2500;
  else if (rem >= 60000) remComm = 2000;
  else if (rem >= 56000) remComm = 1700;
  else if (rem >= 49000) remComm = 1500;
  else if (rem >= 40000) remComm = 1200;
  else if (rem >= 30000) remComm = 1000;
  else if (rem >= 29000) remComm = 900;
  else if (rem >= 28000) remComm = 800;
  else if (rem >= 27000) remComm = 700;
  else if (rem >= 20000) remComm = 600;
  else if (rem >= 10000) remComm = 500;
  else if (rem >= 3000) remComm = 200;

  return fullHundreds * 3000 + remComm;
}

function getSaleCommission(s: SaleEntry): number {
  if (typeof s.commission === 'number' && s.commission >= 0) return s.commission;
  return calcTierCommission(s.total);
}

function formatNum(n: number) {
  return Math.round(n).toLocaleString('en-US');
}

function todayKey() {
  return new Date().toISOString().slice(0, 10);
}

const SECTIONS: { key: SectionKey; label: string; icon: string }[] = [
  { key: 'sales', label: '1. المبيعات', icon: '🧾' },
  { key: 'herder', label: '2. حساب الرعوي', icon: '🐑' },
  { key: 'buyer', label: '3. حساب المجبري', icon: '🤝' },
  { key: 'customers', label: '4. العملاء', icon: '👥' },
  { key: 'debts', label: '5. الديون', icon: '📌' },
  { key: 'vouchers', label: '6. المستلم والمنصرف', icon: '💸' },
  { key: 'commission', label: '7. دخل الدلايل', icon: '📊' },
  { key: 'settings', label: '8. الإعدادات', icon: '⚙️' },
];

const FOLDER_LABELS: Record<AccountFolder, string> = {
  herder: 'حساب الرعوي',
  buyer: 'حساب المجبري',
  customers: 'حساب العملاء',
  debts: 'حساب الديون',
};

function sectionToFolder(sec: SectionKey): AccountFolder {
  if (sec === 'herder') return 'herder';
  if (sec === 'customers') return 'customers';
  if (sec === 'debts') return 'debts';
  return 'buyer';
}

function escapeHtml(value: string) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const TIERS_TABLE: { range: string; comm: string }[] = [
  { range: '3,000 إلى 9,999', comm: '200' },
  { range: '10,000 إلى 19,999', comm: '500' },
  { range: '20,000 إلى 26,999', comm: '600' },
  { range: '27,000', comm: '700' },
  { range: '28,000', comm: '800' },
  { range: '29,000', comm: '900' },
  { range: '30,000 إلى 39,999', comm: '1,000' },
  { range: '40,000 إلى 48,999', comm: '1,200' },
  { range: '49,000 إلى 55,999', comm: '1,500' },
  { range: '56,000 إلى 59,999', comm: '1,700' },
  { range: '60,000 إلى 78,999', comm: '2,000' },
  { range: '79,000 إلى 88,999', comm: '2,500' },
  { range: '89,000 إلى 94,999', comm: '2,700' },
  { range: '95,000 إلى 100,000', comm: '3,000' },
];

export default function App() {
  const [section, setSection] = useState<SectionKey>('sales');
  const [accounts, setAccounts] = useState<AccountItem[]>([]);
  const [sales, setSales] = useState<SaleEntry[]>([]);
  const [vouchers, setVouchers] = useState<VoucherEntry[]>([]);
  const [settings, setSettings] = useState<AppSettings>({
    id: 'main',
    commissionRate: 5,
    currency: 'ريال',
  });

  // إدخال المبيعات المتتابع
  const [dayKey, setDayKey] = useState<string>(todayKey());
  const [herderName, setHerderName] = useState<string>('');
  const [buyerName, setBuyerName] = useState<string>('');
  const [qty, setQty] = useState<string>('1');
  const [price, setPrice] = useState<string>('0');
  const [selectedFolderDay, setSelectedFolderDay] = useState<string | null>(null);
  const [toast, setToast] = useState<string>('');

  // نافذة طريقة التثبيت
  const [showInstallModal, setShowInstallModal] = useState<boolean>(false);
  const [deferredPrompt, setDeferredPrompt] = useState<
    (Event & { prompt?: () => Promise<void> }) | null
  >(null);

  // نافذة إضافة حساب جديد
  const [showAccountModal, setShowAccountModal] = useState<boolean>(false);
  const [newAccName, setNewAccName] = useState<string>('');
  const [newAccFolder, setNewAccFolder] = useState<AccountFolder>('buyer');
  const [newAccPhone, setNewAccPhone] = useState<string>('');
  const [newAccNote, setNewAccNote] = useState<string>('');

  // إجراءات الحساب (كشف / نقل / حذف)
  const [statementAcc, setStatementAcc] = useState<AccountItem | null>(null);
  const [actionAcc, setActionAcc] = useState<AccountItem | null>(null);
  const longPressTimer = useRef<number | null>(null);

  // السندات (قبض / صرف)
  const [showVoucherForm, setShowVoucherForm] = useState<boolean>(false);
  const [voucherKind, setVoucherKind] = useState<VoucherKind>('payment');
  const [voucherAccountId, setVoucherAccountId] = useState<string>('');
  const [voucherMethod, setVoucherMethod] = useState<'cash' | 'transfer'>('cash');
  const [voucherAmount, setVoucherAmount] = useState<string>('');
  const [voucherNote, setVoucherNote] = useState<string>('');

  // الإعدادات والنسخ الاحتياطي
  const [currencyInput, setCurrencyInput] = useState<string>('ريال');
  const [backupText, setBackupText] = useState<string>('');

  const notify = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(''), 2600);
  };

  const loadAll = async () => {
    const existing = await db.settings.get('main');
    if (!existing) {
      const def: AppSettings = { id: 'main', commissionRate: 5, currency: 'ريال' };
      await db.settings.put(def);
      setSettings(def);
      setCurrencyInput('ريال');
    } else {
      setSettings(existing);
      setCurrencyInput(existing.currency);
    }

    const [accs, sls, vcs] = await Promise.all([
      db.accounts.orderBy('id').reverse().toArray(),
      db.sales.orderBy('id').reverse().toArray(),
      db.vouchers.orderBy('id').reverse().toArray(),
    ]);
    setAccounts(accs);
    setSales(sls);
    setVouchers(vcs);
  };

  useEffect(() => {
    loadAll();
    const onInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as Event & { prompt?: () => Promise<void> });
    };
    window.addEventListener('beforeinstallprompt', onInstall);
    return () => window.removeEventListener('beforeinstallprompt', onInstall);
  }, []);

  // معاينة فورية: المجبري = الجملة فقط، الرعوي = الجملة - الدلالة، الدلالة = شريحة الجملة
  const lineTotal = useMemo(
    () => Math.max(0, (Number(qty) || 0) * (Number(price) || 0)),
    [qty, price]
  );
  const lineCommission = useMemo(() => calcTierCommission(lineTotal), [lineTotal]);
  const lineHerderNet = useMemo(
    () => Math.max(0, lineTotal - lineCommission),
    [lineTotal, lineCommission]
  );
  const lineBuyerTotal = lineTotal;

  const totalSales = useMemo(() => sales.reduce((s, x) => s + x.total, 0), [sales]);
  const totalReceipts = useMemo(
    () => vouchers.filter((v) => v.kind === 'receipt').reduce((s, x) => s + x.amount, 0),
    [vouchers]
  );
  const totalPayments = useMemo(
    () => vouchers.filter((v) => v.kind === 'payment').reduce((s, x) => s + x.amount, 0),
    [vouchers]
  );
  const totalCommission = useMemo(
    () => sales.reduce((s, x) => s + getSaleCommission(x), 0),
    [sales]
  );

  const dayFolders = useMemo(() => {
    const map = new Map<
      string,
      { count: number; channels: number; total: number; comm: number }
    >();
    for (const s of sales) {
      const cur = map.get(s.dayKey) ?? { count: 0, channels: 0, total: 0, comm: 0 };
      cur.count += 1;
      cur.channels += Number(s.qty) || 0;
      cur.total += s.total;
      cur.comm += getSaleCommission(s);
      map.set(s.dayKey, cur);
    }
    return [...map.entries()].sort((a, b) => b[0].localeCompare(a[0]));
  }, [sales]);

  // حساب الأرصدة: المجبري (عليه = الجملة فقط)، الرعوي (له = الجملة - الدلالة)
  const balancesByAccount = useMemo(() => {
    const map = new Map<number, { له: number; عليه: number }>();
    for (const a of accounts) {
      if (a.id != null) map.set(a.id, { له: 0, عليه: 0 });
    }
    for (const s of sales) {
      const comm = getSaleCommission(s);

      // المجبري: عليه = المبلغ الأساسي فقط (بدون إضافة دلالة)
      const buyerAcc = accounts.find(
        (a) => a.folder === 'buyer' && a.name.trim() === s.buyerName.trim()
      );
      if (buyerAcc?.id != null) {
        const cur = map.get(buyerAcc.id) ?? { له: 0, عليه: 0 };
        cur.عليه += s.total;
        map.set(buyerAcc.id, cur);
      }

      // الرعوي: له = المبلغ الأساسي - الدلالة
      const herderAcc = accounts.find(
        (a) => a.folder === 'herder' && a.name.trim() === s.herderName.trim()
      );
      if (herderAcc?.id != null) {
        const cur = map.get(herderAcc.id) ?? { له: 0, عليه: 0 };
        cur.له += Math.max(0, s.total - comm);
        map.set(herderAcc.id, cur);
      }
    }
    for (const v of vouchers) {
      const cur = map.get(v.accountId) ?? { له: 0, عليه: 0 };
      if (v.kind === 'receipt') cur.له += v.amount;
      else cur.عليه += v.amount;
      map.set(v.accountId, cur);
    }
    return map;
  }, [accounts, sales, vouchers]);

  const ensureAccountExists = async (name: string, folder: AccountFolder) => {
    const clean = name.trim();
    if (!clean) return;
    const exists = accounts.some(
      (a) => a.folder === folder && a.name.trim().toLowerCase() === clean.toLowerCase()
    );
    if (!exists) {
      await db.accounts.add({
        name: clean,
        folder,
        createdAt: new Date().toISOString(),
      });
    }
  };

  const handleSaveSale = async (mode: 'next' | 'invoice') => {
    const h = herderName.trim();
    const b = buyerName.trim();
    const q = Number(qty);
    const p = Number(price);

    if (!h || !b || !Number.isFinite(q) || q <= 0 || !Number.isFinite(p) || p <= 0) {
      notify('أدخل اسم الرعوي والمجبري والعدد والسعر');
      return;
    }

    const total = q * p;
    const comm = calcTierCommission(total);

    await db.sales.add({
      dayKey,
      herderName: h,
      buyerName: b,
      qty: q,
      price: p,
      total,
      commission: comm,
      createdAt: new Date().toISOString(),
    });

    await ensureAccountExists(h, 'herder');
    await ensureAccountExists(b, 'buyer');

    setBuyerName('');
    setQty('1');
    setPrice('0');
    setSelectedFolderDay(dayKey);
    await loadAll();
    notify(
      mode === 'next'
        ? `تم الحفظ • دلالة الرعوي: ${formatNum(comm)} • الصافي: ${formatNum(total - comm)}`
        : `تمت إضافة فاتورة للمجبري (${b}) • الدلالة: ${formatNum(comm)}`
    );
  };

  const openAddAccountModal = (defaultFolder?: AccountFolder) => {
    setNewAccFolder(defaultFolder ?? sectionToFolder(section));
    setNewAccName('');
    setNewAccPhone('');
    setNewAccNote('');
    setShowAccountModal(true);
  };

  const handleCreateAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newAccName.trim()) return;
    await db.accounts.add({
      name: newAccName.trim(),
      folder: newAccFolder,
      phone: newAccPhone.trim() || undefined,
      note: newAccNote.trim() || undefined,
      createdAt: new Date().toISOString(),
    });
    setShowAccountModal(false);
    await loadAll();
    notify(`تمت إضافة الحساب في ${FOLDER_LABELS[newAccFolder]}`);
  };

  const handleMoveAccount = async (acc: AccountItem, target: AccountFolder) => {
    if (acc.id == null) return;
    await db.accounts.update(acc.id, { folder: target });
    setActionAcc(null);
    await loadAll();
    notify(`تم نقل الحساب إلى ${FOLDER_LABELS[target]}`);
  };

  const handleDeleteAccount = async (acc: AccountItem) => {
    if (acc.id == null) return;
    await db.accounts.delete(acc.id);
    if (statementAcc?.id === acc.id) setStatementAcc(null);
    setActionAcc(null);
    await loadAll();
    notify('تم حذف الحساب');
  };

  const handleAddVoucher = async (e: React.FormEvent) => {
    e.preventDefault();
    const accId = Number(voucherAccountId);
    const amount = Number(voucherAmount);
    const acc = accounts.find((a) => a.id === accId);
    if (!acc || !Number.isFinite(amount) || amount <= 0) {
      notify('اختر الحساب وأدخل مبلغاً صحيحاً');
      return;
    }

    await db.vouchers.add({
      kind: voucherKind,
      accountId: accId,
      accountName: acc.name,
      method: voucherMethod,
      amount,
      note: voucherNote.trim() || undefined,
      createdAt: new Date().toISOString(),
    });

    setVoucherAmount('');
    setVoucherNote('');
    setShowVoucherForm(false);
    await loadAll();
    notify(voucherKind === 'receipt' ? 'تم ترحيل سند القبض' : 'تم ترحيل سند الصرف');
  };

  const buildVouchersReport = () => {
    const net = totalReceipts - totalPayments;
    const textSummary = [
      `المؤيد المريسي - كشف السندات (${todayKey()})`,
      `إجمالي القبض: ${formatNum(totalReceipts)} ${settings.currency}`,
      `إجمالي الصرف: ${formatNum(totalPayments)} ${settings.currency}`,
      `الصافي: ${formatNum(net)} ${settings.currency}`,
      ...vouchers.map(
        (v, i) =>
          `${i + 1}. ${v.kind === 'receipt' ? 'قبض' : 'صرف'} | ${v.accountName} | ${
            v.method === 'cash' ? 'نقدي' : 'تحويل'
          } | ${formatNum(v.amount)} ${settings.currency}${v.note ? ` (${v.note})` : ''}`
      ),
    ].join('\n');

    const rowsHtml = vouchers
      .map(
        (v, idx) => `
        <tr>
          <td>${idx + 1}</td>
          <td>${v.kind === 'receipt' ? 'قبض' : 'صرف'}</td>
          <td>${escapeHtml(v.accountName)}</td>
          <td>${v.method === 'cash' ? 'نقدي' : 'تحويل'}</td>
          <td>${formatNum(v.amount)} ${escapeHtml(settings.currency)}</td>
          <td>${escapeHtml(v.note || '-')}</td>
        </tr>`
      )
      .join('');

    const html = `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8" />
  <title>كشف السندات - المؤيد المريسي</title>
  <style>
    body { font-family: Tahoma, Arial, sans-serif; padding: 20px; color: #0f172a; }
    h1 { margin: 0 0 6px; font-size: 20px; }
    .meta { color: #475569; font-size: 12px; margin-bottom: 14px; }
    .summary { display: flex; gap: 12px; margin-bottom: 16px; }
    .box { flex: 1; border: 1px solid #cbd5e1; border-radius: 8px; padding: 10px; font-size: 13px; }
    table { width: 100%; border-collapse: collapse; font-size: 12px; }
    th, td { border: 1px solid #cbd5e1; padding: 8px; text-align: right; }
    th { background: #1d4ed8; color: #fff; }
  </style>
</head>
<body>
  <h1>المؤيد المريسي — كشف المستلم والمنصرف</h1>
  <div class="meta">التاريخ: ${todayKey()} • العملة: ${escapeHtml(settings.currency)}</div>
  <div class="summary">
    <div class="box">إجمالي القبض: <strong>${formatNum(totalReceipts)}</strong></div>
    <div class="box">إجمالي الصرف: <strong>${formatNum(totalPayments)}</strong></div>
    <div class="box">الصافي: <strong>${formatNum(net)}</strong></div>
  </div>
  <table>
    <thead>
      <tr>
        <th>#</th><th>النوع</th><th>الحساب</th><th>الطريقة</th><th>المبلغ</th><th>البيان</th>
      </tr>
    </thead>
    <tbody>${rowsHtml || '<tr><td colspan="6">لا توجد سندات</td></tr>'}</tbody>
  </table>
</body>
</html>`;

    return { textSummary, html };
  };

  const handleExportVouchersPdf = async () => {
    const { textSummary, html } = buildVouchersReport();
    const fileName = `vouchers-${todayKey()}.html`;

    try {
      const file = new File([html], fileName, { type: 'text/html;charset=utf-8' });
      const nav = navigator as Navigator & {
        canShare?: (data: ShareData) => boolean;
        share?: (data: ShareData) => Promise<void>;
      };
      if (nav.share && nav.canShare?.({ files: [file] })) {
        await nav.share({
          title: 'كشف السندات - المؤيد المريسي',
          text: textSummary,
          files: [file],
        });
        notify('تم تجهيز ملف التقرير للمشاركة أو الحفظ');
        return;
      }
    } catch {
      // بديل تلقائي
    }

    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    link.remove();

    try {
      await navigator.clipboard?.writeText(textSummary);
    } catch {
      // تجاهل
    }

    try {
      window.print();
    } catch {
      // تجاهل
    }

    window.setTimeout(() => URL.revokeObjectURL(url), 4000);
    notify('تم تنزيل التقرير ونسخ ملخصه للحافظة');
  };

  const handleShareWhatsApp = () => {
    const { textSummary } = buildVouchersReport();
    const encoded = encodeURIComponent(textSummary);
    window.open(`https://wa.me/?text=${encoded}`, '_blank', 'noopener,noreferrer');
  };

  const handleExportBackup = async () => {
    const text = JSON.stringify(
      { exportedAt: new Date().toISOString(), settings, accounts, sales, vouchers },
      null,
      2
    );
    setBackupText(text);
    try {
      await navigator.clipboard?.writeText(text);
      notify('تم إنشاء النسخة الاحتياطية ونسخها');
    } catch {
      notify('تم إنشاء النسخة الاحتياطية');
    }
  };

  const handleImportBackup = async () => {
    try {
      const parsed = JSON.parse(backupText);
      await db.transaction(
        'rw',
        db.accounts,
        db.sales,
        db.vouchers,
        db.settings,
        async () => {
          await db.accounts.clear();
          await db.sales.clear();
          await db.vouchers.clear();
          if (Array.isArray(parsed.accounts)) {
            await db.accounts.bulkAdd(
              parsed.accounts.map(({ id: _id, ...rest }: AccountItem) => rest)
            );
          }
          if (Array.isArray(parsed.sales)) {
            await db.sales.bulkAdd(
              parsed.sales.map(({ id: _id, ...rest }: SaleEntry) => rest)
            );
          }
          if (Array.isArray(parsed.vouchers)) {
            await db.vouchers.bulkAdd(
              parsed.vouchers.map(({ id: _id, ...rest }: VoucherEntry) => rest)
            );
          }
          if (parsed.settings) {
            await db.settings.put({
              id: 'main',
              commissionRate: Number(parsed.settings.commissionRate) || 5,
              currency: parsed.settings.currency || 'ريال',
            });
          }
        }
      );
      await loadAll();
      notify('تمت استعادة البيانات بنجاح');
    } catch {
      notify('نص النسخة الاحتياطية غير صالح');
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    const next: AppSettings = {
      id: 'main',
      commissionRate: settings.commissionRate,
      currency: currencyInput.trim() || 'ريال',
    };
    await db.settings.put(next);
    setSettings(next);
    notify('تم حفظ الإعدادات');
  };

  const activeFolder = sectionToFolder(section);
  const activeAccounts = accounts.filter((a) => a.folder === activeFolder);
  const groupTotals = activeAccounts.reduce(
    (acc, item) => {
      const b = (item.id != null && balancesByAccount.get(item.id)) || { له: 0, عليه: 0 };
      acc.له += b.له;
      acc.عليه += b.عليه;
      return acc;
    },
    { له: 0, عليه: 0 }
  );

  const bottomSummaryText = useMemo(() => {
    if (section === 'vouchers') {
      return `إجمالي القبض: ${formatNum(totalReceipts)} • إجمالي الصرف: ${formatNum(totalPayments)}`;
    }
    if (section === 'commission') {
      return `إجمالي دخل الدلايل: ${formatNum(totalCommission)} • جملة المبيعات: ${formatNum(
        totalSales
      )}`;
    }
    if (section === 'settings') {
      return `الحسابات: ${accounts.length} • المبيعات: ${sales.length} • السندات: ${vouchers.length}`;
    }
    if (['herder', 'buyer', 'customers', 'debts'].includes(section)) {
      return `${FOLDER_LABELS[activeFolder]} (${activeAccounts.length}) • له: ${formatNum(
        groupTotals.له
      )} • عليه: ${formatNum(groupTotals.عليه)}`;
    }
    return `المبيعات: ${sales.length} • إجمالي الدلالة (من الرعوي): ${formatNum(
      totalCommission
    )}`;
  }, [
    section,
    totalReceipts,
    totalPayments,
    totalCommission,
    totalSales,
    accounts.length,
    sales.length,
    vouchers.length,
    activeFolder,
    activeAccounts.length,
    groupTotals.له,
    groupTotals.عليه,
  ]);

  const startLongPress = (acc: AccountItem) => {
    if (longPressTimer.current) window.clearTimeout(longPressTimer.current);
    longPressTimer.current = window.setTimeout(() => {
      setActionAcc(acc);
    }, 550);
  };

  const cancelLongPress = () => {
    if (longPressTimer.current) {
      window.clearTimeout(longPressTimer.current);
      longPressTimer.current = null;
    }
  };

  return (
    <div dir="rtl" className="min-h-screen bg-slate-100 text-slate-900 pb-24">
      {/* الترويسة الزرقاء */}
      <header className="bg-gradient-to-l from-blue-800 via-blue-700 to-indigo-700 text-white px-3.5 pt-3.5 pb-2.5 shadow-md">
        <div className="max-w-3xl mx-auto space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="w-10 h-10 rounded-xl bg-white/15 border border-white/25 flex items-center justify-center text-lg font-black">
                م
              </div>
              <div>
                <h1 className="text-lg font-black leading-tight">المؤيد المريسي</h1>
                <p className="text-[11px] text-blue-100">تطبيق حسابات ومبيعات • حفظ فوري</p>
              </div>
            </div>

            <div className="flex flex-wrap gap-1.5 text-xs font-extrabold">
              <button
                type="button"
                onClick={() => setSection('sales')}
                className={`px-3 py-1.5 rounded-xl ${
                  section === 'sales' ? 'bg-blue-500/80 ring-1 ring-white/40' : 'bg-white/15'
                }`}
              >
                التطبيق
              </button>
              <button
                type="button"
                onClick={() => setSection('sales')}
                className="px-3 py-1.5 rounded-xl bg-white/15 hover:bg-white/25"
              >
                مبيعات
              </button>
              <button
                type="button"
                onClick={() => setSection('vouchers')}
                className={`px-3 py-1.5 rounded-xl ${
                  section === 'vouchers' ? 'bg-blue-500/80 ring-1 ring-white/40' : 'bg-white/15'
                }`}
              >
                قبض/صرف
              </button>
              <button
                type="button"
                onClick={() => setSection('settings')}
                className={`px-3 py-1.5 rounded-xl ${
                  section === 'settings' ? 'bg-blue-500/80 ring-1 ring-white/40' : 'bg-white/15'
                }`}
              >
                الإعدادات
              </button>
            </div>
          </div>

          {/* شريط التبويبات المرقّم (1 - 8) */}
          <div className="flex gap-1.5 overflow-x-auto pb-1">
            {SECTIONS.map((tab) => {
              const active = section === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => {
                    setSection(tab.key);
                    setStatementAcc(null);
                  }}
                  className={`shrink-0 px-3 py-1.5 rounded-xl text-xs font-extrabold transition ${
                    active
                      ? 'bg-white text-blue-800 shadow-sm'
                      : 'bg-white/15 text-white hover:bg-white/25'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>
      </header>

      {toast && (
        <div className="fixed top-24 left-1/2 -translate-x-1/2 z-50 bg-slate-900 text-white text-xs font-bold px-4 py-2 rounded-full shadow-lg">
          {toast}
        </div>
      )}

      <main className="max-w-3xl mx-auto p-3.5 space-y-3.5">
        {/* 1. المبيعات */}
        {section === 'sales' && (
          <>
            <div className="bg-blue-50 border border-blue-200 rounded-2xl p-4 text-center space-y-2">
              <div className="font-black text-blue-950 text-sm">
                المؤيد المريسي - تطبيق الحسابات التتبعية
              </div>
              <div className="text-xs text-blue-700">
                جاهز للعمل • الدلالة تُخصم من الرعوي فقط ولا تُضاف على المجبري
              </div>
              <button
                type="button"
                onClick={() => setShowInstallModal(true)}
                className="inline-flex items-center gap-1.5 bg-blue-700 hover:bg-blue-800 text-white text-xs font-extrabold px-4 py-2 rounded-xl"
              >
                <span>📲</span>
                <span>طريقة التثبيت</span>
              </button>
            </div>

            <div className="bg-white rounded-2xl p-4 shadow-sm border border-slate-200 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-black text-sm text-slate-900">
                  قائمة المبيعات اليومية (إدخال متتابع)
                </h2>
                <input
                  type="date"
                  value={dayKey}
                  onChange={(e) => setDayKey(e.target.value)}
                  className="border border-slate-300 rounded-xl px-2.5 py-1 text-xs font-bold"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-bold mb-1">اسم الرعوي (يبقى ثابتاً)</label>
                  <input
                    value={herderName}
                    onChange={(e) => setHerderName(e.target.value)}
                    placeholder="اكتب اسم الرعوي"
                    className="w-full border border-slate-300 rounded-xl px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold mb-1">اسم المجبري</label>
                  <input
                    value={buyerName}
                    onChange={(e) => setBuyerName(e.target.value)}
                    placeholder="اكتب اسم المجبري"
                    className="w-full border border-slate-300 rounded-xl px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block text-xs font-bold mb-1">العدد</label>
                  <input
                    type="number"
                    value={qty}
                    onChange={(e) => setQty(e.target.value)}
                    className="w-full border border-slate-300 rounded-xl px-2.5 py-2 text-sm text-center"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold mb-1">السعر</label>
                  <input
                    type="number"
                    value={price}
                    onChange={(e) => setPrice(e.target.value)}
                    className="w-full border border-slate-300 rounded-xl px-2.5 py-2 text-sm text-center"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold mb-1">الجملة</label>
                  <div className="w-full bg-slate-100 border border-slate-200 rounded-xl px-2.5 py-2 text-sm font-black text-center">
                    {formatNum(lineTotal)}
                  </div>
                </div>
              </div>

              {/* معاينة فورية: المجبري بدون دلالة، الرعوي مخصوم منه الدلالة */}
              {lineTotal > 0 && (
                <div className="grid grid-cols-3 gap-2 text-center text-[11px] bg-amber-50 border border-amber-200 rounded-xl p-2.5">
                  <div>
                    <div className="text-amber-800 font-bold">الدلالة (دخل)</div>
                    <div className="font-black text-amber-900">{formatNum(lineCommission)}</div>
                  </div>
                  <div>
                    <div className="text-emerald-700 font-bold">للرعوي (له)</div>
                    <div className="font-black text-emerald-800">{formatNum(lineHerderNet)}</div>
                  </div>
                  <div>
                    <div className="text-rose-700 font-bold">للمجبري (عليه)</div>
                    <div className="font-black text-rose-800">{formatNum(lineBuyerTotal)}</div>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => handleSaveSale('invoice')}
                  className="bg-blue-700 hover:bg-blue-800 text-white text-xs font-extrabold py-2.5 px-4 rounded-xl"
                >
                  + إضافة فاتورة للرعوي
                </button>
                <button
                  type="button"
                  onClick={() => handleSaveSale('next')}
                  className="bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold py-2.5 px-4 rounded-xl"
                >
                  ✓ حفظ الرعوي ← الرعوي التالي
                </button>
              </div>

              <button
                type="button"
                onClick={() => setSelectedFolderDay(dayKey)}
                className="w-full bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-extrabold py-2.5 rounded-xl"
              >
                إتمام مبيعات الرعوي لليوم وعرض المجلد
              </button>
            </div>

            <div className="bg-white rounded-2xl p-4 shadow-sm border border-slate-200 space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="font-black text-sm">مجلدات مبيعات الأيام</h3>
                <span className="text-xs text-slate-500">{dayFolders.length} يوم</span>
              </div>
              {dayFolders.length === 0 ? (
                <div className="border border-dashed border-slate-300 rounded-xl p-6 text-center text-xs text-slate-400">
                  لا توجد مبيعات مسجلة بعد. ابدأ بإدخال فاتورة من الأعلى.
                </div>
              ) : (
                <div className="space-y-2">
                  {dayFolders.map(([d, info]) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => setSelectedFolderDay(selectedFolderDay === d ? null : d)}
                      className="w-full text-right border border-slate-200 rounded-xl p-3 flex items-center justify-between text-xs hover:bg-slate-50"
                    >
                      <span className="font-extrabold">
                        📁 {d} ({info.count} عملية • دلالة {formatNum(info.comm)})
                      </span>
                      <span className="font-black text-emerald-700">
                        {formatNum(info.total)} {settings.currency}
                      </span>
                    </button>
                  ))}
                  {selectedFolderDay && (
                    <div className="bg-slate-50 rounded-xl p-3 divide-y divide-slate-200 text-xs">
                      {sales
                        .filter((s) => s.dayKey === selectedFolderDay)
                        .map((s) => {
                          const c = getSaleCommission(s);
                          return (
                            <div key={s.id} className="py-1.5 flex justify-between gap-2">
                              <span>
                                {s.herderName} ← {s.buyerName} ({s.qty} × {s.price}) • دلالة:{' '}
                                <strong className="text-amber-700">{formatNum(c)}</strong>
                              </span>
                              <span className="font-bold">{formatNum(s.total)}</span>
                            </div>
                          );
                        })}
                    </div>
                  )}
                </div>
              )}
            </div>
          </>
        )}

        {/* 2 - 5 الحسابات (الرعوي / المجبري / العملاء / الديون) */}
        {['herder', 'buyer', 'customers', 'debts'].includes(section) && (
          <div className="bg-white rounded-2xl p-4 shadow-sm border border-slate-200 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-xl">
                  {SECTIONS.find((s) => s.key === section)?.icon}
                </span>
                <div>
                  <h2 className="font-black text-base">{FOLDER_LABELS[activeFolder]}</h2>
                  <p className="text-[11px] text-slate-500">
                    {activeFolder === 'herder'
                      ? 'للرعوي (له) = مبلغ البيع - الدلالة'
                      : activeFolder === 'buyer'
                      ? 'للمجبري (عليه) = مبلغ البيع فقط (بدون دلالة)'
                      : 'اضغط على الحساب لفتح كشفه • اضغط مطولاً للنقل أو الحذف'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => openAddAccountModal(activeFolder)}
                className="bg-blue-700 hover:bg-blue-800 text-white text-xs font-extrabold px-3.5 py-2 rounded-xl"
              >
                + حساب جديد
              </button>
            </div>

            {activeAccounts.length === 0 ? (
              <div className="border border-dashed border-slate-300 rounded-xl p-6 text-center text-xs text-slate-400">
                لا توجد حسابات في هذا القسم بعد. أضف حساباً أو سجل حركة.
              </div>
            ) : (
              <div className="space-y-2">
                {activeAccounts.map((acc) => {
                  const b = (acc.id != null && balancesByAccount.get(acc.id)) || {
                    له: 0,
                    عليه: 0,
                  };
                  return (
                    <button
                      key={acc.id}
                      type="button"
                      onClick={() => setStatementAcc(acc)}
                      onPointerDown={() => startLongPress(acc)}
                      onPointerUp={cancelLongPress}
                      onPointerLeave={cancelLongPress}
                      className="w-full text-right border border-slate-200 rounded-xl p-3 flex items-center justify-between hover:bg-slate-50"
                    >
                      <div>
                        <div className="font-extrabold text-sm">{acc.name}</div>
                        {acc.phone && (
                          <div className="text-[11px] text-slate-400">{acc.phone}</div>
                        )}
                      </div>
                      <div className="text-xs font-bold text-slate-600">
                        له: <span className="text-emerald-700">{formatNum(b.له)}</span> | عليه:{' '}
                        <span className="text-rose-700">{formatNum(b.عليه)}</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}

            {statementAcc && (
              <div className="bg-indigo-50 border border-indigo-200 rounded-xl p-3 space-y-1.5 text-xs">
                <div className="flex justify-between font-black text-indigo-900">
                  <span>كشف حساب: {statementAcc.name}</span>
                  <button type="button" onClick={() => setStatementAcc(null)}>
                    إغلاق
                  </button>
                </div>
                {vouchers.filter((v) => v.accountId === statementAcc.id).length === 0 ? (
                  <div className="text-indigo-700/80">لا توجد سندات مسجلة على هذا الحساب.</div>
                ) : (
                  vouchers
                    .filter((v) => v.accountId === statementAcc.id)
                    .map((v) => (
                      <div key={v.id} className="flex justify-between">
                        <span>
                          {v.kind === 'receipt' ? 'قبض' : 'صرف'} • {v.note || v.method}
                        </span>
                        <span className="font-bold">{formatNum(v.amount)}</span>
                      </div>
                    ))
                )}
              </div>
            )}
          </div>
        )}

        {/* 6. المستلم والمنصرف */}
        {section === 'vouchers' && (
          <div className="bg-white rounded-2xl p-4 shadow-sm border border-slate-200 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-black text-base">المستلم والمنصرف (قبض / صرف)</h2>
                <p className="text-[11px] text-slate-500">
                  سندات يومية بالتاريخ والعنوان مع تصدير PDF وواتساب
                </p>
              </div>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setVoucherKind('receipt');
                    setShowVoucherForm(true);
                  }}
                  className="bg-emerald-600 text-white text-xs font-extrabold px-3 py-2 rounded-xl"
                >
                  + قبض
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setVoucherKind('payment');
                    setShowVoucherForm(true);
                  }}
                  className="bg-rose-600 text-white text-xs font-extrabold px-3 py-2 rounded-xl"
                >
                  - صرف
                </button>
                <button
                  type="button"
                  onClick={handleExportVouchersPdf}
                  className="bg-slate-800 text-white text-xs font-extrabold px-3 py-2 rounded-xl"
                >
                  PDF
                </button>
                <button
                  type="button"
                  onClick={handleShareWhatsApp}
                  className="bg-green-700 text-white text-xs font-extrabold px-3 py-2 rounded-xl"
                >
                  واتساب
                </button>
              </div>
            </div>

            {showVoucherForm && (
              <form onSubmit={handleAddVoucher} className="bg-slate-50 rounded-xl p-3 space-y-2">
                <select
                  value={voucherAccountId}
                  onChange={(e) => setVoucherAccountId(e.target.value)}
                  className="w-full border border-slate-300 rounded-xl px-3 py-2 text-sm bg-white"
                  required
                >
                  <option value="">اختر الحساب (الرعوي / المجبري / العملاء / الديون)</option>
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name} ({FOLDER_LABELS[a.folder]})
                    </option>
                  ))}
                </select>
                <div className="grid grid-cols-2 gap-2">
                  <select
                    value={voucherMethod}
                    onChange={(e) => setVoucherMethod(e.target.value as 'cash' | 'transfer')}
                    className="border border-slate-300 rounded-xl px-3 py-2 text-sm bg-white"
                  >
                    <option value="cash">نقدي (الصندوق)</option>
                    <option value="transfer">تحويل / شبكة</option>
                  </select>
                  <input
                    type="number"
                    value={voucherAmount}
                    onChange={(e) => setVoucherAmount(e.target.value)}
                    placeholder="المبلغ"
                    className="border border-slate-300 rounded-xl px-3 py-2 text-sm bg-white"
                    required
                  />
                </div>
                <input
                  value={voucherNote}
                  onChange={(e) => setVoucherNote(e.target.value)}
                  placeholder="البيان / ملاحظات"
                  className="w-full border border-slate-300 rounded-xl px-3 py-2 text-sm bg-white"
                />
                <button
                  type="submit"
                  className={`w-full text-white text-xs font-extrabold py-2.5 rounded-xl ${
                    voucherKind === 'receipt' ? 'bg-emerald-600' : 'bg-rose-600'
                  }`}
                >
                  ترحيل {voucherKind === 'receipt' ? 'القبض' : 'الصرف'}
                </button>
              </form>
            )}

            {vouchers.length === 0 ? (
              <div className="border border-dashed border-slate-300 rounded-xl p-6 text-center text-xs text-slate-400">
                لا توجد سندات قبض أو صرف بعد. اضغط «+ قبض» أو «- صرف» للبدء.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 text-xs">
                {vouchers.map((v) => (
                  <div key={v.id} className="py-2.5 flex justify-between">
                    <span>
                      <strong
                        className={
                          v.kind === 'receipt' ? 'text-emerald-700' : 'text-rose-700'
                        }
                      >
                        {v.kind === 'receipt' ? 'قبض' : 'صرف'}
                      </strong>{' '}
                      • {v.accountName}
                      {v.note ? ` (${v.note})` : ''}
                    </span>
                    <span className="font-black">
                      {formatNum(v.amount)} {settings.currency}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* 7. دخل الدلايل حسب الشرائح */}
        {section === 'commission' && (
          <div className="space-y-3.5">
            <div className="bg-white rounded-2xl p-4 shadow-sm border border-slate-200 space-y-3">
              <h2 className="font-black text-base">دخل الدلايل (مخصومة من الرعوي فقط)</h2>
              <p className="text-xs text-slate-500">
                تُخصم الدلالة من مبلغ الرعوي وتُضاف إلى دخل الدلايل، بينما يبقى حساب المجبري على
                مبلغ البيع الأساسي فقط.
              </p>
              <div className="grid grid-cols-2 gap-2.5">
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-3">
                  <div className="text-xs text-slate-500">جملة المبيعات</div>
                  <div className="text-base font-black mt-1">{formatNum(totalSales)}</div>
                </div>
                <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3">
                  <div className="text-xs text-emerald-700">إجمالي دخل الدلايل</div>
                  <div className="text-base font-black text-emerald-800 mt-1">
                    {formatNum(totalCommission)}
                  </div>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-xs text-right border-collapse">
                  <thead>
                    <tr className="bg-slate-100 text-slate-700">
                      <th className="p-2">التاريخ</th>
                      <th className="p-2">العدد</th>
                      <th className="p-2">جملة المبيع</th>
                      <th className="p-2">الدلالة (دخل)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {dayFolders.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="p-5 text-center text-slate-400">
                          لا توجد مبيعات لاحتساب الدلالة بعد.
                        </td>
                      </tr>
                    ) : (
                      dayFolders.map(([d, info]) => (
                        <tr key={d} className="border-t border-slate-100">
                          <td className="p-2 font-bold">{d}</td>
                          <td className="p-2">{info.channels}</td>
                          <td className="p-2">{formatNum(info.total)}</td>
                          <td className="p-2 font-bold text-emerald-700">
                            {formatNum(info.comm)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* جدول الشرائح المعتمد */}
            <div className="bg-white rounded-2xl p-4 shadow-sm border border-slate-200 space-y-2">
              <h3 className="font-black text-sm">جدول شرائح الدلالة المعتمد</h3>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 text-xs">
                {TIERS_TABLE.map((row) => (
                  <div
                    key={row.range}
                    className="flex justify-between bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5"
                  >
                    <span className="text-slate-600">{row.range}</span>
                    <span className="font-black text-blue-800">{row.comm}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* 8. الإعدادات */}
        {section === 'settings' && (
          <div className="bg-white rounded-2xl p-4 shadow-sm border border-slate-200 space-y-3">
            <div>
              <h2 className="font-black text-base">إعدادات التطبيق والبيانات</h2>
              <p className="text-xs text-slate-500">
                جميع بياناتك محفوظة تلقائياً في ذاكرة الجهاز ولا يتم مسحها بتحديث التطبيق.
              </p>
            </div>

            <button
              type="button"
              onClick={() => {
                if (deferredPrompt?.prompt) deferredPrompt.prompt();
                else setShowInstallModal(true);
              }}
              className="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-black py-3 rounded-xl text-sm"
            >
              📲 تثبيت تطبيق المؤيد المريسي على الهاتف
            </button>

            <button
              type="button"
              onClick={() => {
                loadAll();
                notify('تم تحديث التطبيق مع الحفاظ الكامل على البيانات');
              }}
              className="w-full bg-cyan-600 hover:bg-cyan-700 text-white font-black py-3 rounded-xl text-sm"
            >
              ♻️ تحديث التطبيق تلقائياً (مع الحفاظ الكامل على البيانات)
            </button>

            <form
              onSubmit={handleSaveSettings}
              className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-2.5"
            >
              <div className="font-black text-sm">العملة</div>
              <div className="flex gap-2">
                <input
                  value={currencyInput}
                  onChange={(e) => setCurrencyInput(e.target.value)}
                  className="flex-1 border border-slate-300 rounded-xl px-3 py-2 text-sm bg-white"
                />
                <button
                  type="submit"
                  className="bg-blue-700 text-white text-xs font-extrabold px-4 py-2 rounded-xl"
                >
                  حفظ
                </button>
              </div>
            </form>

            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-2.5">
              <div className="font-black text-sm">نسخ احتياطي واستعادة البيانات</div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={handleExportBackup}
                  className="bg-blue-700 text-white text-xs font-extrabold px-3.5 py-2 rounded-xl"
                >
                  📋 إنشاء ونسخ نسخة احتياطية
                </button>
                <button
                  type="button"
                  onClick={handleImportBackup}
                  className="bg-amber-600 text-white text-xs font-extrabold px-3.5 py-2 rounded-xl"
                >
                  📥 استعادة البيانات من النص
                </button>
              </div>
              <textarea
                rows={4}
                value={backupText}
                onChange={(e) => setBackupText(e.target.value)}
                placeholder="سيظهر هنا نص النسخة الاحتياطية، أو الصق نسخة سابقة لاستعادتها..."
                className="w-full border border-slate-300 rounded-xl p-2.5 text-xs bg-white"
              />
            </div>
          </div>
        )}
      </main>

      {/* نافذة إضافة حساب جديد */}
      {showAccountModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateAccount}
            className="bg-white rounded-2xl w-full max-w-md p-5 space-y-3 shadow-2xl"
          >
            <h3 className="font-black text-base text-slate-900">إضافة حساب جديد</h3>
            <div>
              <label className="block text-xs font-bold mb-1">اسم الحساب</label>
              <input
                value={newAccName}
                onChange={(e) => setNewAccName(e.target.value)}
                placeholder="مثال: أبو محمد المجبري"
                className="w-full border border-slate-300 rounded-xl px-3 py-2 text-sm"
                required
              />
            </div>
            <div>
              <label className="block text-xs font-bold mb-1">المجلد</label>
              <select
                value={newAccFolder}
                onChange={(e) => setNewAccFolder(e.target.value as AccountFolder)}
                className="w-full border border-slate-300 rounded-xl px-3 py-2 text-sm bg-white"
              >
                <option value="herder">حساب الرعوي</option>
                <option value="buyer">حساب المجبري</option>
                <option value="customers">حساب العملاء</option>
                <option value="debts">حساب الديون</option>
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <input
                value={newAccPhone}
                onChange={(e) => setNewAccPhone(e.target.value)}
                placeholder="الهاتف (اختياري)"
                className="border border-slate-300 rounded-xl px-3 py-2 text-sm"
              />
              <input
                value={newAccNote}
                onChange={(e) => setNewAccNote(e.target.value)}
                placeholder="ملاحظة (اختياري)"
                className="border border-slate-300 rounded-xl px-3 py-2 text-sm"
              />
            </div>
            <div className="flex gap-2 pt-1">
              <button
                type="submit"
                className="flex-1 bg-blue-700 text-white text-xs font-extrabold py-2.5 rounded-xl"
              >
                حفظ الحساب
              </button>
              <button
                type="button"
                onClick={() => setShowAccountModal(false)}
                className="bg-slate-200 text-slate-800 text-xs font-extrabold px-4 py-2.5 rounded-xl"
              >
                إلغاء
              </button>
            </div>
          </form>
        </div>
      )}

      {/* نافذة نقل / حذف الحساب عند الضغط المطول */}
      {actionAcc && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-sm p-5 space-y-3 shadow-2xl">
            <h3 className="font-black text-sm">إدارة الحساب: {actionAcc.name}</h3>
            <div className="space-y-1.5">
              {(['herder', 'buyer', 'customers', 'debts'] as AccountFolder[]).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => handleMoveAccount(actionAcc, f)}
                  className="w-full text-right bg-slate-100 hover:bg-slate-200 px-3 py-2 rounded-xl text-xs font-bold"
                >
                  نقل إلى: {FOLDER_LABELS[f]}
                </button>
              ))}
            </div>
            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={() => handleDeleteAccount(actionAcc)}
                className="flex-1 bg-rose-600 text-white text-xs font-extrabold py-2 rounded-xl"
              >
                حذف الحساب
              </button>
              <button
                type="button"
                onClick={() => setActionAcc(null)}
                className="bg-slate-200 text-slate-800 text-xs font-extrabold px-4 py-2 rounded-xl"
              >
                إغلاق
              </button>
            </div>
          </div>
        </div>
      )}

      {/* نافذة طريقة التثبيت */}
      {showInstallModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-md p-5 space-y-3 shadow-2xl">
            <h3 className="font-black text-base text-slate-900">تثبيت تطبيق المؤيد المريسي</h3>
            <ol className="list-decimal pr-5 space-y-1.5 text-xs text-slate-700">
              <li>من قائمة المتصفح أو ملف APK المثبّت تأكد من السماح بالعمل دون إنترنت.</li>
              <li>لإضافة اختصار للشاشة الرئيسية في المتصفح، اختر «إضافة إلى الشاشة الرئيسية».</li>
            </ol>
            <button
              type="button"
              onClick={() => setShowInstallModal(false)}
              className="w-full bg-blue-700 text-white text-xs font-extrabold py-2.5 rounded-xl"
            >
              متابعة استخدام التطبيق
            </button>
          </div>
        </div>
      )}

      {/* زر عائم أبيض بإطار وزائد زرقاء */}
      <button
        type="button"
        onClick={() => {
          if (['herder', 'buyer', 'customers', 'debts'].includes(section)) {
            openAddAccountModal(activeFolder);
          } else {
            setSection('sales');
          }
        }}
        aria-label="إضافة"
        className="fixed bottom-16 left-4 z-40 w-12 h-12 rounded-full bg-white border-2 border-blue-700 text-blue-700 text-2xl font-black shadow-xl flex items-center justify-center"
      >
        +
      </button>

      {/* شريط الملخص الداكن السفلي */}
      <footer className="fixed bottom-0 inset-x-0 z-30 bg-slate-900 text-white px-4 py-3 text-xs font-extrabold shadow-lg">
        <div className="max-w-3xl mx-auto pr-12 truncate">{bottomSummaryText}</div>
      </footer>
    </div>
  );
}
