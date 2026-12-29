// The API contract. Server and web both import from here; neither redefines these shapes.
//
// Units used everywhere (API, database, UI state):
//   money    integer paise                 (₹1.00  = 100)
//   qty      integer thousandths of a unit (1.5 kg = 1500, 2 boxes = 2000)
//   gstRate  integer basis points          (5%     = 500)
//   dates    'YYYY-MM-DD' in Asia/Kolkata; timestamps are ISO 8601 UTC

export type Id = string;
export type DateStr = string;
export type Timestamp = string;

export type Role = 'owner' | 'staff';
export type Unit = 'kg' | 'box' | 'packet' | 'piece';
export type PayMode = 'cash' | 'upi' | 'bank';
export type PaymentStatus = 'paid' | 'partial' | 'unpaid';

export const UNITS: readonly Unit[] = ['kg', 'box', 'packet', 'piece'];
export const PAY_MODES: readonly PayMode[] = ['cash', 'upi', 'bank'];
export const EXPENSE_CATEGORIES = [
  'Rent', 'Salaries', 'Transport', 'Packaging', 'Utilities', 'Marketing', 'Repairs', 'Bank charges', 'Other',
] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];
export const ADJUST_REASONS = ['Damaged', 'Expired', 'Sample or gift', 'Count correction', 'Returned to supplier'] as const;
export type AdjustReason = (typeof ADJUST_REASONS)[number];

export interface ApiError {
  error: { code: string; message: string; fields?: Record<string, string> };
}

// ---------- session, users, settings ----------
export interface User { id: Id; name: string; username: string; role: Role; active: boolean; createdAt: Timestamp }

export interface Business {
  name: string; address: string; phone: string; email: string;
  gstin: string;              // '' = not GST registered: no GST is ever charged, document title is "Invoice"
  stateCode: string;          // two-digit GST state code, e.g. '19'
  upiId: string;              // '' = no UPI QR
  bankDetails: string;        // free text printed on A4 invoices
  invoicePrefix: string;      // e.g. 'AAE', 1-4 letters/digits
  invoiceNote: string;        // footer text
  pricesIncludeGst: boolean;
  roundToRupee: boolean;
  expiryAlertDays: number;    // default 45
}

export type Session =
  | { state: 'setup'; needsSetupToken: boolean }
  | { state: 'signed_out'; businessName: string }
  | { state: 'signed_in'; user: User; business: Business; storage: 'cloud' | 'local' | 'demo'; publicUrl: string | null };

export interface SetupInput { name: string; username: string; password: string; businessName: string; setupToken?: string }
export interface LoginInput { username: string; password: string }
export interface UserInput { name: string; username: string; password: string; role: Role }
export interface UserPatch { name?: string; role?: Role; active?: boolean; password?: string }

// ---------- inventory ----------
export interface ProductInput {
  name: string; variety: string; unit: Unit; hsn: string; gstRate: number;
  price: number;              // per unit, inclusive or exclusive of GST per Business.pricesIncludeGst
  lowStockQty: number; notes: string;
}
export interface Product extends ProductInput {
  id: Id; archived: boolean;
  stockQty: number;           // sellable: unexpired batches only
  expiredQty: number;
  expiringQty: number;        // within Business.expiryAlertDays
  nearestExpiry: DateStr | null;
  low: boolean;               // stockQty <= lowStockQty
  stockValue: number | null;  // at cost; null for staff
}
export interface BatchInput {
  batchNo: string;            // '' = server generates one
  receivedOn: DateStr; expiryOn: DateStr | null;
  qty: number; cost: number;  // cost per unit
  supplier: string;
}
export interface Batch {
  id: Id; productId: Id; batchNo: string; receivedOn: DateStr; expiryOn: DateStr | null;
  qtyReceived: number; qtyRemaining: number; cost: number | null; supplier: string; expired: boolean;
}
export interface AdjustInput { batchId: Id; qtyDelta: number; reason: AdjustReason; note: string }
export interface StockMovement {
  id: Id; at: Timestamp; batchNo: string; kind: 'purchase' | 'sale' | 'sale_cancel' | 'adjustment';
  qtyDelta: number; reason: string; invoiceId: Id | null; invoiceNumber: string | null; by: string;
}
export interface ProductDetail { product: Product; batches: Batch[]; movements: StockMovement[] }

// ---------- customers ----------
export interface CustomerInput {
  name: string; phone: string; address: string; gstin: string; stateCode: string;
  openingBalance: number;     // owed before they were added here
  notes: string;
}
export interface Customer extends CustomerInput {
  id: Id; archived: boolean; billed: number; outstanding: number; invoiceCount: number; lastPurchaseOn: DateStr | null;
}
export interface CustomerDetail { customer: Customer; openingBalanceDue: number; invoices: InvoiceSummary[]; payments: Payment[] }

// ---------- invoices ----------
export type Discount = { kind: 'percent'; value: number /* basis points */ } | { kind: 'amount'; value: number /* paise */ } | null;

