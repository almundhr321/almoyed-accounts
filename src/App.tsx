import React, { useEffect, useMemo, useState } from 'react';
import Dexie, { type Table } from 'dexie';

type TabKey = 'sales' | 'accounts' | 'vouchers' | 'commission' | 'settings';
type AccountGroup = 'buyer' | 'customer' | 'debt';
type VoucherKind = 'receipt' | 'payment';

interface AccountItem {
  id?: number;
  name: string;
  group: AccountGroup;
  phone?: string;
  note?: string;
  createdAt: string;
}

interface SaleEntry {
  id?: number;
  dayKey: string;
  herderName: string; // الرعوي
  buyerName: string; // المجري
  qty: number;
  price: number;
  total: number;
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
  commissionRate: number; // افتراضي 5%
  currency: string;
}

class AlmoyedDB extends Dexie {
  accounts!: Table<AccountItem, number>;
  sales!: Table<SaleEntry, number>;
  vouchers!: Table<VoucherEntry, number>;
  settings!: Table<AppSettings, string>;

  constructor() {
    super('AlmoyedAccountsV2');
    this.version(1).stores({
      accounts: '++id, name, group, createdAt',
      sales: '++id, dayKey, herderName, buyerName, createdAt',
      vouchers: '++id, kind, accountId, createdAt',
      settings: 'id',
    });
  }
}

const db = new AlmoyedDB();

function formatMoney(n: number, currency = 'ر.ي') {
  return `${Math.round(n).toLocaleString('ar-EG')} ${currency}`;
}

function todayKey() {
  return new Date().toISOString().slice(0, 10);
}

