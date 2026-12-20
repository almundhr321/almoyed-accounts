import { useEffect, useMemo, useState } from 'react';
import { NavLink, Route, Routes } from 'react-router-dom';
import { db, AccountRecord, SaleRecord, VoucherRecord } from './db/database';
import {
  buildSaleTransactions,
  buildVoucherTransaction,
  calcCommission,
  calcLineTotal,
  recomputeBalances,
} from './engine/accounting';

type SaleDraftItem = {
  supplierId: string;
  itemName: string;
  qty: string;
  unitPrice: string;
};

const formatMoney = (val: number) =>
  new Intl.NumberFormat('ar-YE', { maximumFractionDigits: 0 }).format(Math.round(val));

export default function App() {
  const [accounts, setAccounts] = useState<AccountRecord[]>([]);
  const [sales, setSales] = useState<SaleRecord[]>([]);
  const [vouchers, setVouchers] = useState<VoucherRecord[]>([]);
  const [commissionRate, setCommissionRate] = useState(5);
  const [openingCash, setOpeningCash] = useState(0);
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [statusMsg, setStatusMsg] = useState('');

  // نموذج إضافة حساب (رعوي / مجبري)
  const [accRole, setAccRole] = useState<'supplier' | 'buyer'>('supplier');
  const [accName, setAccName] = useState('');
  const [accPhone, setAccPhone] = useState('');

  // نموذج المبيعات متعددة الأصناف
  const [saleDate, setSaleDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [buyerId, setBuyerId] = useState('');
  const [saleNotes, setSaleNotes] = useState('');
  const [items, setItems] = useState<SaleDraftItem[]>([
    { supplierId: '', itemName: '', qty: '1', unitPrice: '0' },
  ]);

  // نموذج سند قبض / صرف
  const [voucherKind, setVoucherKind] = useState<'receipt' | 'payment'>('receipt');
  const [voucherAccountId, setVoucherAccountId] = useState('');
  const [voucherAmount, setVoucherAmount] = useState('');
  const [voucherMethod, setVoucherMethod] = useState<'cash' | 'transfer' | 'other'>('cash');
  const [voucherDesc, setVoucherDesc] = useState('');

  const reloadAll = async () => {
    const [accs, sls, vcs, st] = await Promise.all([
      db.accounts.toArray(),
      db.sales.orderBy('date').reverse().toArray(),
      db.vouchers.orderBy('date').reverse().toArray(),
      db.settings.get('app_settings'),
    ]);
    setAccounts(accs.filter((a) => !a.archived));
    setSales(sls);
    setVouchers(vcs);
    if (st) {
      setCommissionRate(st.commissionRatePercent);
      setOpeningCash(st.openingCashBalance);
    }
  };

  useEffect(() => {
    reloadAll();
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const suppliers = useMemo(() => accounts.filter((a) => a.role === 'supplier'), [accounts]);
  const buyers = useMemo(() => accounts.filter((a) => a.role === 'buyer'), [accounts]);

  const ledgerSummary = useMemo(() => {
    const now = new Date().toISOString();
    const txs = [
      ...sales.flatMap((s) => buildSaleTransactions(s, now)),
      ...vouchers.filter((v) => !v.voided).map((v) => buildVoucherTransaction(v, now)),
    ];
    return recomputeBalances(accounts, txs, openingCash);
  }, [accounts, sales, vouchers, openingCash]);

  const addAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!accName.trim()) return;
    const record: AccountRecord = {
      id: `acc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      role: accRole,
      name: accName.trim(),
      phone: accPhone.trim() || undefined,
      createdAt: new Date().toISOString(),
    };
    await db.accounts.add(record);
    setAccName('');
    setAccPhone('');
    setStatusMsg(`تمت إضافة ${accRole === 'supplier' ? 'الرعوي' : 'المجبري'}: ${record.name}`);
    await reloadAll();
  };

  const addSale = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!buyerId) {
      setStatusMsg('اختر المجبري أولاً.');
      return;
    }
    const parsedItems = items
      .map((it) => ({
        supplierId: it.supplierId,
        itemName: it.itemName.trim() || undefined,
        qty: Number(it.qty),
        unitPrice: Number(it.unitPrice),
      }))
      .filter((it) => it.supplierId && it.qty > 0 && it.unitPrice >= 0);

    if (parsedItems.length === 0) {
      setStatusMsg('أضف صنفاً واحداً على الأقل مع تحديد الرعوي والعدد والسعر.');
      return;
    }

    const totalAmount = parsedItems.reduce(
      (sum, it) => sum + calcLineTotal(it.qty, it.unitPrice),
      0
    );
    const commissionAmount = calcCommission(totalAmount, commissionRate, 'round');
    const now = new Date().toISOString();
    const sale: SaleRecord = {
      id: `sale_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      date: saleDate,
      buyerId,
      commissionRateBps: Math.round(commissionRate * 100),
      items: parsedItems,
      totalAmount,
      commissionAmount,
      notes: saleNotes.trim() || undefined,
      createdAt: now,
      updatedAt: now,
    };

    await db.sales.add(sale);
    setSaleNotes('');
    setItems([{ supplierId: suppliers[0]?.id ?? '', itemName: '', qty: '1', unitPrice: '0' }]);
    setStatusMsg(`تم حفظ عملية البيع بإجمالي ${formatMoney(totalAmount)}.`);
    await reloadAll();
  };

  const addVoucher = async (e: React.FormEvent) => {
    e.preventDefault();
    const amt = Math.round(Number(voucherAmount));
    if (!voucherAccountId || amt <= 0) {
      setStatusMsg('اختر الحساب وأدخل مبلغاً صحيحاً.');
      return;
    }
    const now = new Date().toISOString();
    const voucher: VoucherRecord = {
      id: `vch_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      voucherNo: `${voucherKind === 'receipt' ? 'RV' : 'PV'}-${vouchers.length + 1}`,
      kind: voucherKind,
      accountId: voucherAccountId,
      amount: amt,
      method: voucherMethod,
      date: new Date().toISOString().slice(0, 10),
      description: voucherDesc.trim() || (voucherKind === 'receipt' ? 'سند قبض' : 'سند صرف'),
      createdAt: now,
      updatedAt: now,
    };
    await db.vouchers.add(voucher);
    setVoucherAmount('');
    setVoucherDesc('');
    setStatusMsg(`تم ترحيل السند ${voucher.voucherNo}.`);
    await reloadAll();
  };

  const saveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    await db.settings.put({
      id: 'app_settings',
      businessName: 'المؤيد المريسي',
      ownerName: 'المؤيد المريسي',
      currency: 'YER',
      commissionRatePercent: commissionRate,
      commissionRounding: 'round',
      openingCashBalance: openingCash,
      darkMode: false,
    });
    setStatusMsg('تم حفظ الإعدادات محلياً.');
    await reloadAll();
  };

  const totalSales = sales.filter((s) => !s.voided).reduce((sum, s) => sum + s.totalAmount, 0);

  return (
    <div className="min-h-screen bg-slate-100 text-slate-900 pb-24">
      <header className="sticky top-0 z-20 bg-[#0f3d5e] text-white px-4 py-3 shadow flex items-center justify-between">
        <div>
          <h1 className="text-lg font-bold">المؤيد المريسي</h1>
          <p className="text-xs text-slate-200">نظام الحراج والمبيعات والحسابات (Offline-First)</p>
        </div>
        <span
          className={`text-xs px-2.5 py-1 rounded-full font-medium ${
            isOnline ? 'bg-emerald-600 text-white' : 'bg-amber-500 text-slate-950'
          }`}
        >
          {isOnline ? 'متصل' : 'غير متصل'}
        </span>
      </header>

      {statusMsg && (
        <div className="mx-3 mt-3 rounded-lg bg-emerald-50 border border-emerald-300 px-3 py-2 text-sm text-emerald-900 flex justify-between items-center">
          <span>{statusMsg}</span>
          <button onClick={() => setStatusMsg('')} className="text-xs font-bold">
            إغلاق
          </button>
        </div>
      )}

      <main className="p-3 max-w-3xl mx-auto space-y-4">
        <Routes>
          <Route
            path="/"
            element={
              <section className="space-y-3">
                <div className="grid grid-cols-2 gap-3">
                  <div className="bg-white rounded-xl p-3.5 shadow-sm border">
                    <div className="text-xs text-slate-500">إجمالي المبيعات</div>
                    <div className="text-xl font-bold text-[#0f3d5e] mt-1">
                      {formatMoney(totalSales)}
                    </div>
                  </div>
                  <div className="bg-white rounded-xl p-3.5 shadow-sm border">
                    <div className="text-xs text-slate-500">رصيد الصندوق</div>
                    <div className="text-xl font-bold text-emerald-700 mt-1">
                      {formatMoney(ledgerSummary.cashBalance)}
                    </div>
                  </div>
                  <div className="bg-white rounded-xl p-3.5 shadow-sm border">
                    <div className="text-xs text-slate-500">دخل الدلايل</div>
                    <div className="text-xl font-bold text-slate-800 mt-1">
                      {formatMoney(ledgerSummary.commissionTotal)}
                    </div>
                  </div>
                  <div className="bg-white rounded-xl p-3.5 shadow-sm border">
                    <div className="text-xs text-slate-500">عدد العمليات</div>
                    <div className="text-xl font-bold text-slate-800 mt-1">{sales.length}</div>
                  </div>
                </div>
              </section>
            }
          />

          <Route
            path="/sales"
            element={
              <form onSubmit={addSale} className="bg-white rounded-xl p-4 shadow-sm border space-y-3">
                <h2 className="font-bold text-[#0f3d5e]">إضافة عملية بيع (متعددة الأصناف)</h2>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="date"
                    value={saleDate}
                    onChange={(e) => setSaleDate(e.target.value)}
                    className="border rounded-lg px-3 py-2 text-sm"
                  />
                  <select
                    value={buyerId}
                    onChange={(e) => setBuyerId(e.target.value)}
                    className="border rounded-lg px-3 py-2 text-sm"
                  >
                    <option value="">اختر المجبري</option>
                    {buyers.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                </div>

                {items.map((it, idx) => (
                  <div key={idx} className="grid grid-cols-2 gap-2 p-2.5 bg-slate-50 rounded-lg border">
                    <select
                      value={it.supplierId}
                      onChange={(e) => {
                        const copy = [...items];
                        copy[idx].supplierId = e.target.value;
                        setItems(copy);
                      }}
                      className="border rounded-lg px-2 py-2 text-sm bg-white"
                    >
                      <option value="">اختر الرعوي</option>
                      {suppliers.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                    <input
                      placeholder="نوع القات (اختياري)"
                      value={it.itemName}
                      onChange={(e) => {
                        const copy = [...items];
                        copy[idx].itemName = e.target.value;
                        setItems(copy);
                      }}
                      className="border rounded-lg px-2 py-2 text-sm bg-white"
                    />
                    <input
                      type="number"
                      min={1}
                      placeholder="العدد"
                      value={it.qty}
                      onChange={(e) => {
                        const copy = [...items];
                        copy[idx].qty = e.target.value;
                        setItems(copy);
                      }}
                      className="border rounded-lg px-2 py-2 text-sm bg-white"
                    />
                    <input
                      type="number"
                      min={0}
                      placeholder="السعر للوحدة"
                      value={it.unitPrice}
                      onChange={(e) => {
                        const copy = [...items];
                        copy[idx].unitPrice = e.target.value;
                        setItems(copy);
                      }}
                      className="border rounded-lg px-2 py-2 text-sm bg-white"
                    />
                  </div>
                ))}

                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setItems([...items, { supplierId: '', itemName: '', qty: '1', unitPrice: '0' }])
                    }
                    className="flex-1 border border-[#0f3d5e] text-[#0f3d5e] rounded-lg py-2.5 text-sm font-semibold"
                  >
                    + إضافة صنف
                  </button>
                  <button
                    type="submit"
                    className="flex-1 bg-emerald-600 text-white rounded-lg py-2.5 text-sm font-semibold"
                  >
                    حفظ البيع
                  </button>
                </div>
              </form>
            }
          />

          <Route
            path="/accounts"
            element={
              <div className="space-y-4">
                <form onSubmit={addAccount} className="bg-white rounded-xl p-4 shadow-sm border space-y-2.5">
                  <h2 className="font-bold text-[#0f3d5e]">إضافة رعوي أو مجبري</h2>
                  <div className="grid grid-cols-3 gap-2">
                    <select
                      value={accRole}
                      onChange={(e) => setAccRole(e.target.value as 'supplier' | 'buyer')}
                      className="border rounded-lg px-2 py-2 text-sm"
                    >
                      <option value="supplier">رعوي</option>
                      <option value="buyer">مجبري</option>
                    </select>
                    <input
                      placeholder="الاسم"
                      value={accName}
                      onChange={(e) => setAccName(e.target.value)}
                      className="border rounded-lg px-3 py-2 text-sm"
                    />
                    <input
                      placeholder="الهاتف (اختياري)"
                      value={accPhone}
                      onChange={(e) => setAccPhone(e.target.value)}
                      className="border rounded-lg px-3 py-2 text-sm"
                    />
                  </div>
                  <button className="w-full bg-[#0f3d5e] text-white rounded-lg py-2.5 text-sm font-semibold">
                    إضافة الحساب
                  </button>
                </form>

                <div className="bg-white rounded-xl p-4 shadow-sm border space-y-2">
                  <h3 className="font-bold text-slate-800">دفاتر الحسابات المستقلة</h3>
                  {accounts.length === 0 && (
                    <p className="text-sm text-slate-500">لا توجد حسابات مسجلة بعد.</p>
                  )}
                  {accounts.map((a) => (
                    <div
                      key={a.id}
                      className="flex items-center justify-between border-b last:border-b-0 py-2 text-sm"
                    >
                      <div>
                        <span className="font-semibold">{a.name}</span>
                        <span className="mr-2 text-xs px-2 py-0.5 rounded bg-slate-100 text-slate-600">
                          {a.role === 'supplier' ? 'رعوي' : 'مجبري'}
                        </span>
                      </div>
                      <span className="font-bold text-[#0f3d5e]">
                        {formatMoney(ledgerSummary.accountBalances.get(a.id) ?? 0)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            }
          />

          <Route
            path="/vouchers"
            element={
              <form onSubmit={addVoucher} className="bg-white rounded-xl p-4 shadow-sm border space-y-2.5">
                <h2 className="font-bold text-[#0f3d5e]">سند قبض / صرف</h2>
                <div className="grid grid-cols-2 gap-2">
                  <select
                    value={voucherKind}
                    onChange={(e) => setVoucherKind(e.target.value as 'receipt' | 'payment')}
                    className="border rounded-lg px-3 py-2 text-sm"
                  >
                    <option value="receipt">سند قبض (من مجبري)</option>
                    <option value="payment">سند صرف (إلى رعوي)</option>
                  </select>
                  <select
                    value={voucherMethod}
                    onChange={(e) =>
                      setVoucherMethod(e.target.value as 'cash' | 'transfer' | 'other')
                    }
                    className="border rounded-lg px-3 py-2 text-sm"
                  >
                    <option value="cash">نقدي (الصندوق)</option>
                    <option value="transfer">تحويل</option>
                    <option value="other">أخرى</option>
                  </select>
                </div>
                <select
                  value={voucherAccountId}
                  onChange={(e) => setVoucherAccountId(e.target.value)}
                  className="w-full border rounded-lg px-3 py-2 text-sm"
                >
                  <option value="">اختر الحساب</option>
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name} ({a.role === 'supplier' ? 'رعوي' : 'مجبري'})
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  min={1}
                  placeholder="المبلغ"
                  value={voucherAmount}
                  onChange={(e) => setVoucherAmount(e.target.value)}
                  className="w-full border rounded-lg px-3 py-2 text-sm"
                />
                <input
                  placeholder="البيان / ملاحظات"
                  value={voucherDesc}
                  onChange={(e) => setVoucherDesc(e.target.value)}
                  className="w-full border rounded-lg px-3 py-2 text-sm"
                />
                <button className="w-full bg-emerald-600 text-white rounded-lg py-2.5 text-sm font-semibold">
                  ترحيل السند
                </button>
              </form>
            }
          />

          <Route
            path="/settings"
            element={
              <form onSubmit={saveSettings} className="bg-white rounded-xl p-4 shadow-sm border space-y-3">
                <h2 className="font-bold text-[#0f3d5e]">الإعدادات المحاسبية</h2>
                <label className="block text-sm">
                  نسبة الدلالة (%)
                  <input
                    type="number"
                    step="0.1"
                    value={commissionRate}
                    onChange={(e) => setCommissionRate(Number(e.target.value))}
                    className="mt-1 w-full border rounded-lg px-3 py-2"
                  />
                </label>
                <label className="block text-sm">
                  الرصيد الافتتاحي للصندوق
                  <input
                    type="number"
                    value={openingCash}
                    onChange={(e) => setOpeningCash(Number(e.target.value))}
                    className="mt-1 w-full border rounded-lg px-3 py-2"
                  />
                </label>
                <button className="w-full bg-[#0f3d5e] text-white rounded-lg py-2.5 text-sm font-semibold">
                  حفظ الإعدادات
                </button>
              </form>
            }
          />
        </Routes>
      </main>

      <nav className="fixed bottom-0 inset-x-0 bg-white border-t shadow-lg grid grid-cols-5 text-xs">
        {[
          { to: '/', label: 'الرئيسية' },
          { to: '/sales', label: 'المبيعات' },
          { to: '/accounts', label: 'الحسابات' },
          { to: '/vouchers', label: 'السندات' },
          { to: '/settings', label: 'الإعدادات' },
        ].map((tab) => (
          <NavLink
            key={tab.to}
            to={tab.to}
            end={tab.to === '/'}
            className={({ isActive }) =>
              `py-3 text-center font-semibold ${
                isActive ? 'text-[#0f3d5e] border-t-2 border-emerald-600' : 'text-slate-500'
              }`
            }
          >
            {tab.label}
          </NavLink>
        ))}
      </nav>
    </div>
  );
}