export interface InvoiceLineInput {
  productId: Id; qty: number; price: number; discount: Discount;
  batchId: Id | null;         // null = first-expiry-first-out across batches
}
export interface InvoiceInput {
  idempotencyKey: string;     // uuid made once per draft; a repeat returns the same invoice
  date: DateStr;
  customerId: Id | null;      // null = walk-in, must be paid in full
  walkInName: string; walkInPhone: string;
  lines: InvoiceLineInput[];
  discount: Discount;         // whole-bill discount, spread over lines before GST
  payments: { mode: PayMode; amount: number; reference: string }[];
  dueOn: DateStr | null;
  notes: string;
}
export interface InvoiceTotals {
  gross: number;              // sum of qty x price before any discount
  discount: number;           // line + bill discounts
  taxable: number; cgst: number; sgst: number; igst: number; roundOff: number; total: number;
}
export interface InvoiceLine {
  id: Id; productId: Id; name: string; hsn: string; unit: Unit; qty: number; price: number;
  discount: number; gstRate: number; taxable: number; cgst: number; sgst: number; igst: number; total: number;
  batches: { batchNo: string; qty: number; expiryOn: DateStr | null }[];
}
export interface InvoiceSummary {
  id: Id; number: string; date: DateStr; customerId: Id | null; customerName: string; customerPhone: string;
  total: number; paid: number; balance: number; paymentStatus: PaymentStatus; cancelled: boolean; dueOn: DateStr | null;
  itemCount: number; modes: PayMode[];
}
export interface Invoice extends InvoiceSummary {
  createdAt: Timestamp; createdBy: string;
  customerGstin: string; customerAddress: string; placeOfSupply: string; // state code
  interState: boolean;
  lines: InvoiceLine[]; totals: InvoiceTotals; payments: Payment[]; notes: string;
  cancelReason: string | null; cancelledAt: Timestamp | null;
  profit: number | null;      // taxable minus cost of goods; null for staff
}
export interface CancelInput { reason: string; refundMode: PayMode | null } // refundMode required when paid > 0

// ---------- payments, expenses ----------
export interface PaymentInput {
  idempotencyKey: string; customerId: Id; invoiceId: Id | null; // null = oldest dues first
  date: DateStr; mode: PayMode; amount: number; reference: string; note: string;
}
export interface Payment {
  id: Id; receiptNo: string; at: Timestamp; date: DateStr; direction: 'in' | 'out'; // out = refund
  mode: PayMode; amount: number; reference: string; note: string;
  customerId: Id | null; customerName: string;
  allocations: { invoiceId: Id | null; invoiceNumber: string | null; amount: number }[]; // null = opening balance
  voided: boolean;
}
export interface Dues {
  total: number; overdue: number;
  buckets: { label: string; amount: number }[]; // 0-30, 31-60, 61-90, 90+ days since invoice date
  customers: { id: Id; name: string; phone: string; outstanding: number; oldestDate: DateStr | null; overdue: number }[];
}
export interface ExpenseInput { date: DateStr; category: ExpenseCategory; amount: number; mode: PayMode; paidTo: string; note: string }
export interface Expense extends ExpenseInput { id: Id; by: string }

// ---------- dashboard, reports ----------
export interface Dashboard {
  from: DateStr; to: DateStr; bucket: 'day' | 'month';
  revenue: number; revenuePrev: number;         // taxable value of active invoices, GST excluded
  salesCount: number; salesCountPrev: number;
  grossProfit: number | null; expenses: number | null; netProfit: number | null; netProfitPrev: number | null; // null for staff
  collected: number; outstanding: number;
  series: { date: DateStr; revenue: number; netProfit: number | null }[]; // every bucket present, zero-filled
  topProducts: { productId: Id; name: string; qty: number; unit: Unit; revenue: number }[]; // max 5
  modes: { mode: PayMode | 'credit'; amount: number }[]; // how the period's invoices were settled
  lowStock: { productId: Id; name: string; stockQty: number; unit: Unit; lowStockQty: number }[];
  expiring: { productId: Id; name: string; batchNo: string; qty: number; unit: Unit; expiryOn: DateStr; expired: boolean }[];
  recent: InvoiceSummary[]; // 6
}
export interface ProfitLoss {
  from: DateStr; to: DateStr;
  revenue: number; cogs: number; grossProfit: number;
  expenses: { category: ExpenseCategory; amount: number }[]; expensesTotal: number;
  stockLoss: number;          // net cost of adjustments
  netProfit: number;
  gst: { gstRate: number; hsn: string; taxable: number; cgst: number; sgst: number; igst: number }[];
  products: { productId: Id; name: string; unit: Unit; qty: number; revenue: number; profit: number }[];
  customers: { customerId: Id | null; name: string; invoices: number; revenue: number }[];
}
export interface DayEntry {
  id: string; at: Timestamp; date: DateStr; kind: 'sale' | 'payment' | 'refund' | 'expense';
  title: string; detail: string; amount: number; mode: PayMode | null; link: string | null;
}
export interface DayBook {
  from: DateStr; to: DateStr; entries: DayEntry[];
  moneyIn: Record<PayMode, number>; moneyOut: Record<PayMode, number>; billed: number;
}
export type ExportType = 'invoices' | 'gst' | 'payments' | 'expenses' | 'stock' | 'customers';

// ---------- sharing, backups ----------
export interface Share {
  phone: string;              // '' when unknown; WhatsApp then asks who to send to
  message: string;
  waUrl: string;              // https://wa.me/...
  pdfUrl: string | null;      // same-origin, for the native share sheet or a download
  fileName: string | null;
}
export interface Backup { name: string; createdAt: Timestamp; size: number; kind: 'auto' | 'manual' | 'before-restore' | 'imported'; rows: number }
export interface BackupStatus { backups: Backup[]; folder: string; lastAt: Timestamp | null; lastError: string | null; nextAt: Timestamp }