export default function App() {
  const [activeTab, setActiveTab] = useState<TabKey>('sales');
  const [online, setOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  // البيانات
  const [accounts, setAccounts] = useState<AccountItem[]>([]);
  const [sales, setSales] = useState<SaleEntry[]>([]);
  const [vouchers, setVouchers] = useState<VoucherEntry[]>([]);
  const [settings, setSettings] = useState<AppSettings>({
    id: 'main',
    commissionRate: 5,
    currency: 'ر.ي',
  });

  // نموذج المبيعات المتتابع (الرعوي يبقى ثابتاً)
  const [dayKey, setDayKey] = useState<string>(todayKey());
  const [herderName, setHerderName] = useState<string>('');
  const [buyerName, setBuyerName] = useState<string>('');
  const [qty, setQty] = useState<string>('1');
  const [price, setPrice] = useState<string>('');
  const [selectedDayFolder, setSelectedDayFolder] = useState<string>(todayKey());
  const [toast, setToast] = useState<string>('');

  // تبويب الحسابات
  const [accountGroup, setAccountGroup] = useState<AccountGroup>('buyer');
  const [showAddAccount, setShowAddAccount] = useState<boolean>(false);
  const [newAccName, setNewAccName] = useState<string>('');
  const [newAccPhone, setNewAccPhone] = useState<string>('');
  const [newAccNote, setNewAccNote] = useState<string>('');
  const [statementAccountId, setStatementAccountId] = useState<number | null>(null);

  // تبويب السندات
  const [voucherKind, setVoucherKind] = useState<VoucherKind>('receipt');
  const [voucherAccountId, setVoucherAccountId] = useState<string>('');
  const [voucherMethod, setVoucherMethod] = useState<'cash' | 'transfer'>('cash');
  const [voucherAmount, setVoucherAmount] = useState<string>('');
  const [voucherNote, setVoucherNote] = useState<string>('');

  // النسخ الاحتياطي النصي
  const [backupText, setBackupText] = useState<string>('');

  const notify = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(''), 2600);
  };

  const loadAll = async () => {
    const existingSettings = await db.settings.get('main');
    if (!existingSettings) {
      await db.settings.put({ id: 'main', commissionRate: 5, currency: 'ر.ي' });
      setSettings({ id: 'main', commissionRate: 5, currency: 'ر.ي' });
    } else {
      setSettings(existingSettings);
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
    const onUp = () => setOnline(true);
    const onDown = () => setOnline(false);
    window.addEventListener('online', onUp);
    window.addEventListener('offline', onDown);
    return () => {
      window.removeEventListener('online', onUp);
      window.removeEventListener('offline', onDown);
    };
  }, []);

  // حسابات الأرصدة (له / عليه)
  const balancesByAccount = useMemo(() => {
    const map = new Map<number, { له: number; عليه: number; صافي: number }>();
    for (const acc of accounts) {
      if (acc.id != null) map.set(acc.id, { له: 0, عليه: 0, صافي: 0 });
    }

    for (const s of sales) {
      const matched = accounts.find(
        (a) => a.name.trim() === s.buyerName.trim()
      );
      if (matched?.id != null) {
        const cur = map.get(matched.id) ?? { له: 0, عليه: 0, صافي: 0 };
        cur.عليه += s.total;
        cur.صافي = cur.عليه - cur.له;
        map.set(matched.id, cur);
      }
    }

    for (const v of vouchers) {
      const cur = map.get(v.accountId) ?? { له: 0, عليه: 0, صافي: 0 };
      if (v.kind === 'receipt') {
        cur.له += v.amount;
      } else {
        cur.عليه += v.amount;
      }
      cur.صافي = cur.عليه - cur.له;
      map.set(v.accountId, cur);
    }

    return map;
  }, [accounts, sales, vouchers]);

  const totalSales = useMemo(
    () => sales.reduce((acc, s) => acc + s.total, 0),
    [sales]
  );

  const totalReceipts = useMemo(
    () =>
      vouchers
        .filter((v) => v.kind === 'receipt')
        .reduce((acc, v) => acc + v.amount, 0),
    [vouchers]
  );

  const totalPayments = useMemo(
    () =>
      vouchers
        .filter((v) => v.kind === 'payment')
        .reduce((acc, v) => acc + v.amount, 0),
    [vouchers]
  );

  const totalCommission = useMemo(
    () => (totalSales * settings.commissionRate) / 100,
    [totalSales, settings.commissionRate]
  );

  const dayFolders = useMemo(() => {
    const map = new Map<string, { count: number; total: number; herders: Set<string> }>();
    for (const s of sales) {
      const entry = map.get(s.dayKey) ?? {
        count: 0,
        total: 0,
        herders: new Set<string>(),
      };
      entry.count += 1;
      entry.total += s.total;
      if (s.herderName.trim()) entry.herders.add(s.herderName.trim());
      map.set(s.dayKey, entry);
    }
    return [...map.entries()].sort((a, b) => b[0].localeCompare(a[0]));
  }, [sales]);

  const lineTotal = useMemo(() => {
    const q = Number(qty) || 0;
    const p = Number(price) || 0;
    return Math.max(0, q * p);
  }, [qty, price]);

  // حفظ سطر مبيع مع إبقاء اسم الرعوي ثابتاً
  const handleSaveSale = async (keepHerderFocus = true) => {
    const h = herderName.trim();
    const b = buyerName.trim();
    const q = Number(qty);
    const p = Number(price);

    if (!h || !b || !Number.isFinite(q) || q <= 0 || !Number.isFinite(p) || p <= 0) {
      notify('أدخل اسم الرعوي والمجري والعدد والسعر بشكل صحيح');
      return;
    }

    const total = q * p;
    await db.sales.add({
      dayKey,
      herderName: h,
      buyerName: b,
      qty: q,
      price: p,
      total,
      createdAt: new Date().toISOString(),
    });

    // إنشاء حساب للمجري تلقائياً إذا لم يكن موجوداً
    const exists = accounts.some(
      (a) => a.name.trim().toLowerCase() === b.toLowerCase()
    );
    if (!exists) {
      await db.accounts.add({
        name: b,
        group: 'buyer',
        createdAt: new Date().toISOString(),
      });
    }

    setBuyerName('');
    setQty('1');
    setPrice('');
    setSelectedDayFolder(dayKey);
    await loadAll();
    notify(keepHerderFocus ? `تم حفظ مبيعات الرعوي (${h}) ← جاهز للتالي` : 'تم حفظ المبيع');
  };

  const handleFinishHerderDay = () => {
    setHerderName('');
    setBuyerName('');
    setQty('1');
    setPrice('');
    notify('تم إتمام مبيعات الرعوي لليوم');
  };

  const handleAddAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newAccName.trim()) return;
    await db.accounts.add({
      name: newAccName.trim(),
      group: accountGroup,
      phone: newAccPhone.trim() || undefined,
      note: newAccNote.trim() || undefined,
      createdAt: new Date().toISOString(),
    });
    setNewAccName('');
    setNewAccPhone('');
    setNewAccNote('');
    setShowAddAccount(false);
    await loadAll();
    notify('تمت إضافة الحساب');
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
    await loadAll();
    notify(voucherKind === 'receipt' ? 'تم تسجيل سند القبض' : 'تم تسجيل سند الصرف');
  };

  const handleExportBackup = async () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      settings,
      accounts,
      sales,
      vouchers,
    };
    const text = JSON.stringify(payload, null, 2);
    setBackupText(text);
    try {
      await navigator.clipboard?.writeText(text);
      notify('تم إنشاء النسخة الاحتياطية ونسخها للحافظة');
    } catch {
      notify('تم إنشاء النسخة الاحتياطية النصية');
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
              currency: parsed.settings.currency || 'ر.ي',
            });
          }
        }
      );
      await loadAll();
      notify('تمت استعادة النسخة الاحتياطية بنجاح');
    } catch {
      notify('نص النسخة الاحتياطية غير صالح');
    }
  };

  const handleSaveSettings = async (rate: number, currency: string) => {
    const next: AppSettings = {
      id: 'main',
      commissionRate: Math.max(0, rate),
      currency: currency.trim() || 'ر.ي',
    };
    await db.settings.put(next);
    setSettings(next);
    notify('تم حفظ الإعدادات');
  };

  const filteredAccounts = accounts.filter((a) => a.group === accountGroup);
  const selectedStatementAccount = accounts.find((a) => a.id === statementAccountId) || null;

  return (
    <div dir="rtl" className="min-h-screen bg-slate-100 text-slate-900 pb-24">
      {/* الترويسة الزرقاء */}
      <header className="sticky top-0 z-30 bg-gradient-to-l from-blue-800 via-blue-700 to-indigo-700 text-white shadow-md">
        <div className="max-w-3xl mx-auto px-4 py-3.5 flex items-center justify-between gap-3">
          <div>
            <h1 className="text-lg font-extrabold tracking-tight">المؤيد المريسي</h1>
            <p className="text-xs text-blue-100">
              تطبيق حسابات ومبيعات • حفظ فوري (Offline-First)
            </p>
          </div>
          <span
            className={`px-3 py-1 rounded-full text-xs font-bold ${
              online ? 'bg-emerald-500 text-white' : 'bg-amber-500 text-slate-950'
            }`}
          >
            {online ? 'متصل' : 'أوفلاين'}
          </span>
        </div>
      </header>

      {/* إشعار سريع */}
      {toast && (
        <div className="fixed top-20 left-1/2 -translate-x-1/2 z-50 bg-slate-900 text-white text-xs font-bold px-4 py-2.5 rounded-full shadow-lg">
          {toast}
        </div>
      )}

      <main className="max-w-3xl mx-auto px-3.5 pt-4 space-y-4">
        {/* شريط ملخص سريع */}
        <section className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          <div className="bg-white rounded-2xl p-3 shadow-sm border border-blue-100">
            <div className="text-[11px] text-slate-500 font-semibold">إجمالي المبيعات</div>
            <div className="text-sm font-extrabold text-blue-700 mt-1">
              {formatMoney(totalSales, settings.currency)}
            </div>
          </div>
          <div className="bg-white rounded-2xl p-3 shadow-sm border border-emerald-100">
            <div className="text-[11px] text-slate-500 font-semibold">المستلم (قبض)</div>
            <div className="text-sm font-extrabold text-emerald-600 mt-1">
              {formatMoney(totalReceipts, settings.currency)}
            </div>
          </div>
          <div className="bg-white rounded-2xl p-3 shadow-sm border border-rose-100">
            <div className="text-[11px] text-slate-500 font-semibold">المنصرف (صرف)</div>
            <div className="text-sm font-extrabold text-rose-600 mt-1">
              {formatMoney(totalPayments, settings.currency)}
            </div>
          </div>
          <div className="bg-white rounded-2xl p-3 shadow-sm border border-purple-100">
            <div className="text-[11px] text-slate-500 font-semibold">
              دخل الدلايل ({settings.commissionRate}%)
            </div>
            <div className="text-sm font-extrabold text-purple-700 mt-1">
              {formatMoney(totalCommission, settings.currency)}
            </div>
          </div>
        </section>

        {/* 1. تبويب المبيعات */}
        {activeTab === 'sales' && (
          <section className="space-y-4">
            <div className="bg-white rounded-2xl p-4 shadow-sm border border-slate-200 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="font-extrabold text-base text-blue-900">
                  إدخال مبيعات متتابع للرعوي
                </h2>
                <input
                  type="date"
                  value={dayKey}
                  onChange={(e) => setDayKey(e.target.value)}
                  className="border border-slate-300 rounded-xl px-2.5 py-1.5 text-xs font-semibold"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    اسم الرعوي (يبقى ثابتاً)
                  </label>
                  <input
                    type="text"
                    value={herderName}
                    onChange={(e) => setHerderName(e.target.value)}
                    placeholder="مثال: رعوي صنعاء"
                    className="w-full border-2 border-blue-200 focus:border-blue-600 rounded-xl px-3 py-2 text-sm outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    اسم المجري / المشتري
                  </label>
                  <input
                    type="text"
                    value={buyerName}
                    onChange={(e) => setBuyerName(e.target.value)}
                    placeholder="مثال: أبو محمد"
                    className="w-full border border-slate-300 focus:border-blue-600 rounded-xl px-3 py-2 text-sm outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2.5">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">العدد</label>
                  <input
                    type="number"
                    min="1"
                    value={qty}
                    onChange={(e) => setQty(e.target.value)}
                    className="w-full border border-slate-300 rounded-xl px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">السعر</label>
                  <input
                    type="number"
                    min="0"
                    value={price}
                    onChange={(e) => setPrice(e.target.value)}
                    placeholder="0"
                    className="w-full border border-slate-300 rounded-xl px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">الجملة</label>
                  <div className="w-full bg-blue-50 border border-blue-200 text-blue-900 font-extrabold rounded-xl px-3 py-2 text-sm">
                    {formatMoney(lineTotal, settings.currency)}
                  </div>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => handleSaveSale(true)}
                  className="flex-1 bg-blue-700 hover:bg-blue-800 text-white font-extrabold py-2.5 px-4 rounded-xl shadow-sm transition"
                >
                  حفظ الرعوي ← الرعوي التالي
                </button>
                <button
                  type="button"
                  onClick={handleFinishHerderDay}
                  className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold py-2.5 px-4 rounded-xl transition"
                >
                  إتمام مبيعات الرعوي لليوم
                </button>
              </div>
            </div>

            {/* مجلدات مبيعات الأيام */}
            <div className="bg-white rounded-2xl p-4 shadow-sm border border-slate-200 space-y-3">
              <h3 className="font-extrabold text-sm text-slate-800">مجلدات مبيعات الأيام</h3>
              {dayFolders.length === 0 ? (
                <p className="text-xs text-slate-400">لا توجد مبيعات مسجلة بعد.</p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {dayFolders.map(([d, info]) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => setSelectedDayFolder(d)}
                      className={`px-3 py-2 rounded-xl text-xs font-bold border text-right transition ${
                        selectedDayFolder === d
                          ? 'bg-indigo-600 text-white border-indigo-600'
                          : 'bg-slate-50 text-slate-700 border-slate-200'
                      }`}
                    >
                      <div>📁 {d}</div>
                      <div className="opacity-85">
                        {info.count} عملية • {formatMoney(info.total, settings.currency)}
                      </div>
                    </button>
                  ))}
                </div>
              )}

              <div className="divide-y divide-slate-100">
                {sales
                  .filter((s) => s.dayKey === selectedDayFolder)
                  .map((s) => (
                    <div
                      key={s.id}
                      className="py-2.5 flex items-center justify-between text-xs gap-2"
                    >
                      <div>
                        <span className="font-extrabold text-blue-800">{s.herderName}</span>
                        <span className="mx-1.5 text-slate-400">→</span>
                        <span className="font-bold text-slate-800">{s.buyerName}</span>
                        <span className="text-slate-500 mr-2">
                          ({s.qty} × {s.price})
                        </span>
                      </div>
                      <div className="font-extrabold text-emerald-700">
                        {formatMoney(s.total, settings.currency)}
                      </div>
                    </div>
                  ))}
              </div>
            </div>
          </section>
        )}

        {/* 2. تبويب الحسابات (المجري / العملاء / الديون) */}
        {activeTab === 'accounts' && (
          <section className="space-y-3">
            <div className="bg-white rounded-2xl p-3 shadow-sm border border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <div className="flex gap-1.5">
                {[
                  { key: 'buyer', label: 'حساب المجري' },
                  { key: 'customer', label: 'العملاء' },
                  { key: 'debt', label: 'الديون' },
                ].map((g) => (
                  <button
                    key={g.key}
                    type="button"
                    onClick={() => {
                      setAccountGroup(g.key as AccountGroup);
                      setStatementAccountId(null);
                    }}
                    className={`px-3 py-1.5 rounded-xl text-xs font-extrabold transition ${
                      accountGroup === g.key
                        ? 'bg-blue-700 text-white'
                        : 'bg-slate-100 text-slate-700'
                    }`}
                  >
                    {g.label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => setShowAddAccount((v) => !v)}
                className="bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold px-3 py-1.5 rounded-xl"
              >
                + حساب جديد
              </button>
            </div>

            {showAddAccount && (
              <form
                onSubmit={handleAddAccount}
                className="bg-white rounded-2xl p-4 shadow-sm border border-emerald-200 space-y-2.5"
              >
                <div className="font-extrabold text-sm text-emerald-800">إضافة حساب جديد</div>
                <input
                  type="text"
                  value={newAccName}
                  onChange={(e) => setNewAccName(e.target.value)}
                  placeholder="اسم الحساب"
                  className="w-full border border-slate-300 rounded-xl px-3 py-2 text-sm"
                  required
                />
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={newAccPhone}
                    onChange={(e) => setNewAccPhone(e.target.value)}
                    placeholder="رقم الهاتف (اختياري)"
                    className="border border-slate-300 rounded-xl px-3 py-2 text-sm"
                  />
                  <input
                    type="text"
                    value={newAccNote}
                    onChange={(e) => setNewAccNote(e.target.value)}
                    placeholder="ملاحظة (اختياري)"
                    className="border border-slate-300 rounded-xl px-3 py-2 text-sm"
                  />
                </div>
                <button
                  type="submit"
                  className="bg-emerald-600 text-white font-bold text-sm px-4 py-2 rounded-xl"
                >
                  حفظ الحساب
                </button>
              </form>
            )}

            <div className="space-y-2.5">
              {filteredAccounts.length === 0 ? (
                <div className="bg-white rounded-2xl p-6 text-center text-xs text-slate-400">
                  لا توجد حسابات في هذا القسم بعد.
                </div>
              ) : (
                filteredAccounts.map((acc) => {
                  const bal = (acc.id != null && balancesByAccount.get(acc.id)) || {
                    له: 0,
                    عليه: 0,
                    صافي: 0,
                  };
                  return (
                    <div
                      key={acc.id}
                      className="bg-white rounded-2xl p-4 shadow-sm border border-slate-200 flex items-center justify-between gap-3"
                    >
                      <div>
                        <div className="font-extrabold text-sm text-slate-900">{acc.name}</div>
                        <div className="text-xs text-slate-500 mt-1 flex gap-3">
                          <span className="text-emerald-700 font-bold">
                            له: {formatMoney(bal.له, settings.currency)}
                          </span>
                          <span className="text-rose-700 font-bold">
                            عليه: {formatMoney(bal.عليه, settings.currency)}
                          </span>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setStatementAccountId(acc.id ?? null)}
                        className="bg-indigo-50 text-indigo-700 hover:bg-indigo-100 text-xs font-extrabold px-3 py-2 rounded-xl"
                      >
                        كشف حساب
                      </button>
                    </div>
                  );
                })
              )}
            </div>

            {selectedStatementAccount && (
              <div className="bg-white rounded-2xl p-4 shadow-sm border border-indigo-200 space-y-2">
                <div className="flex items-center justify-between">
                  <h3 className="font-extrabold text-sm text-indigo-900">
                    كشف حساب: {selectedStatementAccount.name}
                  </h3>
                  <button
                    type="button"
                    onClick={() => setStatementAccountId(null)}
                    className="text-xs text-slate-500 font-bold"
                  >
                    إغلاق
                  </button>
                </div>
                <div className="divide-y divide-slate-100 text-xs">
                  {vouchers
                    .filter((v) => v.accountId === selectedStatementAccount.id)
                    .map((v) => (
                      <div key={v.id} className="py-2 flex justify-between">
                        <span>
                          {v.kind === 'receipt' ? 'قبض' : 'صرف'} • {v.note || v.method}
                        </span>
                        <span
                          className={
                            v.kind === 'receipt'
                              ? 'text-emerald-700 font-bold'
                              : 'text-rose-700 font-bold'
                          }
                        >
                          {formatMoney(v.amount, settings.currency)}
                        </span>
                      </div>
                    ))}
                </div>
              </div>
            )}
          </section>
        )}

        {/* 3. تبويب المستلم والمنصرف */}
        {activeTab === 'vouchers' && (
          <section className="space-y-4">
            <form
              onSubmit={handleAddVoucher}
              className="bg-white rounded-2xl p-4 shadow-sm border border-slate-200 space-y-3"
            >
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setVoucherKind('receipt')}
                  className={`py-2.5 rounded-xl text-sm font-extrabold transition ${
                    voucherKind === 'receipt'
                      ? 'bg-emerald-600 text-white'
                      : 'bg-slate-100 text-slate-700'
                  }`}
                >
                  سند قبض (مستلم)
                </button>
                <button
                  type="button"
                  onClick={() => setVoucherKind('payment')}
                  className={`py-2.5 rounded-xl text-sm font-extrabold transition ${
                    voucherKind === 'payment'
                      ? 'bg-rose-600 text-white'
                      : 'bg-slate-100 text-slate-700'
                  }`}
                >
                  سند صرف (منصرف)
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <select
                  value={voucherAccountId}
                  onChange={(e) => setVoucherAccountId(e.target.value)}
                  className="border border-slate-300 rounded-xl px-3 py-2.5 text-sm bg-white"
                  required
                >
                  <option value="">اختر الحساب</option>
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
                <select
                  value={voucherMethod}
                  onChange={(e) => setVoucherMethod(e.target.value as 'cash' | 'transfer')}
                  className="border border-slate-300 rounded-xl px-3 py-2.5 text-sm bg-white"
                >
                  <option value="cash">نقدي (الصندوق)</option>
                  <option value="transfer">تحويل / شبكة</option>
                </select>
              </div>

              <input
                type="number"
                min="1"
                value={voucherAmount}
                onChange={(e) => setVoucherAmount(e.target.value)}
                placeholder="المبلغ"
                className="w-full border border-slate-300 rounded-xl px-3 py-2.5 text-sm"
                required
              />

              <input
                type="text"
                value={voucherNote}
                onChange={(e) => setVoucherNote(e.target.value)}
                placeholder="البيان / ملاحظات"
                className="w-full border border-slate-300 rounded-xl px-3 py-2.5 text-sm"
              />

              <button
                type="submit"
                className={`w-full py-3 rounded-xl text-white font-extrabold text-sm ${
                  voucherKind === 'receipt' ? 'bg-emerald-600' : 'bg-rose-600'
                }`}
              >
                ترحيل السند
              </button>
            </form>

            <div className="bg-white rounded-2xl p-4 shadow-sm border border-slate-200 divide-y divide-slate-100">
              {vouchers.length === 0 ? (
                <p className="text-xs text-slate-400">لا توجد سندات مرحلة بعد.</p>
              ) : (
                vouchers.map((v) => (
                  <div key={v.id} className="py-2.5 flex items-center justify-between text-xs">
                    <div>
                      <span
                        className={`font-extrabold px-2 py-0.5 rounded-md ml-2 ${
                          v.kind === 'receipt'
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-rose-100 text-rose-800'
                        }`}
                      >
                        {v.kind === 'receipt' ? 'قبض' : 'صرف'}
                      </span>
                      <span className="font-bold text-slate-800">{v.accountName}</span>
                      {v.note && <span className="text-slate-500 mr-2">• {v.note}</span>}
                    </div>
                    <div className="font-extrabold text-slate-900">
                      {formatMoney(v.amount, settings.currency)}
                    </div>
                  </div>
                ))
              )}
            </div>
          </section>
        )}

        {/* 4. تبويب دخل الدلايل */}
        {activeTab === 'commission' && (
          <section className="bg-white rounded-2xl p-4 shadow-sm border border-purple-200 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-extrabold text-base text-purple-900">
                دخل الدلايل ({settings.commissionRate}%)
              </h2>
              <span className="text-sm font-extrabold text-purple-700">
                {formatMoney(totalCommission, settings.currency)}
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs text-right border-collapse">
                <thead>
                  <tr className="bg-purple-50 text-purple-900">
                    <th className="p-2.5 rounded-r-xl">التاريخ</th>
                    <th className="p-2.5">العمليات</th>
                    <th className="p-2.5">جملة المبيع</th>
                    <th className="p-2.5 rounded-l-xl">الدلالة</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {dayFolders.map(([d, info]) => {
                    const comm = (info.total * settings.commissionRate) / 100;
                    return (
                      <tr key={d}>
                        <td className="p-2.5 font-bold">{d}</td>
                        <td className="p-2.5">{info.count}</td>
                        <td className="p-2.5">{formatMoney(info.total, settings.currency)}</td>
                        <td className="p-2.5 font-extrabold text-purple-700">
                          {formatMoney(comm, settings.currency)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {/* 5. تبويب الإعدادات والنسخ الاحتياطي */}
        {activeTab === 'settings' && (
          <section className="space-y-4">
            <div className="bg-white rounded-2xl p-4 shadow-sm border border-slate-200 space-y-3">
              <h2 className="font-extrabold text-base text-slate-900">إعدادات النظام</h2>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    نسبة الدلالة (%)
                  </label>
                  <input
                    type="number"
                    step="0.5"
                    defaultValue={settings.commissionRate}
                    id="comm-rate-input"
                    className="w-full border border-slate-300 rounded-xl px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">العملة</label>
                  <input
                    type="text"
                    defaultValue={settings.currency}
                    id="currency-input"
                    className="w-full border border-slate-300 rounded-xl px-3 py-2 text-sm"
                  />
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  const r = Number(
                    (document.getElementById('comm-rate-input') as HTMLInputElement)?.value
                  );
                  const c =
                    (document.getElementById('currency-input') as HTMLInputElement)?.value ||
                    'ر.ي';
                  handleSaveSettings(r, c);
                }}
                className="bg-blue-700 text-white text-sm font-extrabold px-4 py-2 rounded-xl"
              >
                حفظ الإعدادات
              </button>
            </div>

            <div className="bg-white rounded-2xl p-4 shadow-sm border border-slate-200 space-y-3">
              <h2 className="font-extrabold text-base text-slate-900">
                النسخ الاحتياطي النصي (JSON)
              </h2>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={handleExportBackup}
                  className="bg-indigo-600 text-white text-xs font-extrabold px-4 py-2.5 rounded-xl"
                >
                  إنشاء ونسخ نسخة احتياطية
                </button>
                <button
                  type="button"
                  onClick={handleImportBackup}
                  className="bg-slate-800 text-white text-xs font-extrabold px-4 py-2.5 rounded-xl"
                >
                  استعادة من النص
                </button>
              </div>
              <textarea
                rows={6}
                value={backupText}
                onChange={(e) => setBackupText(e.target.value)}
                placeholder="سيظهر هنا نص النسخة الاحتياطية، أو الصق نسخة سابقة لاستعادتها..."
                className="w-full border border-slate-300 rounded-xl p-3 text-xs font-mono"
              />
            </div>
          </section>
        )}
      </main>

      {/* زر عائم للإضافة السريعة */}
      <button
        type="button"
        onClick={() => setActiveTab('sales')}
        aria-label="إضافة سريعة"
        className="fixed bottom-20 left-5 z-40 w-13 h-13 rounded-full bg-blue-700 hover:bg-blue-800 text-white text-2xl font-bold shadow-xl flex items-center justify-center"
      >
        +
      </button>

      {/* شريط التنقل السفلي */}
      <nav className="fixed bottom-0 inset-x-0 z-30 bg-white border-t border-slate-200 shadow-lg">
        <div className="max-w-3xl mx-auto grid grid-cols-5 text-[11px] font-extrabold">
          {[
            { key: 'sales', label: 'المبيعات', icon: '🧾' },
            { key: 'accounts', label: 'الحسابات', icon: '👥' },
            { key: 'vouchers', label: 'قبض/صرف', icon: '💸' },
            { key: 'commission', label: 'الدلايل', icon: '📊' },
            { key: 'settings', label: 'الإعدادات', icon: '⚙️' },
          ].map((t) => {
            const active = activeTab === t.key;
            return (
              <button
                key={t.key}
                type="button"
                onClick={() => setActiveTab(t.key as TabKey)}
                className={`py-2.5 flex flex-col items-center justify-center gap-0.5 border-t-2 transition ${
                  active
                    ? 'border-blue-700 text-blue-700 bg-blue-50/60'
                    : 'border-transparent text-slate-500'
                }`}
              >
                <span className="text-sm">{t.icon}</span>
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
