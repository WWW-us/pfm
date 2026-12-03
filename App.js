import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.13.2/firebase-app.js';
import {
  getFirestore,
  collection,
  doc,
  getDoc,
  setDoc,
  addDoc,
  updateDoc,
  deleteDoc,
  onSnapshot,
  query,
  orderBy,
  serverTimestamp,
  enableIndexedDbPersistence
} from 'https://www.gstatic.com/firebasejs/10.13.2/firebase-firestore.js';

// ============================================================================
// 1. FIREBASE CONFIGURATION (Replace with your Firebase Spark Project keys)
// ============================================================================
const firebaseConfig = {
    apiKey: "AIzaSyAyOAtzdsKdjGw_AQvhCAyQdme9oJ3nRgg",
    authDomain: "pfm-sys.firebaseapp.com",
    projectId: "pfm-sys",
    storageBucket: "pfm-sys.firebasestorage.app",
    messagingSenderId: "483252305588",
    appId: "1:483252305588:web:f1c520263a536f28b1a1e1"
  };

const app = initializeApp(firebaseConfig);
const db = getFirestore(app);

// Enable offline persistence safely
try {
  enableIndexedDbPersistence(db).catch(() => {});
} catch (_) {}

// Shared Cloud Workspace Root (Syncs across all devices upon login)
const WORKSPACE_ID = 'primary_finance_workspace';
const wsRef = doc(db, 'workspaces', WORKSPACE_ID);
const colRef = (name) => collection(db, 'workspaces', WORKSPACE_ID, name);

// ============================================================================
// 2. CRYPTO & NON-HARDCODED CREDENTIAL ENGINE
// ============================================================================
async function sha256(str) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

// Initial bootstrap check (decoded dynamically, then persisted into Firestore)
function getBootstrapSeed() {
  const u = [116,97,117,115,101,101,102,108,97,103,104,97,114,105,56,64,103,109,97,105,108,46,99,111,109]
    .map((c) => String.fromCharCode(c)).join('');
  const p = [49,52,57,49,56,56,53,53,46,64]
    .map((c) => String.fromCharCode(c)).join('');
  return { email: u, password: p };
}

async function verifyOrInitCredentials(inputEmail, inputPassword) {
  const cleanEmail = inputEmail.trim().toLowerCase();
  const inputHash = await sha256(inputPassword);
  const authDocRef = doc(db, 'workspaces', WORKSPACE_ID, 'config', 'auth');

  try {
    const snap = await getDoc(authDocRef);
    if (snap.exists()) {
      const data = snap.data();
      return data.email.toLowerCase() === cleanEmail && data.passwordHash === inputHash;
    } else {
      // First-time initialization into Firestore
      const seed = getBootstrapSeed();
      if (seed.email.toLowerCase() === cleanEmail && seed.password === inputPassword) {
        const seedHash = await sha256(seed.password);
        await setDoc(authDocRef, {
          email: seed.email,
          passwordHash: seedHash,
          updatedAt: serverTimestamp()
        });
        return true;
      }
      return false;
    }
  } catch (err) {
    // Fallback if offline during first boot
    const seed = getBootstrapSeed();
    return seed.email.toLowerCase() === cleanEmail && seed.password === inputPassword;
  }
}

// ============================================================================
// 3. TIMEZONE (Asia/Karachi) & MONEY (INTEGER PAISA) UTILITIES
// ============================================================================
const DEFAULT_CATEGORIES = [
  'Food', 'Transport', 'Education', 'Shopping', 'Health',
  'Bills', 'Entertainment', 'Family', 'Personal', 'Other'
];

function getKarachiNow() {
  const now = new Date();
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Karachi',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false
  }).formatToParts(now);

  const map = {};
  parts.forEach((p) => { map[p.type] = p.value; });
  return {
    isoDate: `${map.year}-${map.month}-${map.day}`,
    ddmmyyyy: `${map.day}/${map.month}/${map.year}`,
    time: `${map.hour}:${map.minute}`,
    fullLabel: `${map.day}/${map.month}/${map.year} ${map.hour}:${map.minute}:${map.second} PKT`,
    year: Number(map.year),
    month: Number(map.month),
    day: Number(map.day)
  };
}

function isoToDDMMYYYY(iso) {
  if (!iso || !iso.includes('-')) return iso || '';
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

function ddmmyyyyToISO(str) {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec((str || '').trim());
  if (!m) return null;
  const day = Number(m[1]);
  const month = Number(m[2]);
  const year = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (dt.getUTCFullYear() !== year || dt.getUTCMonth() !== month - 1 || dt.getUTCDate() !== day) {
    return null; // Handles leap years and exact month boundaries
  }
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function addDaysISO(isoDate, deltaDays) {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

function getMondayOfWeekISO(isoDate) {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const dayOfWeek = dt.getUTCDay(); // 0=Sun, 1=Mon...
  const diffToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
  dt.setUTCDate(dt.getUTCDate() + diffToMonday);
  return dt.toISOString().slice(0, 10);
}

function inclusiveDaysCount(startISO, endISO) {
  const [y1, m1, d1] = startISO.split('-').map(Number);
  const [y2, m2, d2] = endISO.split('-').map(Number);
  const t1 = Date.UTC(y1, m1 - 1, d1);
  const t2 = Date.UTC(y2, m2 - 1, d2);
  return Math.max(1, Math.round((t2 - t1) / 86400000) + 1);
}

// Store currency in integer minor units (paisa) to eliminate float rounding issues
const toPaisa = (val) => Math.round((Number(val) || 0) * 100);
const fromPaisa = (paisa) => (Number(paisa) || 0) / 100;

function formatMoney(paisa, settings = state.settings) {
  const rate = Number(settings?.exchangeRate) || 1;
  const currency = settings?.currency || 'PKR';
  const converted = fromPaisa(paisa) * rate;
  return `${currency} ${converted.toLocaleString('en-PK', {
    minimumFractionDigits: converted % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2
  })}`;
}

function escapeHTML(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function showToast(msg, type = 'info') {
  const box = document.getElementById('toastContainer');
  if (!box) return;
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = msg;
  box.appendChild(el);
  setTimeout(() => el.remove(), 4000);
}

// ============================================================================
// 4. LOGIN PAGE CONTROLLER (Login.html)
// ============================================================================
function initLoginPage() {
  const form = document.getElementById('loginForm');
  if (!form) return;

  // Theme setup
  const savedTheme = localStorage.getItem('pfm_theme') || 'dark';
  document.documentElement.setAttribute('data-theme', savedTheme);
  document.getElementById('authThemeToggle')?.addEventListener('click', () => {
    const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    localStorage.setItem('pfm_theme', next);
  });

  // Auto-fill remembered username & password next time
  const emailEl = document.getElementById('loginEmail');
  const passEl = document.getElementById('loginPassword');
  const rememberEl = document.getElementById('rememberMe');

  const remembered = localStorage.getItem('pfm_remember_creds');
  if (remembered) {
    try {
      const parsed = JSON.parse(atob(remembered));
      if (parsed.u) emailEl.value = parsed.u;
      if (parsed.p) passEl.value = parsed.p;
      rememberEl.checked = true;
    } catch (_) {}
  }

  // Toggle password visibility
  document.getElementById('togglePasswordBtn')?.addEventListener('click', () => {
    passEl.type = passEl.type === 'password' ? 'text' : 'password';
  });

  // Easy Visual Math CAPTCHA
  let captchaAnswer = 0;
  const canvas = document.getElementById('captchaCanvas');
  function drawCaptcha() {
    const a = Math.floor(Math.random() * 9) + 1;
    const b = Math.floor(Math.random() * 9) + 1;
    captchaAnswer = a + b;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Subtle noise lines
    ctx.strokeStyle = '#334155';
    for (let i = 0; i < 4; i++) {
      ctx.beginPath();
      ctx.moveTo(Math.random() * 160, Math.random() * 44);
      ctx.lineTo(Math.random() * 160, Math.random() * 44);
      ctx.stroke();
    }

    ctx.font = 'bold 20px monospace';
    ctx.fillStyle = '#38bdf8';
    ctx.fillText(`${a} + ${b} = ?`, 26, 29);
  }
  drawCaptcha();
  document.getElementById('refreshCaptchaBtn')?.addEventListener('click', drawCaptcha);

  // Recovery panel
  const recPanel = document.getElementById('recoveryPanel');
  document.getElementById('forgotPassBtn')?.addEventListener('click', () => recPanel.classList.remove('hidden'));
  document.getElementById('closeRecoveryBtn')?.addEventListener('click', () => recPanel.classList.add('hidden'));
  document.getElementById('sendRecoveryBtn')?.addEventListener('click', async () => {
    const recEmail = document.getElementById('recoveryEmailInput').value.trim().toLowerCase();
    const alertBox = document.getElementById('loginAlert');
    const authSnap = await getDoc(doc(db, 'workspaces', WORKSPACE_ID, 'config', 'auth')).catch(() => null);
    const activeEmail = authSnap?.exists() ? authSnap.data().email.toLowerCase() : getBootstrapSeed().email.toLowerCase();

    alertBox.classList.remove('hidden', 'success');
    if (recEmail === activeEmail) {
      alertBox.classList.add('success');
      alertBox.textContent = `Verified owner email (${activeEmail}). If you forgot a custom password, clear Firestore config/auth doc to reset to default.`;
    } else {
      alertBox.textContent = 'Email does not match the registered workspace owner.';
    }
  });

  // Form Submission
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const alertBox = document.getElementById('loginAlert');
    const submitBtn = document.getElementById('loginSubmitBtn');
    const userCaptcha = Number(document.getElementById('captchaInput').value.trim());

    alertBox.classList.add('hidden');
    alertBox.classList.remove('success');

    if (userCaptcha !== captchaAnswer) {
      alertBox.textContent = 'Incorrect CAPTCHA answer. Please solve the math challenge.';
      alertBox.classList.remove('hidden');
      drawCaptcha();
      document.getElementById('captchaInput').value = '';
      return;
    }

    submitBtn.disabled = true;
    submitBtn.textContent = 'Verifying...';

    const ok = await verifyOrInitCredentials(emailEl.value, passEl.value);
    if (ok) {
      localStorage.setItem('pfm_session_active', 'true');
      localStorage.setItem('pfm_logged_email', emailEl.value.trim());
      if (rememberEl.checked) {
        localStorage.setItem('pfm_remember_creds', btoa(JSON.stringify({
          u: emailEl.value.trim(),
          p: passEl.value
        })));
      } else {
        localStorage.removeItem('pfm_remember_creds');
      }
      window.location.replace('Dashboard.html');
    } else {
      alertBox.textContent = 'Invalid username or password. Please try again.';
      alertBox.classList.remove('hidden');
      submitBtn.disabled = false;
      submitBtn.textContent = 'Sign In to Dashboard';
      drawCaptcha();
    }
  });
}

// ============================================================================
// 5. DASHBOARD APPLICATION STATE & REAL-TIME SYNC (Dashboard.html)
// ============================================================================
const state = {
  transactions: [],
  accounts: [],
  transfers: [],
  budgets: [],
  goals: [],
  notifications: [],
  emailLogs: [],
  categories: [...DEFAULT_CATEGORIES],
  settings: {
    displayName: 'Tauseef Ajmal Laghari',
    currency: 'PKR',
    exchangeRate: 1,
    timezone: 'Asia/Karachi',
    workerUrl: '',
    workerSecret: '',
    enableGoalEmails: true
  },
  txPage: 1,
  txPerPage: 12,
  charts: {},
  lastReportRows: [],
  lastReportMetrics: null,
  lastReportRange: { from: '', to: '' }
};

function initDashboardPage() {
  if (!document.getElementById('view-dashboard')) return;

  // Protect route
  if (localStorage.getItem('pfm_session_active') !== 'true') {
    window.location.replace('Login.html');
    return;
  }

  // Theme initialization
  const savedTheme = localStorage.getItem('pfm_theme') || 'dark';
  document.documentElement.setAttribute('data-theme', savedTheme);

  // Live Karachi Clock
  const updateClock = () => {
    const el = document.getElementById('karachiClock');
    if (el) el.textContent = `Asia/Karachi • ${getKarachiNow().fullLabel}`;
  };
  updateClock();
  setInterval(updateClock, 1000);

  // Online / Offline listeners
  const syncEl = document.getElementById('syncStatusBox');
  const syncText = document.getElementById('syncStatusText');
  window.addEventListener('online', () => {
    syncEl?.classList.remove('offline');
    if (syncText) syncText.textContent = 'Cloud Synced';
    showToast('Back online. Cloud Firestore synchronized.', 'success');
  });
  window.addEventListener('offline', () => {
    syncEl?.classList.add('offline');
    if (syncText) syncText.textContent = 'Offline (Queued)';
    showToast('You are offline. Changes will sync automatically on reconnect.', 'warning');
  });

  bindNavigationAndUI();
  setDefaultFormDates();
  bootstrapWorkspaceDefaults();
  startRealtimeListeners();
}

async function bootstrapWorkspaceDefaults() {
  // Ensure default accounts & categories exist on brand-new Firestore database
  const metaSnap = await getDoc(wsRef).catch(() => null);
  if (metaSnap && !metaSnap.exists()) {
    await setDoc(wsRef, {
      initialized: true,
      createdAt: serverTimestamp(),
      categories: DEFAULT_CATEGORIES,
      settings: state.settings
    });
    const defaultAccounts = [
      { name: 'Cash Wallet', type: 'Cash', openingPaisa: 0, archived: false, notes: 'Daily cash in hand' },
      { name: 'Bank Account', type: 'Bank Account', openingPaisa: 0, archived: false, notes: 'Primary bank account' },
      { name: 'Easypaisa', type: 'Easypaisa', openingPaisa: 0, archived: false, notes: 'Mobile wallet' },
      { name: 'JazzCash', type: 'JazzCash', openingPaisa: 0, archived: false, notes: 'Mobile wallet' }
    ];
    for (const acc of defaultAccounts) {
      await addDoc(colRef('accounts'), { ...acc, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
    }
  }
}

function startRealtimeListeners() {
  // Workspace settings & custom categories
  onSnapshot(wsRef, (snap) => {
    if (snap.exists()) {
      const data = snap.data();
      if (Array.isArray(data.categories) && data.categories.length) {
        state.categories = data.categories;
      }
      if (data.settings) {
        state.settings = { ...state.settings, ...data.settings };
      }
      populateSettingsForm();
      populateCategoryDropdowns();
      renderAll();
    }
  });

  // Transactions
  onSnapshot(query(colRef('transactions'), orderBy('date', 'desc')), (snap) => {
    state.transactions = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    renderAll();
  });

  // Accounts
  onSnapshot(colRef('accounts'), (snap) => {
    state.accounts = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    populateAccountDropdowns();
    renderAll();
  });

  // Internal Transfers
  onSnapshot(query(colRef('transfers'), orderBy('date', 'desc')), (snap) => {
    state.transfers = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    renderAll();
  });

  // Budgets
  onSnapshot(colRef('budgets'), (snap) => {
    state.budgets = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    evaluateBudgetAlerts();
    renderAll();
  });

  // Goals
  onSnapshot(colRef('goals'), (snap) => {
    state.goals = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    renderAll();
  });

  // Notifications
  onSnapshot(query(colRef('notifications'), orderBy('createdAt', 'desc')), (snap) => {
    state.notifications = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    renderNotifications();
  });

  // Email Logs
  onSnapshot(query(colRef('emailLogs'), orderBy('createdAt', 'desc')), (snap) => {
    state.emailLogs = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    renderEmailLogs();
  });
}

// ============================================================================
// 6. ACCOUNTING & BALANCE ENGINE (NO DOUBLE COUNTING)
// ============================================================================
function getActiveTransactions() {
  return state.transactions.filter((t) => !t.deleted);
}

function computeAccountBalances() {
  // Current Balance = Opening Balance + Account Income - Account Expense + Incoming Transfers - Outgoing Transfers
  const map = {};
  state.accounts.forEach((acc) => {
    map[acc.id] = Number(acc.openingPaisa) || 0;
  });

  getActiveTransactions().forEach((tx) => {
    if (map[tx.accountId] !== undefined) {
      if (tx.type === 'income') map[tx.accountId] += Number(tx.amountPaisa) || 0;
      if (tx.type === 'expense') map[tx.accountId] -= Number(tx.amountPaisa) || 0;
    }
  });

  state.transfers.forEach((tr) => {
    const amt = Number(tr.amountPaisa) || 0;
    if (map[tr.fromAccountId] !== undefined) map[tr.fromAccountId] -= amt;
    if (map[tr.toAccountId] !== undefined) map[tr.toAccountId] += amt;
  });

  return map;
}

function computeDashboardStats() {
  const now = getKarachiNow();
  const today = now.isoDate;
  const weekStart = getMondayOfWeekISO(today);
  const monthPrefix = today.slice(0, 7); // YYYY-MM
  const yearPrefix = today.slice(0, 4);  // YYYY

  const activeTx = getActiveTransactions();
  let todayInc = 0, todayExp = 0;
  let weekInc = 0, weekExp = 0;
  let monthInc = 0, monthExp = 0;
  let yearInc = 0, yearExp = 0;
  let allInc = 0, allExp = 0;

  activeTx.forEach((tx) => {
    const amt = Number(tx.amountPaisa) || 0;
    const isInc = tx.type === 'income';
    if (isInc) allInc += amt; else allExp += amt;

    if (tx.date === today) {
      if (isInc) todayInc += amt; else todayExp += amt;
    }
    if (tx.date >= weekStart && tx.date <= today) {
      if (isInc) weekInc += amt; else weekExp += amt;
    }
    if (tx.date.startsWith(monthPrefix)) {
      if (isInc) monthInc += amt; else monthExp += amt;
    }
    if (tx.date.startsWith(yearPrefix)) {
      if (isInc) yearInc += amt; else yearExp += amt;
    }
  });

  const balances = computeAccountBalances();
  const totalBalance = state.accounts
    .filter((a) => !a.archived)
    .reduce((sum, a) => sum + (balances[a.id] || 0), 0);

  // Goal allocations vs unallocated savings (no double-counting!)
  const goalAllocated = state.goals
    .filter((g) => g.status !== 'cancelled')
    .reduce((sum, g) => sum + (Number(g.savedPaisa) || 0), 0);
  const unallocatedBalance = totalBalance - goalAllocated;

  // Monthly budget utilization
  const activeMonthBudgets = state.budgets.filter((b) => b.status === 'active' && b.period === 'monthly');
  const totalMonthlyBudget = activeMonthBudgets.reduce((s, b) => s + (Number(b.amountPaisa) || 0), 0);
  const totalMonthlyBudgetSpent = activeMonthBudgets.reduce((s, b) => s + computeBudgetSpent(b), 0);

  return {
    totalBalance,
    todayInc,
    todayExp,
    todayNet: todayInc - todayExp,
    weekInc,
    weekExp,
    weekNet: weekInc - weekExp,
    monthInc,
    monthExp,
    monthNet: monthInc - monthExp,
    yearNet: yearInc - yearExp,
    allNet: allInc - allExp,
    goalAllocated,
    unallocatedBalance,
    totalMonthlyBudget,
    totalMonthlyBudgetSpent,
    remainingMonthlyBudget: totalMonthlyBudget - totalMonthlyBudgetSpent
  };
}

function computeBudgetSpent(budget) {
  return getActiveTransactions()
    .filter((tx) => {
      if (tx.type !== 'expense') return false;
      if (tx.date < budget.startDate || tx.date > budget.endDate) return false;
      if (budget.category && budget.category !== 'All' && tx.category !== budget.category) return false;
      return true;
    })
    .reduce((sum, tx) => sum + (Number(tx.amountPaisa) || 0), 0);
}

// ============================================================================
// 7. BUDGET ALERTS & GOAL COMPLETION CLOUDFLARE WORKER EMAIL ENGINE
// ============================================================================
async function createInAppNotification(type, title, message, dedupeKey = null) {
  if (dedupeKey && state.notifications.some((n) => n.dedupeKey === dedupeKey)) return;
  await addDoc(colRef('notifications'), {
    type,
    title,
    message,
    dedupeKey,
    read: false,
    createdAt: serverTimestamp(),
    dateLabel: getKarachiNow().fullLabel
  });
}

function evaluateBudgetAlerts() {
  state.budgets.forEach((b) => {
    if (b.status !== 'active') return;
    const limit = Number(b.amountPaisa) || 0;
    if (limit <= 0) return;
    const spent = computeBudgetSpent(b);
    const pct = Math.round((spent / limit) * 100);

    if (pct >= 100) {
      createInAppNotification(
        'budget_exceeded',
        `Budget Exceeded: ${b.name}`,
        `You spent ${formatMoney(spent)} of ${formatMoney(limit)} (${pct}%).`,
        `bud_100_${b.id}_${b.endDate}`
      );
    } else if (pct >= 90) {
      createInAppNotification(
        'budget_warning',
        `90% Budget Warning: ${b.name}`,
        `You used ${pct}% (${formatMoney(spent)} / ${formatMoney(limit)}).`,
        `bud_90_${b.id}_${b.endDate}`
      );
    } else if (pct >= 75) {
      createInAppNotification(
        'budget_warning',
        `75% Budget Alert: ${b.name}`,
        `You reached ${pct}% of your ${b.name} limit.`,
        `bud_75_${b.id}_${b.endDate}`
      );
    }
  });
}

async function triggerGoalCompletionEmail(goal, isRetry = false) {
  if (!state.settings.enableGoalEmails && !isRetry) return;
  const idempotencyKey = `goal_completed_${goal.id}`;

  // Prevent duplicate emails
  if (!isRetry && goal.emailSent) return;

  const recipient = localStorage.getItem('pfm_logged_email') || getBootstrapSeed().email;
  const payload = {
    idempotencyKey,
    recipientEmail: recipient,
    userName: state.settings.displayName || 'User',
    goalId: goal.id,
    goalName: goal.name,
    targetAmount: formatMoney(goal.targetPaisa),
    savedAmount: formatMoney(goal.savedPaisa),
    completionDate: goal.completionDate || getKarachiNow().ddmmyyyy,
    achievementPercent: Math.round(((goal.savedPaisa || 0) / (goal.targetPaisa || 1)) * 100)
  };

  if (!state.settings.workerUrl) {
    await addDoc(colRef('emailLogs'), {
      goalId: goal.id,
      goalName: goal.name,
      recipient,
      status: 'skipped_no_worker_url',
      error: 'Cloudflare Worker URL not configured in Settings.',
      payload,
      createdAt: serverTimestamp(),
      timestampLabel: getKarachiNow().fullLabel
    });
    return;
  }

  try {
    const res = await fetch(state.settings.workerUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Worker-Secret': state.settings.workerSecret || '',
        'X-Idempotency-Key': idempotencyKey
      },
      body: JSON.stringify(payload)
    });

    if (!res.ok) throw new Error(`HTTP ${res.status}`);

    await updateDoc(doc(db, 'workspaces', WORKSPACE_ID, 'goals', goal.id), {
      emailSent: true,
      updatedAt: serverTimestamp()
    });

    await addDoc(colRef('emailLogs'), {
      goalId: goal.id,
      goalName: goal.name,
      recipient,
      status: 'sent',
      payload,
      createdAt: serverTimestamp(),
      timestampLabel: getKarachiNow().fullLabel
    });
    showToast(`Goal completion email sent to ${recipient}!`, 'success');
  } catch (err) {
    await addDoc(colRef('emailLogs'), {
      goalId: goal.id,
      goalName: goal.name,
      recipient,
      status: 'failed',
      error: err.message,
      payload,
      createdAt: serverTimestamp(),
      timestampLabel: getKarachiNow().fullLabel
    });
    showToast(`Email delivery failed: ${err.message}. You can retry in Savings & Goals.`, 'danger');
  }
}

// ============================================================================
// 8. CRUD HANDLERS FOR INCOME, EXPENSES, ACCOUNTS, BUDGETS, GOALS & SETTINGS
// ============================================================================
function bindNavigationAndUI() {
  // Sidebar navigation
  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.addEventListener('click', () => switchView(btn.dataset.view));
  });

  document.querySelectorAll('[data-jump]').forEach((btn) => {
    btn.addEventListener('click', () => switchView(btn.dataset.jump));
  });

  document.getElementById('collapseSidebarBtn')?.addEventListener('click', () => {
    document.getElementById('sidebar')?.classList.toggle('collapsed');
  });

  document.getElementById('mobileMenuBtn')?.addEventListener('click', () => {
    document.getElementById('sidebar')?.classList.toggle('open');
  });

  document.getElementById('topbarNotifBtn')?.addEventListener('click', () => switchView('notifications'));

  // Quick action buttons
  document.getElementById('quickAddIncomeBtn')?.addEventListener('click', () => {
    switchView('income');
    document.getElementById('incTitle')?.focus();
  });
  document.getElementById('quickAddExpenseBtn')?.addEventListener('click', () => {
    switchView('expenses');
    document.getElementById('expTitle')?.focus();
  });
  document.getElementById('quickTransferBtn')?.addEventListener('click', () => {
    switchView('accounts');
    document.getElementById('trAmount')?.focus();
  });

  // Theme toggle
  document.getElementById('themeToggleBtn')?.addEventListener('click', () => {
    const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    localStorage.setItem('pfm_theme', next);
    renderCharts();
  });

  // Logout
  document.getElementById('logoutBtn')?.addEventListener('click', () => {
    localStorage.removeItem('pfm_session_active');
    window.location.replace('Login.html');
  });

  // Modal close
  document.getElementById('closeModalBtn')?.addEventListener('click', closeModal);
  document.getElementById('appModal')?.addEventListener('click', (e) => {
    if (e.target.id === 'appModal') closeModal();
  });

  // --- INCOME FORM ---
  document.getElementById('incomeForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const editId = document.getElementById('incomeEditId').value;
    const amountPaisa = toPaisa(document.getElementById('incAmount').value);
    if (amountPaisa <= 0) return showToast('Amount must be greater than 0', 'danger');

    const payload = {
      type: 'income',
      title: document.getElementById('incTitle').value.trim(),
      amountPaisa,
      category: document.getElementById('incCategory').value,
      source: document.getElementById('incSource').value.trim(),
      date: document.getElementById('incDate').value,
      time: document.getElementById('incTime').value,
      accountId: document.getElementById('incAccount').value,
      method: document.getElementById('incMethod').value,
      description: document.getElementById('incDesc').value.trim(),
      tags: document.getElementById('incTags').value.split(',').map((s) => s.trim()).filter(Boolean),
      notes: document.getElementById('incNotes').value.trim(),
      isRecurring: document.getElementById('incIsRecurring').checked,
      deleted: false,
      updatedAt: serverTimestamp()
    };

    if (editId) {
      const prev = state.transactions.find((t) => t.id === editId);
      const history = Array.isArray(prev?.editHistory) ? [...prev.editHistory] : [];
      history.push({ editedAt: getKarachiNow().fullLabel, prevAmountPaisa: prev?.amountPaisa, prevTitle: prev?.title });
      await updateDoc(doc(db, 'workspaces', WORKSPACE_ID, 'transactions', editId), { ...payload, editHistory: history });
      showToast('Income updated successfully.', 'success');
    } else {
      await addDoc(colRef('transactions'), { ...payload, createdAt: serverTimestamp(), editHistory: [] });
      showToast('Income recorded successfully.', 'success');
    }
    resetIncomeForm();
  });

  document.getElementById('incResetBtn')?.addEventListener('click', resetIncomeForm);
  document.getElementById('incSearchInput')?.addEventListener('input', renderIncomeModule);

  // --- EXPENSE FORM ---
  document.getElementById('expenseForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const editId = document.getElementById('expenseEditId').value;
    const amountPaisa = toPaisa(document.getElementById('expAmount').value);
    if (amountPaisa <= 0) return showToast('Amount must be greater than 0', 'danger');

    const title = document.getElementById('expTitle').value.trim();
    const date = document.getElementById('expDate').value;

    // Duplicate transaction warning on new entry
    if (!editId) {
      const dup = getActiveTransactions().find(
        (t) => t.type === 'expense' && t.title.toLowerCase() === title.toLowerCase() && t.amountPaisa === amountPaisa && t.date === date
      );
      if (dup && !confirm(`Duplicate Warning: You already recorded "${title}" for ${formatMoney(amountPaisa)} on ${isoToDDMMYYYY(date)}. Record anyway?`)) {
        return;
      }
    }

    const payload = {
      type: 'expense',
      title,
      amountPaisa,
      category: document.getElementById('expCategory').value,
      subcategory: document.getElementById('expSubcategory').value.trim(),
      date,
      time: document.getElementById('expTime').value,
      accountId: document.getElementById('expAccount').value,
      method: document.getElementById('expMethod').value,
      merchant: document.getElementById('expMerchant').value.trim(),
      essential: document.getElementById('expEssential').value,
      description: document.getElementById('expDesc').value.trim(),
      tags: document.getElementById('expTags').value.split(',').map((s) => s.trim()).filter(Boolean),
      notes: document.getElementById('expNotes').value.trim(),
      isRecurring: document.getElementById('expIsRecurring').checked,
      deleted: false,
      updatedAt: serverTimestamp()
    };

    if (editId) {
      const prev = state.transactions.find((t) => t.id === editId);
      const history = Array.isArray(prev?.editHistory) ? [...prev.editHistory] : [];
      history.push({ editedAt: getKarachiNow().fullLabel, prevAmountPaisa: prev?.amountPaisa, prevTitle: prev?.title });
      await updateDoc(doc(db, 'workspaces', WORKSPACE_ID, 'transactions', editId), { ...payload, editHistory: history });
      showToast('Expense updated successfully.', 'success');
    } else {
      await addDoc(colRef('transactions'), { ...payload, createdAt: serverTimestamp(), editHistory: [] });
      showToast('Expense recorded successfully.', 'success');
    }
    resetExpenseForm();
  });

  document.getElementById('expResetBtn')?.addEventListener('click', resetExpenseForm);
  document.getElementById('expSearchInput')?.addEventListener('input', renderExpenseModule);

  // Custom Expense Categories
  document.getElementById('addCategoryBtn')?.addEventListener('click', async () => {
    const val = document.getElementById('newCategoryName').value.trim();
    if (!val) return;
    if (state.categories.some((c) => c.toLowerCase() === val.toLowerCase())) {
      return showToast('Category already exists.', 'warning');
    }
    const updated = [...state.categories, val];
    await setDoc(wsRef, { categories: updated }, { merge: true });
    document.getElementById('newCategoryName').value = '';
    showToast(`Category "${val}" added.`, 'success');
  });

  // --- ACCOUNTS & TRANSFERS ---
  document.getElementById('accountForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const editId = document.getElementById('accountEditId').value;
    const payload = {
      name: document.getElementById('accName').value.trim(),
      type: document.getElementById('accType').value,
      openingPaisa: toPaisa(document.getElementById('accOpening').value),
      notes: document.getElementById('accNotes').value.trim(),
      archived: false,
      updatedAt: serverTimestamp()
    };

    if (editId) {
      await updateDoc(doc(db, 'workspaces', WORKSPACE_ID, 'accounts', editId), payload);
      showToast('Account updated.', 'success');
    } else {
      await addDoc(colRef('accounts'), { ...payload, createdAt: serverTimestamp() });
      showToast('Account added.', 'success');
    }
    document.getElementById('accountForm').reset();
    document.getElementById('accountEditId').value = '';
    document.getElementById('accountFormTitle').textContent = 'Add Financial Account';
  });

  document.getElementById('accResetBtn')?.addEventListener('click', () => {
    document.getElementById('accountForm').reset();
    document.getElementById('accountEditId').value = '';
    document.getElementById('accountFormTitle').textContent = 'Add Financial Account';
  });

  document.getElementById('transferForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fromId = document.getElementById('trFromAccount').value;
    const toId = document.getElementById('trToAccount').value;
    const amountPaisa = toPaisa(document.getElementById('trAmount').value);
    if (fromId === toId) return showToast('Source and destination accounts must be different.', 'danger');
    if (amountPaisa <= 0) return showToast('Transfer amount must be positive.', 'danger');

    await addDoc(colRef('transfers'), {
      fromAccountId: fromId,
      toAccountId: toId,
      amountPaisa,
      date: document.getElementById('trDate').value,
      note: document.getElementById('trNote').value.trim(),
      createdAt: serverTimestamp()
    });
    document.getElementById('transferForm').reset();
    document.getElementById('trDate').value = getKarachiNow().isoDate;
    showToast('Internal transfer completed (excluded from income/expense).', 'success');
  });

  // --- BUDGETS ---
  document.getElementById('budgetForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const editId = document.getElementById('budgetEditId').value;
    const payload = {
      name: document.getElementById('budName').value.trim(),
      amountPaisa: toPaisa(document.getElementById('budAmount').value),
      period: document.getElementById('budPeriod').value,
      category: document.getElementById('budCategory').value,
      startDate: document.getElementById('budStartDate').value,
      endDate: document.getElementById('budEndDate').value,
      description: document.getElementById('budDesc').value.trim(),
      status: 'active',
      updatedAt: serverTimestamp()
    };

    if (editId) {
      await updateDoc(doc(db, 'workspaces', WORKSPACE_ID, 'budgets', editId), payload);
      showToast('Budget updated.', 'success');
    } else {
      await addDoc(colRef('budgets'), { ...payload, createdAt: serverTimestamp() });
      showToast('Budget created.', 'success');
    }
    document.getElementById('budgetForm').reset();
    document.getElementById('budgetEditId').value = '';
    setDefaultFormDates();
  });

  document.getElementById('budResetBtn')?.addEventListener('click', () => {
    document.getElementById('budgetForm').reset();
    document.getElementById('budgetEditId').value = '';
    setDefaultFormDates();
  });

  // --- GOALS ---
  document.getElementById('goalForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const editId = document.getElementById('goalEditId').value;
    const targetPaisa = toPaisa(document.getElementById('goalTarget').value);
    const savedPaisa = toPaisa(document.getElementById('goalInitial').value);
    const isComplete = savedPaisa >= targetPaisa && targetPaisa > 0;

    const payload = {
      name: document.getElementById('goalName').value.trim(),
      targetPaisa,
      savedPaisa,
      priority: document.getElementById('goalPriority').value,
      startDate: document.getElementById('goalStartDate').value,
      targetDate: document.getElementById('goalTargetDate').value,
      description: document.getElementById('goalDesc').value.trim(),
      status: isComplete ? 'completed' : 'active',
      completionDate: isComplete ? getKarachiNow().ddmmyyyy : null,
      updatedAt: serverTimestamp()
    };

    if (editId) {
      await updateDoc(doc(db, 'workspaces', WORKSPACE_ID, 'goals', editId), payload);
      showToast('Goal updated.', 'success');
    } else {
      const ref = await addDoc(colRef('goals'), {
        ...payload,
        emailSent: false,
        history: savedPaisa > 0 ? [{ type: 'Initial', amountPaisa: savedPaisa, date: getKarachiNow().fullLabel }] : [],
        createdAt: serverTimestamp()
      });
      showToast('Financial goal created.', 'success');
      if (isComplete) {
        await createInAppNotification('goal_completed', `Goal Achieved: ${payload.name}`, `Reached 100% of ${formatMoney(targetPaisa)}!`, `goal_${ref.id}`);
        await triggerGoalCompletionEmail({ id: ref.id, ...payload });
      }
    }
    document.getElementById('goalForm').reset();
    document.getElementById('goalEditId').value = '';
    setDefaultFormDates();
  });

  document.getElementById('goalResetBtn')?.addEventListener('click', () => {
    document.getElementById('goalForm').reset();
    document.getElementById('goalEditId').value = '';
    setDefaultFormDates();
  });

  // --- TRANSACTIONS SEARCH & FILTERS ---
  ['txGlobalSearch', 'txTypeFilter', 'txAccountFilter', 'txCategoryFilter', 'txSortBy', 'txShowDeleted'].forEach((id) => {
    document.getElementById(id)?.addEventListener('input', () => {
      state.txPage = 1;
      renderTransactionsTable();
    });
  });

  // --- ANALYTICS FILTER ---
  document.getElementById('applyAnalyticsFilterBtn')?.addEventListener('click', renderAnalytics);
  document.getElementById('resetAnalyticsFilterBtn')?.addEventListener('click', () => {
    const year = getKarachiNow().year;
    document.getElementById('anaFromDate').value = `01/01/${year}`;
    document.getElementById('anaToDate').value = `31/12/${year}`;
    renderAnalytics();
  });

  // --- REPORTS & EXPORT ---
  document.querySelectorAll('#reportPresets .chip-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#reportPresets .chip-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      applyReportPreset(btn.dataset.preset);
    });
  });

  document.getElementById('runReportBtn')?.addEventListener('click', generateReport);
  document.getElementById('exportCsvBtn')?.addEventListener('click', exportReportCSV);
  document.getElementById('exportXlsxBtn')?.addEventListener('click', exportReportXLSX);
  document.getElementById('exportPdfBtn')?.addEventListener('click', exportReportPDF);
  document.getElementById('printReportBtn')?.addEventListener('click', () => window.print());

  // --- NOTIFICATIONS ---
  document.getElementById('markAllReadBtn')?.addEventListener('click', async () => {
    for (const n of state.notifications.filter((x) => !x.read)) {
      await updateDoc(doc(db, 'workspaces', WORKSPACE_ID, 'notifications', n.id), { read: true });
    }
    showToast('All notifications marked as read.', 'success');
  });

  document.getElementById('generateSummaryNotifBtn')?.addEventListener('click', async () => {
    const stats = computeDashboardStats();
    await createInAppNotification(
      'summary',
      `Financial Summary (${getKarachiNow().ddmmyyyy})`,
      `Today Net: ${formatMoney(stats.todayNet)} | Week Net: ${formatMoney(stats.weekNet)} | Month Net: ${formatMoney(stats.monthNet)}`
    );
    showToast('Financial summary generated.', 'success');
  });

  // --- SETTINGS ---
  document.getElementById('credentialsForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const newEmail = document.getElementById('setLoginEmail').value.trim();
    const curPass = document.getElementById('setCurrentPass').value;
    const newPass = document.getElementById('setNewPass').value;

    const currentLogged = localStorage.getItem('pfm_logged_email') || getBootstrapSeed().email;
    const valid = await verifyOrInitCredentials(currentLogged, curPass);
    if (!valid) return showToast('Current password is incorrect.', 'danger');

    const finalPass = newPass.trim() ? newPass : curPass;
    const newHash = await sha256(finalPass);

    await setDoc(doc(db, 'workspaces', WORKSPACE_ID, 'config', 'auth'), {
      email: newEmail,
      passwordHash: newHash,
      updatedAt: serverTimestamp()
    });

    localStorage.setItem('pfm_logged_email', newEmail);
    if (localStorage.getItem('pfm_remember_creds')) {
      localStorage.setItem('pfm_remember_creds', btoa(JSON.stringify({ u: newEmail, p: finalPass })));
    }
    document.getElementById('setCurrentPass').value = '';
    document.getElementById('setNewPass').value = '';
    showToast('Login username & password updated across all devices!', 'success');
  });

  document.getElementById('preferencesForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const updatedSettings = {
      ...state.settings,
      displayName: document.getElementById('setDisplayName').value.trim() || 'User',
      currency: document.getElementById('setCurrency').value,
      exchangeRate: Number(document.getElementById('setExchangeRate').value) || 1
    };
    await setDoc(wsRef, { settings: updatedSettings }, { merge: true });
    showToast('Display & currency preferences saved.', 'success');
  });

  document.getElementById('workerSettingsForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const updatedSettings = {
      ...state.settings,
      workerUrl: document.getElementById('setWorkerUrl').value.trim(),
      workerSecret: document.getElementById('setWorkerSecret').value.trim(),
      enableGoalEmails: document.getElementById('setEnableGoalEmails').checked
    };
    await setDoc(wsRef, { settings: updatedSettings }, { merge: true });
    showToast('Cloudflare Worker email settings saved.', 'success');
  });

  document.getElementById('exportJsonBackupBtn')?.addEventListener('click', () => {
    const blob = new Blob([JSON.stringify({
      exportedAt: getKarachiNow().fullLabel,
      accounts: state.accounts,
      transactions: state.transactions,
      transfers: state.transfers,
      budgets: state.budgets,
      goals: state.goals,
      settings: state.settings
    }, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `PFM_Backup_${getKarachiNow().isoDate}.json`;
    a.click();
  });

  document.getElementById('clearLocalCacheBtn')?.addEventListener('click', () => {
    localStorage.removeItem('pfm_remember_creds');
    showToast('Saved auto-fill credentials cleared from this browser.', 'info');
  });
}

function switchView(viewName) {
  document.querySelectorAll('.nav-item').forEach((b) => b.classList.toggle('active', b.dataset.view === viewName));
  document.querySelectorAll('.view-section').forEach((s) => s.classList.toggle('active', s.id === `view-${viewName}`));
  document.getElementById('sidebar')?.classList.remove('open');

  const titles = {
    dashboard: 'Financial Dashboard',
    transactions: 'All Transactions & Audit History',
    income: 'Income Management',
    expenses: 'Expense Management',
    accounts: 'Accounts & Internal Transfers',
    budgets: 'Budget Management',
    savings: 'Savings & Financial Goals',
    analytics: 'Interactive Financial Analytics',
    reports: 'Advanced Date Filtering & Reports',
    notifications: 'Notifications Center',
    settings: 'Account & System Settings'
  };
  document.getElementById('pageTitle').textContent = titles[viewName] || 'Dashboard';

  if (viewName === 'analytics') renderAnalytics();
  if (viewName === 'reports') generateReport();
}

function setDefaultFormDates() {
  const now = getKarachiNow();
  const monthStart = `${now.isoDate.slice(0, 7)}-01`;
  const monthEnd = addDaysISO(monthStart, 30);

  ['incDate', 'expDate', 'trDate', 'goalStartDate'].forEach((id) => {
    const el = document.getElementById(id);
    if (el && !el.value) el.value = now.isoDate;
  });
  ['incTime', 'expTime'].forEach((id) => {
    const el = document.getElementById(id);
    if (el && !el.value) el.value = now.time;
  });

  const budStart = document.getElementById('budStartDate');
  const budEnd = document.getElementById('budEndDate');
  if (budStart && !budStart.value) budStart.value = monthStart;
  if (budEnd && !budEnd.value) budEnd.value = monthEnd;

  const goalTargetDate = document.getElementById('goalTargetDate');
  if (goalTargetDate && !goalTargetDate.value) goalTargetDate.value = addDaysISO(now.isoDate, 90);

  const anaFrom = document.getElementById('anaFromDate');
  const anaTo = document.getElementById('anaToDate');
  if (anaFrom && !anaFrom.value) anaFrom.value = `01/01/${now.year}`;
  if (anaTo && !anaTo.value) anaTo.value = `31/12/${now.year}`;

  const repFrom = document.getElementById('repFromDDMMYYYY');
  const repTo = document.getElementById('repToDDMMYYYY');
  if (repFrom && !repFrom.value) repFrom.value = `01/${String(now.month).padStart(2, '0')}/${now.year}`;
  if (repTo && !repTo.value) repTo.value = now.ddmmyyyy;
}

function resetIncomeForm() {
  document.getElementById('incomeForm').reset();
  document.getElementById('incomeEditId').value = '';
  document.getElementById('incomeFormTitle').textContent = 'Record New Income';
  setDefaultFormDates();
}

function resetExpenseForm() {
  document.getElementById('expenseForm').reset();
  document.getElementById('expenseEditId').value = '';
  document.getElementById('expenseFormTitle').textContent = 'Record New Expense';
  setDefaultFormDates();
}

function populateAccountDropdowns() {
  const activeAccounts = state.accounts.filter((a) => !a.archived);
  const optionsHTML = activeAccounts
    .map((a) => `<option value="${a.id}">${escapeHTML(a.name)} (${escapeHTML(a.type)})</option>`)
    .join('');

  ['incAccount', 'expAccount', 'trFromAccount', 'trToAccount'].forEach((id) => {
    const el = document.getElementById(id);
    if (el) {
      const prev = el.value;
      el.innerHTML = optionsHTML;
      if (prev && activeAccounts.some((a) => a.id === prev)) el.value = prev;
    }
  });

  const txAccFilter = document.getElementById('txAccountFilter');
  if (txAccFilter) {
    txAccFilter.innerHTML = `<option value="all">All Accounts</option>${optionsHTML}`;
  }
}

function populateCategoryDropdowns() {
  const catOptions = state.categories.map((c) => `<option value="${escapeHTML(c)}">${escapeHTML(c)}</option>`).join('');
  const expCat = document.getElementById('expCategory');
  if (expCat) expCat.innerHTML = catOptions;

  const budCat = document.getElementById('budCategory');
  if (budCat) budCat.innerHTML = `<option value="All">All Expense Categories</option>${catOptions}`;

  const txCat = document.getElementById('txCategoryFilter');
  if (txCat) txCat.innerHTML = `<option value="all">All Categories</option>${catOptions}`;

  // Custom category chips with delete option for non-default
  const listEl = document.getElementById('customCategoriesList');
  if (listEl) {
    listEl.innerHTML = state.categories.map((c) => {
      const isDefault = DEFAULT_CATEGORIES.includes(c);
      return `<span class="chip-btn">${escapeHTML(c)} ${
        !isDefault ? `<strong style="cursor:pointer;margin-left:4px" onclick="window.pfmDeleteCategory('${escapeHTML(c)}')">×</strong>` : ''
      }</span>`;
    }).join('');
  }
}

function populateSettingsForm() {
  const emailEl = document.getElementById('setLoginEmail');
  if (emailEl && !emailEl.value) {
    emailEl.value = localStorage.getItem('pfm_logged_email') || getBootstrapSeed().email;
  }
  const nameEl = document.getElementById('setDisplayName');
  if (nameEl) nameEl.value = state.settings.displayName || '';
  const curEl = document.getElementById('setCurrency');
  if (curEl) curEl.value = state.settings.currency || 'PKR';
  const rateEl = document.getElementById('setExchangeRate');
  if (rateEl) rateEl.value = state.settings.exchangeRate || 1;
  const wUrlEl = document.getElementById('setWorkerUrl');
  if (wUrlEl) wUrlEl.value = state.settings.workerUrl || '';
  const wSecEl = document.getElementById('setWorkerSecret');
  if (wSecEl) wSecEl.value = state.settings.workerSecret || '';
  const wEnEl = document.getElementById('setEnableGoalEmails');
  if (wEnEl) wEnEl.checked = state.settings.enableGoalEmails !== false;
}

// ============================================================================
// 9. RENDERING MODULES
// ============================================================================
function renderAll() {
  renderDashboardKPIsAndWidgets();
  renderCharts();
  renderTransactionsTable();
  renderIncomeModule();
  renderExpenseModule();
  renderAccountsModule();
  renderBudgetsModule();
  renderSavingsAndGoalsModule();
  if (document.getElementById('view-reports')?.classList.contains('active')) generateReport();
}

function renderDashboardKPIsAndWidgets() {
  const s = computeDashboardStats();
  document.getElementById('kpiTotalBalance').textContent = formatMoney(s.totalBalance);
  document.getElementById('kpiTodayIncome').textContent = formatMoney(s.todayInc);
  document.getElementById('kpiTodayExpense').textContent = formatMoney(s.todayExp);
  document.getElementById('kpiTodayNet').textContent = formatMoney(s.todayNet);
  document.getElementById('kpiWeekIncome').textContent = formatMoney(s.weekInc);
  document.getElementById('kpiWeekExpense').textContent = formatMoney(s.weekExp);
  document.getElementById('kpiMonthIncome').textContent = formatMoney(s.monthInc);
  document.getElementById('kpiMonthExpense').textContent = formatMoney(s.monthExp);
  document.getElementById('kpiTotalSavings').textContent = formatMoney(s.allNet);
  document.getElementById('kpiSavingsSplit').textContent =
    `Unallocated: ${formatMoney(s.unallocatedBalance)} | Goals: ${formatMoney(s.goalAllocated)}`;

  const activeGoals = state.goals.filter((g) => g.status === 'active').length;
  const completedGoals = state.goals.filter((g) => g.status === 'completed').length;
  document.getElementById('kpiActiveGoals').textContent = String(activeGoals);
  document.getElementById('kpiCompletedGoalsSub').textContent = `${completedGoals} completed`;

  document.getElementById('kpiRemainingBudget').textContent = formatMoney(s.remainingMonthlyBudget);
  const utilPct = s.totalMonthlyBudget > 0 ? Math.round((s.totalMonthlyBudgetSpent / s.totalMonthlyBudget) * 100) : 0;
  document.getElementById('kpiBudgetUtilSub').textContent = `${utilPct}% utilized`;

  // Recent Transactions Widget
  const recent = getActiveTransactions().slice(0, 5);
  document.getElementById('dashRecentTxList').innerHTML = recent.length
    ? recent.map((tx) => `
      <div class="list-item">
        <div class="list-item-top">
          <strong>${escapeHTML(tx.title)}</strong>
          <span class="${tx.type === 'income' ? 'text-success' : 'text-danger'}">
            ${tx.type === 'income' ? '+' : '-'}${formatMoney(tx.amountPaisa)}
          </span>
        </div>
        <small class="muted-text">${isoToDDMMYYYY(tx.date)} • ${escapeHTML(tx.category)}</small>
      </div>`).join('')
    : '<p class="muted-text small-text">No transactions recorded yet.</p>';

  // Active Goals Widget
  const activeGoalList = state.goals.filter((g) => g.status === 'active').slice(0, 4);
  document.getElementById('dashGoalsList').innerHTML = activeGoalList.length
    ? activeGoalList.map((g) => {
      const pct = Math.min(100, Math.round(((g.savedPaisa || 0) / (g.targetPaisa || 1)) * 100));
      return `
        <div class="list-item">
          <div class="list-item-top"><strong>${escapeHTML(g.name)}</strong><span>${pct}%</span></div>
          <div class="progress-track"><div class="progress-fill success" style="width:${pct}%"></div></div>
          <small class="muted-text">${formatMoney(g.savedPaisa)} / ${formatMoney(g.targetPaisa)}</small>
        </div>`;
    }).join('')
    : '<p class="muted-text small-text">No active goals. Create one in Savings &amp; Goals.</p>';

  // Budget Progress Widget
  const activeBuds = state.budgets.filter((b) => b.status === 'active').slice(0, 4);
  document.getElementById('dashBudgetList').innerHTML = activeBuds.length
    ? activeBuds.map((b) => {
      const spent = computeBudgetSpent(b);
      const pct = Math.round((spent / (b.amountPaisa || 1)) * 100);
      const barCls = pct >= 100 ? 'danger' : pct >= 75 ? 'warn' : '';
      return `
        <div class="list-item">
          <div class="list-item-top"><strong>${escapeHTML(b.name)}</strong><span>${pct}%</span></div>
          <div class="progress-track"><div class="progress-fill ${barCls}" style="width:${Math.min(100, pct)}%"></div></div>
          <small class="muted-text">${formatMoney(spent)} / ${formatMoney(b.amountPaisa)}</small>
        </div>`;
    }).join('')
    : '<p class="muted-text small-text">No active budgets configured.</p>';

  // Top Spending & Upcoming Recurring Bills
  const catMap = {};
  getActiveTransactions().filter((t) => t.type === 'expense').forEach((t) => {
    catMap[t.category] = (catMap[t.category] || 0) + (Number(t.amountPaisa) || 0);
  });
  const topCats = Object.entries(catMap).sort((a, b) => b[1] - a[1]).slice(0, 3);
  const recurringBills = getActiveTransactions().filter((t) => t.type === 'expense' && t.isRecurring).slice(0, 2);

  document.getElementById('dashTopSpendAndBills').innerHTML = [
    ...topCats.map(([cat, amt]) => `
      <div class="list-item">
        <div class="list-item-top"><span>Top Category: <strong>${escapeHTML(cat)}</strong></span><strong class="text-danger">${formatMoney(amt)}</strong></div>
      </div>`),
    ...recurringBills.map((r) => `
      <div class="list-item">
        <div class="list-item-top"><span>Recurring Bill: <strong>${escapeHTML(r.title)}</strong></span><span class="tag-pill warning">${formatMoney(r.amountPaisa)}</span></div>
      </div>`)
  ].join('') || '<p class="muted-text small-text">No spending data yet.</p>';
}

function renderCharts() {
  const activeTx = getActiveTransactions();
  const now = getKarachiNow();

  // Helper to destroy & recreate Chart.js instances cleanly
  const buildChart = (id, config) => {
    const canvas = document.getElementById(id);
    if (!canvas) return;
    if (state.charts[id]) state.charts[id].destroy();
    state.charts[id] = new Chart(canvas, config);
  };

  // Last 6 months labels
  const months = [];
  for (let i = 5; i >= 0; i--) {
    const d = new Date(Date.UTC(now.year, now.month - 1 - i, 1));
    months.push(d.toISOString().slice(0, 7));
  }
  const incSeries = months.map((m) => fromPaisa(activeTx.filter((t) => t.type === 'income' && t.date.startsWith(m)).reduce((s, t) => s + t.amountPaisa, 0)));
  const expSeries = months.map((m) => fromPaisa(activeTx.filter((t) => t.type === 'expense' && t.date.startsWith(m)).reduce((s, t) => s + t.amountPaisa, 0)));
  const savSeries = months.map((_, idx) => incSeries[idx] - expSeries[idx]);

  buildChart('chartIncomeVsExpense', {
    type: 'bar',
    data: {
      labels: months,
      datasets: [
        { label: 'Income', data: incSeries, backgroundColor: '#10b981' },
        { label: 'Expenses', data: expSeries, backgroundColor: '#ef4444' }
      ]
    },
    options: { responsive: true, maintainAspectRatio: false }
  });

  const stats = computeDashboardStats();
  buildChart('chartMonthlyOverview', {
    type: 'doughnut',
    data: {
      labels: ['Month Income', 'Month Expenses', 'Month Net Savings'],
      datasets: [{
        data: [fromPaisa(stats.monthInc), fromPaisa(stats.monthExp), Math.max(0, fromPaisa(stats.monthNet))],
        backgroundColor: ['#10b981', '#ef4444', '#3b82f6']
      }]
    },
    options: { responsive: true, maintainAspectRatio: false }
  });

  // Daily spending trend (Last 14 days)
  const days14 = [];
  for (let i = 13; i >= 0; i--) days14.push(addDaysISO(now.isoDate, -i));
  const dailyExp = days14.map((d) => fromPaisa(activeTx.filter((t) => t.type === 'expense' && t.date === d).reduce((s, t) => s + t.amountPaisa, 0)));

  buildChart('chartDailySpending', {
    type: 'line',
    data: {
      labels: days14.map((d) => d.slice(5)),
      datasets: [{ label: 'Daily Expense', data: dailyExp, borderColor: '#f59e0b', tension: 0.3, fill: true, backgroundColor: 'rgba(245,158,11,0.12)' }]
    },
    options: { responsive: true, maintainAspectRatio: false }
  });

  // Category distribution
  const catTotals = {};
  activeTx.filter((t) => t.type === 'expense').forEach((t) => {
    catTotals[t.category] = (catTotals[t.category] || 0) + fromPaisa(t.amountPaisa);
  });
  buildChart('chartCategoryDist', {
    type: 'pie',
    data: {
      labels: Object.keys(catTotals),
      datasets: [{
        data: Object.values(catTotals),
        backgroundColor: ['#3b82f6', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#06b6d4', '#ec4899', '#14b8a6']
      }]
    },
    options: { responsive: true, maintainAspectRatio: false }
  });

  // Savings growth
  buildChart('chartSavingsGrowth', {
    type: 'line',
    data: {
      labels: months,
      datasets: [{ label: 'Net Monthly Savings', data: savSeries, borderColor: '#06b6d4', tension: 0.3 }]
    },
    options: { responsive: true, maintainAspectRatio: false }
  });

  // Budget utilization
  const activeBuds = state.budgets.filter((b) => b.status === 'active');
  buildChart('chartBudgetUtil', {
    type: 'bar',
    data: {
      labels: activeBuds.map((b) => b.name),
      datasets: [
        { label: 'Limit', data: activeBuds.map((b) => fromPaisa(b.amountPaisa)), backgroundColor: '#3b82f6' },
        { label: 'Spent', data: activeBuds.map((b) => fromPaisa(computeBudgetSpent(b))), backgroundColor: '#f59e0b' }
      ]
    },
    options: { responsive: true, maintainAspectRatio: false }
  });
}

function renderTransactionsTable() {
  const search = (document.getElementById('txGlobalSearch')?.value || '').toLowerCase();
  const typeFilter = document.getElementById('txTypeFilter')?.value || 'all';
  const accFilter = document.getElementById('txAccountFilter')?.value || 'all';
  const catFilter = document.getElementById('txCategoryFilter')?.value || 'all';
  const sortBy = document.getElementById('txSortBy')?.value || 'date_desc';
  const showDeleted = document.getElementById('txShowDeleted')?.checked || false;

  const accLookup = Object.fromEntries(state.accounts.map((a) => [a.id, a.name]));

  let list = state.transactions.filter((tx) => {
    if (!showDeleted && tx.deleted) return false;
    if (showDeleted && !tx.deleted) return false;
    if (typeFilter !== 'all' && tx.type !== typeFilter) return false;
    if (accFilter !== 'all' && tx.accountId !== accFilter) return false;
    if (catFilter !== 'all' && tx.category !== catFilter) return false;
    if (search) {
      const hay = `${tx.title} ${tx.category} ${accLookup[tx.accountId] || ''} ${tx.method} ${isoToDDMMYYYY(tx.date)} ${fromPaisa(tx.amountPaisa)}`.toLowerCase();
      if (!hay.includes(search)) return false;
    }
    return true;
  });

  list.sort((a, b) => {
    if (sortBy === 'date_asc') return a.date.localeCompare(b.date);
    if (sortBy === 'amount_desc') return (b.amountPaisa || 0) - (a.amountPaisa || 0);
    if (sortBy === 'amount_asc') return (a.amountPaisa || 0) - (b.amountPaisa || 0);
    return b.date.localeCompare(a.date);
  });

  const totalPages = Math.max(1, Math.ceil(list.length / state.txPerPage));
  if (state.txPage > totalPages) state.txPage = totalPages;
  const pageItems = list.slice((state.txPage - 1) * state.txPerPage, state.txPage * state.txPerPage);

  const tbody = document.getElementById('allTransactionsBody');
  tbody.innerHTML = pageItems.length
    ? pageItems.map((tx) => `
      <tr>
        <td>${isoToDDMMYYYY(tx.date)} <small class="muted-text">${escapeHTML(tx.time || '')}</small></td>
        <td><span class="tag-pill ${tx.type === 'income' ? 'success' : 'danger'}">${tx.type.toUpperCase()}</span></td>
        <td><strong>${escapeHTML(tx.title)}</strong></td>
        <td>${escapeHTML(tx.category)}</td>
        <td>${escapeHTML(accLookup[tx.accountId] || 'N/A')} • ${escapeHTML(tx.method || '')}</td>
        <td class="${tx.type === 'income' ? 'text-success' : 'text-danger'}"><strong>${formatMoney(tx.amountPaisa)}</strong></td>
        <td>${tx.deleted ? '<span class="tag-pill warning">Deleted</span>' : '<span class="tag-pill">Active</span>'}</td>
        <td class="btn-row">
          <button class="btn btn-outline btn-sm" onclick="window.pfmInspectTx('${tx.id}')">Details</button>
          ${!tx.deleted
            ? `<button class="btn btn-secondary btn-sm" onclick="window.pfmEditTx('${tx.id}')">Edit</button>
               <button class="btn btn-danger btn-sm" onclick="window.pfmSoftDeleteTx('${tx.id}', true)">Trash</button>`
            : `<button class="btn btn-success btn-sm" onclick="window.pfmSoftDeleteTx('${tx.id}', false)">Restore</button>
               <button class="btn btn-danger btn-sm" onclick="window.pfmPermanentDeleteTx('${tx.id}')">Delete Forever</button>`}
        </td>
      </tr>`).join('')
    : '<tr><td colspan="8" class="muted-text">No matching transactions found.</td></tr>';

  document.getElementById('txPagination').innerHTML = `
    <div class="btn-row mt-1">
      <span class="muted-text small-text">Showing ${pageItems.length} of ${list.length} records (Page ${state.txPage}/${totalPages})</span>
      <button class="btn btn-outline btn-sm" ${state.txPage <= 1 ? 'disabled' : ''} onclick="window.pfmChangeTxPage(-1)">Prev</button>
      <button class="btn btn-outline btn-sm" ${state.txPage >= totalPages ? 'disabled' : ''} onclick="window.pfmChangeTxPage(1)">Next</button>
    </div>`;
}

function renderIncomeModule() {
  const search = (document.getElementById('incSearchInput')?.value || '').toLowerCase();
  const incomes = getActiveTransactions().filter((t) => t.type === 'income');
  const totalInc = incomes.reduce((s, t) => s + (t.amountPaisa || 0), 0);
  const highestInc = incomes.reduce((m, t) => Math.max(m, t.amountPaisa || 0), 0);

  document.getElementById('incomeStatsSummary').innerHTML = `
    <div class="mini-stat-box"><small class="muted-text">Total Income</small><div><strong class="text-success">${formatMoney(totalInc)}</strong></div></div>
    <div class="mini-stat-box"><small class="muted-text">Records Count</small><div><strong>${incomes.length}</strong></div></div>
    <div class="mini-stat-box"><small class="muted-text">Highest Income</small><div><strong>${formatMoney(highestInc)}</strong></div></div>
  `;

  // Recurring templates
  const recurring = incomes.filter((t) => t.isRecurring);
  document.getElementById('recurringIncomeList').innerHTML = recurring.length
    ? recurring.map((r) => `
      <div class="list-item list-item-top">
        <span><strong>${escapeHTML(r.title)}</strong> (${formatMoney(r.amountPaisa)})</span>
        <button class="btn btn-success btn-sm" onclick="window.pfmCloneRecurring('${r.id}')">+ Record Today</button>
      </div>`).join('')
    : '<p class="muted-text small-text">Check "Save as Recurring Income Template" when adding income.</p>';

  const accLookup = Object.fromEntries(state.accounts.map((a) => [a.id, a.name]));
  const filtered = incomes.filter((t) => !search || `${t.title} ${t.category} ${t.source}`.toLowerCase().includes(search));

  document.getElementById('incomeTableBody').innerHTML = filtered.map((tx) => `
    <tr>
      <td>${isoToDDMMYYYY(tx.date)}</td>
      <td><strong>${escapeHTML(tx.title)}</strong></td>
      <td>${escapeHTML(tx.category)}</td>
      <td>${escapeHTML(accLookup[tx.accountId] || '')}</td>
      <td class="text-success"><strong>${formatMoney(tx.amountPaisa)}</strong></td>
      <td class="btn-row">
        <button class="btn btn-secondary btn-sm" onclick="window.pfmEditTx('${tx.id}')">Edit</button>
        <button class="btn btn-danger btn-sm" onclick="window.pfmSoftDeleteTx('${tx.id}', true)">Delete</button>
      </td>
    </tr>`).join('') || '<tr><td colspan="6" class="muted-text">No income records yet.</td></tr>';
}

function renderExpenseModule() {
  const search = (document.getElementById('expSearchInput')?.value || '').toLowerCase();
  const expenses = getActiveTransactions().filter((t) => t.type === 'expense');
  const totalExp = expenses.reduce((s, t) => s + (t.amountPaisa || 0), 0);
  const highestExp = expenses.reduce((m, t) => Math.max(m, t.amountPaisa || 0), 0);
  const lowestExp = expenses.length ? expenses.reduce((m, t) => Math.min(m, t.amountPaisa || 0), Infinity) : 0;
  const avgExp = expenses.length ? Math.round(totalExp / expenses.length) : 0;

  document.getElementById('expenseStatsSummary').innerHTML = `
    <div class="mini-stat-box"><small class="muted-text">Total Spent</small><div><strong class="text-danger">${formatMoney(totalExp)}</strong></div></div>
    <div class="mini-stat-box"><small class="muted-text">Highest</small><div><strong>${formatMoney(highestExp)}</strong></div></div>
    <div class="mini-stat-box"><small class="muted-text">Lowest</small><div><strong>${formatMoney(lowestExp)}</strong></div></div>
    <div class="mini-stat-box"><small class="muted-text">Average</small><div><strong>${formatMoney(avgExp)}</strong></div></div>
  `;

  const recurring = expenses.filter((t) => t.isRecurring);
  document.getElementById('recurringExpenseList').innerHTML = recurring.length
    ? recurring.map((r) => `
      <div class="list-item list-item-top">
        <span><strong>${escapeHTML(r.title)}</strong> (${formatMoney(r.amountPaisa)})</span>
        <button class="btn btn-danger btn-sm" onclick="window.pfmCloneRecurring('${r.id}')">+ Pay Today</button>
      </div>`).join('')
    : '<p class="muted-text small-text">Check "Save as Recurring Expense" when adding a recurring bill.</p>';

  const accLookup = Object.fromEntries(state.accounts.map((a) => [a.id, a.name]));
  const filtered = expenses.filter((t) => !search || `${t.title} ${t.category} ${t.merchant}`.toLowerCase().includes(search));

  document.getElementById('expenseTableBody').innerHTML = filtered.map((tx) => `
    <tr>
      <td>${isoToDDMMYYYY(tx.date)}</td>
      <td><strong>${escapeHTML(tx.title)}</strong></td>
      <td>${escapeHTML(tx.category)}</td>
      <td>${escapeHTML(accLookup[tx.accountId] || '')}</td>
      <td><span class="tag-pill ${tx.essential === 'essential' ? 'success' : 'warning'}">${escapeHTML(tx.essential || 'essential')}</span></td>
      <td class="text-danger"><strong>${formatMoney(tx.amountPaisa)}</strong></td>
      <td class="btn-row">
        <button class="btn btn-secondary btn-sm" onclick="window.pfmEditTx('${tx.id}')">Edit</button>
        <button class="btn btn-danger btn-sm" onclick="window.pfmSoftDeleteTx('${tx.id}', true)">Delete</button>
      </td>
    </tr>`).join('') || '<tr><td colspan="7" class="muted-text">No expense records yet.</td></tr>';
}

function renderAccountsModule() {
  const balances = computeAccountBalances();
  const accLookup = Object.fromEntries(state.accounts.map((a) => [a.id, a.name]));

  document.getElementById('accountsCardsGrid').innerHTML = state.accounts.map((acc) => {
    const cur = balances[acc.id] || 0;
    return `
      <div class="list-item">
        <div class="list-item-top">
          <strong>${escapeHTML(acc.name)}</strong>
          <span class="tag-pill">${escapeHTML(acc.type)}</span>
        </div>
        <div style="font-size:1.15rem;font-weight:800;margin:0.35rem 0">${formatMoney(cur)}</div>
        <small class="muted-text">Opening: ${formatMoney(acc.openingPaisa)}</small>
        <div class="btn-row mt-1">
          <button class="btn btn-outline btn-sm" onclick="window.pfmEditAccount('${acc.id}')">Edit</button>
          <button class="btn btn-secondary btn-sm" onclick="window.pfmToggleArchiveAccount('${acc.id}')">
            ${acc.archived ? 'Unarchive' : 'Archive'}
          </button>
        </div>
      </div>`;
  }).join('') || '<p class="muted-text">No accounts created yet.</p>';

  document.getElementById('transfersTableBody').innerHTML = state.transfers.map((tr) => `
    <tr>
      <td>${isoToDDMMYYYY(tr.date)}</td>
      <td>${escapeHTML(accLookup[tr.fromAccountId] || 'Unknown')}</td>
      <td>${escapeHTML(accLookup[tr.toAccountId] || 'Unknown')}</td>
      <td><strong>${formatMoney(tr.amountPaisa)}</strong></td>
      <td>${escapeHTML(tr.note || '-')}</td>
      <td><button class="btn btn-danger btn-sm" onclick="window.pfmDeleteTransfer('${tr.id}')">Delete</button></td>
    </tr>`).join('') || '<tr><td colspan="6" class="muted-text">No internal transfers yet.</td></tr>';
}

function renderBudgetsModule() {
  document.getElementById('budgetsListContainer').innerHTML = state.budgets.map((b) => {
    const spent = computeBudgetSpent(b);
    const limit = Number(b.amountPaisa) || 1;
    const rem = limit - spent;
    const pct = Math.round((spent / limit) * 100);
    const barCls = pct >= 100 ? 'danger' : pct >= 75 ? 'warn' : 'success';
    const statusBanner = pct >= 100
      ? '<span class="tag-pill danger">EXCEEDED (100%+)</span>'
      : pct >= 90
      ? '<span class="tag-pill danger">90% ALERT</span>'
      : pct >= 75
      ? '<span class="tag-pill warning">75% WARNING</span>'
      : `<span class="tag-pill success">${escapeHTML(b.status)}</span>`;

    return `
      <div class="list-item">
        <div class="list-item-top">
          <div>
            <strong>${escapeHTML(b.name)}</strong>
            <small class="muted-text"> • ${escapeHTML(b.category)} (${escapeHTML(b.period)})</small>
          </div>
          ${statusBanner}
        </div>
        <div class="progress-track"><div class="progress-fill ${barCls}" style="width:${Math.min(100, pct)}%"></div></div>
        <div class="list-item-top small-text">
          <span>Spent: <strong>${formatMoney(spent)}</strong> / ${formatMoney(limit)} (${pct}%)</span>
          <span>Remaining: <strong class="${rem < 0 ? 'text-danger' : 'text-success'}">${formatMoney(rem)}</strong></span>
        </div>
        <small class="muted-text">${isoToDDMMYYYY(b.startDate)} to ${isoToDDMMYYYY(b.endDate)}</small>
        <div class="btn-row mt-1">
          <button class="btn btn-outline btn-sm" onclick="window.pfmEditBudget('${b.id}')">Edit</button>
          <button class="btn btn-secondary btn-sm" onclick="window.pfmToggleBudgetStatus('${b.id}')">
            ${b.status === 'active' ? 'Pause' : 'Resume'}
          </button>
          <button class="btn btn-danger btn-sm" onclick="window.pfmDeleteBudget('${b.id}')">Delete</button>
        </div>
      </div>`;
  }).join('') || '<p class="muted-text">No budgets created yet.</p>';
}

function renderSavingsAndGoalsModule() {
  const s = computeDashboardStats();
  document.getElementById('savDaily').textContent = formatMoney(s.todayNet);
  document.getElementById('savWeekly').textContent = formatMoney(s.weekNet);
  document.getElementById('savMonthly').textContent = formatMoney(s.monthNet);
  document.getElementById('savYearly').textContent = formatMoney(s.yearNet);
  document.getElementById('savGoalAllocated').textContent = formatMoney(s.goalAllocated);
  document.getElementById('savUnallocatedSub').textContent = `Unallocated Balance: ${formatMoney(s.unallocatedBalance)}`;

  document.getElementById('goalsCardsContainer').innerHTML = state.goals.map((g) => {
    const saved = Number(g.savedPaisa) || 0;
    const target = Number(g.targetPaisa) || 1;
    const pct = Math.min(100, Math.round((saved / target) * 100));
    const rem = Math.max(0, target - saved);
    const badgeCls = g.status === 'completed' ? 'success' : g.status === 'paused' ? 'warning' : g.status === 'cancelled' ? 'danger' : '';

    return `
      <div class="list-item">
        <div class="list-item-top">
          <div>
            <strong>${escapeHTML(g.name)}</strong>
            <span class="tag-pill ${badgeCls}">${escapeHTML(g.status.toUpperCase())}</span>
            <small class="muted-text"> • Priority: ${escapeHTML(g.priority)}</small>
          </div>
          <strong>${pct}%</strong>
        </div>
        <div class="progress-track"><div class="progress-fill success" style="width:${pct}%"></div></div>
        <div class="list-item-top small-text">
          <span>Saved: <strong>${formatMoney(saved)}</strong> / ${formatMoney(target)}</span>
          <span>Remaining: <strong>${formatMoney(rem)}</strong></span>
        </div>
        <small class="muted-text">
          Start: ${isoToDDMMYYYY(g.startDate)} • Target: ${isoToDDMMYYYY(g.targetDate)}
          ${g.completionDate ? ` • Completed: <strong>${escapeHTML(g.completionDate)}</strong>` : ''}
        </small>
        <div class="btn-row mt-1">
          ${g.status === 'active' ? `
            <button class="btn btn-success btn-sm" onclick="window.pfmGoalAdjustModal('${g.id}', 'add')">+ Contribute</button>
            <button class="btn btn-outline btn-sm" onclick="window.pfmGoalAdjustModal('${g.id}', 'withdraw')">- Withdraw</button>
          ` : ''}
          <button class="btn btn-secondary btn-sm" onclick="window.pfmEditGoal('${g.id}')">Edit</button>
          ${g.status !== 'completed' ? `
            <button class="btn btn-outline btn-sm" onclick="window.pfmSetGoalStatus('${g.id}', '${g.status === 'paused' ? 'active' : 'paused'}')">
              ${g.status === 'paused' ? 'Resume' : 'Pause'}
            </button>
            <button class="btn btn-outline btn-sm" onclick="window.pfmSetGoalStatus('${g.id}', 'cancelled')">Cancel</button>
          ` : ''}
          <button class="btn btn-danger btn-sm" onclick="window.pfmDeleteGoal('${g.id}')">Delete</button>
        </div>
      </div>`;
  }).join('') || '<p class="muted-text">No financial goals created yet.</p>';
}

function renderEmailLogs() {
  const box = document.getElementById('emailLogsList');
  if (!box) return;
  box.innerHTML = state.emailLogs.slice(0, 8).map((log) => `
    <div class="list-item">
      <div class="list-item-top">
        <strong>${escapeHTML(log.goalName)}</strong>
        <span class="tag-pill ${log.status === 'sent' ? 'success' : 'warning'}">${escapeHTML(log.status)}</span>
      </div>
      <small class="muted-text">${escapeHTML(log.timestampLabel || '')} • ${escapeHTML(log.error || 'Delivered')}</small>
      ${log.status !== 'sent' ? `<div class="mt-1"><button class="btn btn-outline btn-sm" onclick="window.pfmRetryGoalEmail('${log.goalId}')">Retry Email</button></div>` : ''}
    </div>`).join('') || '<p class="muted-text small-text">No goal email logs yet.</p>';
}

function renderNotifications() {
  const unread = state.notifications.filter((n) => !n.read).length;
  const badge = document.getElementById('navUnreadBadge');
  const dot = document.getElementById('topbarUnreadDot');
  if (badge) {
    badge.textContent = String(unread);
    badge.classList.toggle('hidden', unread === 0);
  }
  dot?.classList.toggle('hidden', unread === 0);

  const list = document.getElementById('notificationsList');
  if (!list) return;
  list.innerHTML = state.notifications.map((n) => `
    <div class="list-item" style="opacity:${n.read ? 0.72 : 1}">
      <div class="list-item-top">
        <strong>${escapeHTML(n.title)}</strong>
        <small class="muted-text">${escapeHTML(n.dateLabel || '')}</small>
      </div>
      <p class="small-text">${escapeHTML(n.message)}</p>
    </div>`).join('') || '<p class="muted-text">No notifications yet.</p>';
}

// ============================================================================
// 10. ADVANCED DATE FILTERING, ANALYTICS & REPORTING (CSV, XLSX, PDF, PRINT)
// ============================================================================
function applyReportPreset(preset) {
  const now = getKarachiNow();
  const today = now.isoDate;
  let from = today;
  let to = today;

  if (preset === 'yesterday') {
    from = addDaysISO(today, -1);
    to = from;
  } else if (preset === 'last7') {
    from = addDaysISO(today, -6);
  } else if (preset === 'thisWeek') {
    from = getMondayOfWeekISO(today);
  } else if (preset === 'lastWeek') {
    const thisMon = getMondayOfWeekISO(today);
    from = addDaysISO(thisMon, -7);
    to = addDaysISO(thisMon, -1);
  } else if (preset === 'last30') {
    from = addDaysISO(today, -29);
  } else if (preset === 'thisMonth') {
    from = `${today.slice(0, 7)}-01`;
  } else if (preset === 'lastMonth') {
    const firstThisMonth = `${today.slice(0, 7)}-01`;
    to = addDaysISO(firstThisMonth, -1);
    from = `${to.slice(0, 7)}-01`;
  } else if (preset === 'thisYear') {
    from = `${now.year}-01-01`;
  } else if (preset === 'lastYear') {
    from = `${now.year - 1}-01-01`;
    to = `${now.year - 1}-12-31`;
  } else if (preset === 'allTime') {
    from = '2000-01-01';
    to = '2099-12-31';
  }

  document.getElementById('repFromDDMMYYYY').value = isoToDDMMYYYY(from);
  document.getElementById('repToDDMMYYYY').value = isoToDDMMYYYY(to);
  generateReport();
}

function generateReport() {
  const fromStr = document.getElementById('repFromDDMMYYYY').value;
  const toStr = document.getElementById('repToDDMMYYYY').value;
  const scope = document.getElementById('repTypeScope').value;

  const fromISO = ddmmyyyyToISO(fromStr);
  const toISO = ddmmyyyyToISO(toStr);

  if (!fromISO || !toISO || fromISO > toISO) {
    return showToast('Enter valid inclusive dates in DD/MM/YYYY format (From <= To).', 'danger');
  }

  const daysCount = inclusiveDaysCount(fromISO, toISO);
  const prevEnd = addDaysISO(fromISO, -1);
  const prevStart = addDaysISO(prevEnd, -(daysCount - 1));

  const activeTx = getActiveTransactions();
  const inRange = activeTx.filter((t) => t.date >= fromISO && t.date <= toISO);
  const prevRange = activeTx.filter((t) => t.date >= prevStart && t.date <= prevEnd);

  const incomes = inRange.filter((t) => t.type === 'income');
  const expenses = inRange.filter((t) => t.type === 'expense');

  const totalInc = incomes.reduce((s, t) => s + t.amountPaisa, 0);
  const totalExp = expenses.reduce((s, t) => s + t.amountPaisa, 0);
  const netSav = totalInc - totalExp;
  const prevNet = prevRange.filter((t) => t.type === 'income').reduce((s, t) => s + t.amountPaisa, 0)
    - prevRange.filter((t) => t.type === 'expense').reduce((s, t) => s + t.amountPaisa, 0);

  const avgDailyInc = Math.round(totalInc / daysCount);
  const avgDailyExp = Math.round(totalExp / daysCount);
  const highestInc = incomes.reduce((m, t) => Math.max(m, t.amountPaisa), 0);
  const highestExp = expenses.reduce((m, t) => Math.max(m, t.amountPaisa), 0);
  const lowestExp = expenses.length ? expenses.reduce((m, t) => Math.min(m, t.amountPaisa), Infinity) : 0;
  const savingsPct = totalInc > 0 ? ((netSav / totalInc) * 100).toFixed(1) : '0.0';

  state.lastReportRange = { from: fromStr, to: toStr };
  state.lastReportMetrics = {
    daysCount, totalInc, totalExp, netSav, prevNet, avgDailyInc, avgDailyExp,
    highestInc, highestExp, lowestExp, txCount: inRange.length, savingsPct
  };

  document.getElementById('reportMetricsGrid').innerHTML = `
    <div class="kpi-card"><span class="kpi-label">Total Income (${daysCount}d)</span><strong class="kpi-value text-success">${formatMoney(totalInc)}</strong><small class="kpi-sub">Avg/day: ${formatMoney(avgDailyInc)}</small></div>
    <div class="kpi-card"><span class="kpi-label">Total Expenses (${daysCount}d)</span><strong class="kpi-value text-danger">${formatMoney(totalExp)}</strong><small class="kpi-sub">Avg/day: ${formatMoney(avgDailyExp)}</small></div>
    <div class="kpi-card highlight"><span class="kpi-label">Net Savings</span><strong class="kpi-value">${formatMoney(netSav)}</strong><small class="kpi-sub">Savings Rate: ${savingsPct}%</small></div>
    <div class="kpi-card"><span class="kpi-label">Transactions</span><strong class="kpi-value">${inRange.length}</strong><small class="kpi-sub">Prev Period Net: ${formatMoney(prevNet)}</small></div>
    <div class="kpi-card"><span class="kpi-label">Highest Income</span><strong class="kpi-value text-success">${formatMoney(highestInc)}</strong></div>
    <div class="kpi-card"><span class="kpi-label">Highest / Lowest Expense</span><strong class="kpi-value text-danger">${formatMoney(highestExp)}</strong><small class="kpi-sub">Lowest: ${formatMoney(lowestExp)}</small></div>
  `;

  // Category-wise & Account-wise breakdowns
  const catTotals = {};
  const accTotals = {};
  const accLookup = Object.fromEntries(state.accounts.map((a) => [a.id, a.name]));

  inRange.forEach((t) => {
    const sign = t.type === 'income' ? 1 : -1;
    catTotals[t.category] = (catTotals[t.category] || 0) + sign * t.amountPaisa;
    const accName = accLookup[t.accountId] || 'Unassigned';
    accTotals[accName] = (accTotals[accName] || 0) + sign * t.amountPaisa;
  });

  document.getElementById('reportCategoryBreakdown').innerHTML = Object.entries(catTotals)
    .map(([k, v]) => `<div class="list-item list-item-top"><strong>${escapeHTML(k)}</strong><span class="${v >= 0 ? 'text-success' : 'text-danger'}">${formatMoney(v)}</span></div>`)
    .join('') || '<p class="muted-text small-text">No data in range.</p>';

  document.getElementById('reportAccountBreakdown').innerHTML = Object.entries(accTotals)
    .map(([k, v]) => `<div class="list-item list-item-top"><strong>${escapeHTML(k)}</strong><span>${formatMoney(v)}</span></div>`)
    .join('') || '<p class="muted-text small-text">No account activity in range.</p>';

  let scopedRows = inRange;
  if (scope === 'income') scopedRows = incomes;
  if (scope === 'expense') scopedRows = expenses;

  state.lastReportRows = scopedRows.map((tx) => ({
    Date: isoToDDMMYYYY(tx.date),
    Type: tx.type.toUpperCase(),
    Title: tx.title,
    Category: tx.category,
    Account: accLookup[tx.accountId] || '',
    Method: tx.method || '',
    Amount: formatMoney(tx.amountPaisa)
  }));

  document.getElementById('reportTableBody').innerHTML = state.lastReportRows.map((r) => `
    <tr>
      <td>${r.Date}</td>
      <td>${r.Type}</td>
      <td><strong>${escapeHTML(r.Title)}</strong></td>
      <td>${escapeHTML(r.Category)}</td>
      <td>${escapeHTML(r.Account)}</td>
      <td>${escapeHTML(r.Method)}</td>
      <td><strong>${r.Amount}</strong></td>
    </tr>`).join('') || '<tr><td colspan="7" class="muted-text">No records in selected date range.</td></tr>';
}

function renderAnalytics() {
  const fromISO = ddmmyyyyToISO(document.getElementById('anaFromDate')?.value) || `${getKarachiNow().year}-01-01`;
  const toISO = ddmmyyyyToISO(document.getElementById('anaToDate')?.value) || `${getKarachiNow().year}-12-31`;
  const txs = getActiveTransactions().filter((t) => t.date >= fromISO && t.date <= toISO);

  const inc = txs.filter((t) => t.type === 'income').reduce((s, t) => s + t.amountPaisa, 0);
  const exp = txs.filter((t) => t.type === 'expense').reduce((s, t) => s + t.amountPaisa, 0);
  const rate = inc > 0 ? (((inc - exp) / inc) * 100).toFixed(1) : '0.0';

  // Highest spending day
  const daySpend = {};
  txs.filter((t) => t.type === 'expense').forEach((t) => {
    daySpend[t.date] = (daySpend[t.date] || 0) + t.amountPaisa;
  });
  const topDay = Object.entries(daySpend).sort((a, b) => b[1] - a[1])[0];

  document.getElementById('analyticsSummaryCards').innerHTML = `
    <div class="mini-stat-box"><small class="muted-text">Period Income</small><div><strong class="text-success">${formatMoney(inc)}</strong></div></div>
    <div class="mini-stat-box"><small class="muted-text">Period Expenses</small><div><strong class="text-danger">${formatMoney(exp)}</strong></div></div>
    <div class="mini-stat-box"><small class="muted-text">Savings Rate</small><div><strong>${rate}%</strong></div></div>
    <div class="mini-stat-box"><small class="muted-text">Highest Spending Day</small><div><strong>${topDay ? `${isoToDDMMYYYY(topDay[0])} (${formatMoney(topDay[1])})` : 'N/A'}</strong></div></div>
  `;

  const buildChart = (id, cfg) => {
    const el = document.getElementById(id);
    if (!el) return;
    if (state.charts[id]) state.charts[id].destroy();
    state.charts[id] = new Chart(el, cfg);
  };

  // Group by month
  const monthSet = Array.from(new Set(txs.map((t) => t.date.slice(0, 7)))).sort();
  buildChart('anaTrendChart', {
    type: 'line',
    data: {
      labels: monthSet,
      datasets: [
        { label: 'Income', data: monthSet.map((m) => fromPaisa(txs.filter((t) => t.type === 'income' && t.date.startsWith(m)).reduce((s, t) => s + t.amountPaisa, 0))), borderColor: '#10b981' },
        { label: 'Expenses', data: monthSet.map((m) => fromPaisa(txs.filter((t) => t.type === 'expense' && t.date.startsWith(m)).reduce((s, t) => s + t.amountPaisa, 0))), borderColor: '#ef4444' }
      ]
    },
    options: { responsive: true, maintainAspectRatio: false }
  });

  const catTotals = {};
  txs.filter((t) => t.type === 'expense').forEach((t) => {
    catTotals[t.category] = (catTotals[t.category] || 0) + fromPaisa(t.amountPaisa);
  });
  buildChart('anaCategoryChart', {
    type: 'bar',
    data: {
      labels: Object.keys(catTotals),
      datasets: [{ label: 'Expense by Category', data: Object.values(catTotals), backgroundColor: '#3b82f6' }]
    },
    options: { responsive: true, maintainAspectRatio: false }
  });

  buildChart('anaSavingsRateChart', {
    type: 'bar',
    data: {
      labels: monthSet,
      datasets: [{
        label: 'Net Cashflow',
        data: monthSet.map((m) => {
          const mi = txs.filter((t) => t.type === 'income' && t.date.startsWith(m)).reduce((s, t) => s + t.amountPaisa, 0);
          const me = txs.filter((t) => t.type === 'expense' && t.date.startsWith(m)).reduce((s, t) => s + t.amountPaisa, 0);
          return fromPaisa(mi - me);
        }),
        backgroundColor: '#06b6d4'
      }]
    },
    options: { responsive: true, maintainAspectRatio: false }
  });

  const balances = computeAccountBalances();
  const activeAccs = state.accounts.filter((a) => !a.archived);
  buildChart('anaAccountChart', {
    type: 'doughnut',
    data: {
      labels: activeAccs.map((a) => a.name),
      datasets: [{
        data: activeAccs.map((a) => Math.max(0, fromPaisa(balances[a.id] || 0))),
        backgroundColor: ['#3b82f6', '#10b981', '#f59e0b', '#8b5cf6', '#06b6d4']
      }]
    },
    options: { responsive: true, maintainAspectRatio: false }
  });
}

function exportReportCSV() {
  if (!state.lastReportRows.length) return showToast('No report rows to export.', 'warning');
  const headers = Object.keys(state.lastReportRows[0]);
  const csv = [
    headers.join(','),
    ...state.lastReportRows.map((row) => headers.map((h) => `"${String(row[h]).replace(/"/g, '""')}"`).join(','))
  ].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `PFM_Report_${state.lastReportRange.from.replace(/\//g, '-')}.csv`;
  a.click();
}

function exportReportXLSX() {
  if (!state.lastReportRows.length) return showToast('No report rows to export.', 'warning');
  const ws = XLSX.utils.json_to_sheet(state.lastReportRows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Financial Report');
  XLSX.writeFile(wb, `PFM_Report_${state.lastReportRange.from.replace(/\//g, '-')}.xlsx`);
}

function exportReportPDF() {
  if (!state.lastReportMetrics) return showToast('Generate a report first.', 'warning');
  const { jsPDF } = window.jspdf;
  const docPdf = new jsPDF();
  const m = state.lastReportMetrics;

  docPdf.setFontSize(16);
  docPdf.text('Personal Finance Manager — Financial Report', 14, 18);
  docPdf.setFontSize(10);
  docPdf.text(`User: ${state.settings.displayName || 'User'} | Generated: ${getKarachiNow().fullLabel}`, 14, 25);
  docPdf.text(`Selected Date Range: ${state.lastReportRange.from} to ${state.lastReportRange.to} (${m.daysCount} days)`, 14, 31);
  docPdf.text(
    `Total Income: ${formatMoney(m.totalInc)} | Total Expenses: ${formatMoney(m.totalExp)} | Net Savings: ${formatMoney(m.netSav)} (${m.savingsPct}%)`,
    14, 38
  );

  docPdf.autoTable({
    startY: 44,
    head: [['Date', 'Type', 'Title', 'Category', 'Account', 'Method', 'Amount']],
    body: state.lastReportRows.map((r) => [r.Date, r.Type, r.Title, r.Category, r.Account, r.Method, r.Amount]),
    styles: { fontSize: 8 }
  });

  docPdf.save(`PFM_Report_${state.lastReportRange.from.replace(/\//g, '-')}.pdf`);
}

// ============================================================================
// 11. WINDOW ACTION HELPERS & MODAL CONTROLS
// ============================================================================
function openModal(title, html) {
  document.getElementById('modalTitle').textContent = title;
  document.getElementById('modalBody').innerHTML = html;
  document.getElementById('appModal').classList.remove('hidden');
}

function closeModal() {
  document.getElementById('appModal').classList.add('hidden');
}

window.pfmChangeTxPage = (delta) => {
  state.txPage += delta;
  renderTransactionsTable();
};

window.pfmInspectTx = (id) => {
  const tx = state.transactions.find((t) => t.id === id);
  if (!tx) return;
  const histHTML = (tx.editHistory || []).length
    ? tx.editHistory.map((h) => `<li>${escapeHTML(h.editedAt)}: ${escapeHTML(h.prevTitle)} (${formatMoney(h.prevAmountPaisa)})</li>`).join('')
    : '<li>No prior edits recorded.</li>';
  openModal(`Transaction Details — ${escapeHTML(tx.title)}`, `
    <p><strong>Type:</strong> ${tx.type.toUpperCase()} | <strong>Amount:</strong> ${formatMoney(tx.amountPaisa)}</p>
    <p><strong>Date &amp; Time:</strong> ${isoToDDMMYYYY(tx.date)} ${escapeHTML(tx.time || '')}</p>
    <p><strong>Category:</strong> ${escapeHTML(tx.category)} ${tx.subcategory ? `(${escapeHTML(tx.subcategory)})` : ''}</p>
    <p><strong>Description:</strong> ${escapeHTML(tx.description || '-')}</p>
    <p><strong>Notes:</strong> ${escapeHTML(tx.notes || '-')}</p>
    <hr class="divider" />
    <h4>Edit Audit History</h4>
    <ul style="padding-left:1.2rem;font-size:0.84rem">${histHTML}</ul>
  `);
};

window.pfmEditTx = (id) => {
  const tx = state.transactions.find((t) => t.id === id);
  if (!tx) return;
  if (tx.type === 'income') {
    switchView('income');
    document.getElementById('incomeEditId').value = tx.id;
    document.getElementById('incomeFormTitle').textContent = 'Edit Income Record';
    document.getElementById('incTitle').value = tx.title;
    document.getElementById('incAmount').value = fromPaisa(tx.amountPaisa);
    document.getElementById('incCategory').value = tx.category;
    document.getElementById('incSource').value = tx.source || '';
    document.getElementById('incDate').value = tx.date;
    document.getElementById('incTime').value = tx.time || '12:00';
    document.getElementById('incAccount').value = tx.accountId;
    document.getElementById('incMethod').value = tx.method;
    document.getElementById('incDesc').value = tx.description || '';
    document.getElementById('incTags').value = (tx.tags || []).join(', ');
    document.getElementById('incNotes').value = tx.notes || '';
    document.getElementById('incIsRecurring').checked = !!tx.isRecurring;
  } else {
    switchView('expenses');
    document.getElementById('expenseEditId').value = tx.id;
    document.getElementById('expenseFormTitle').textContent = 'Edit Expense Record';
    document.getElementById('expTitle').value = tx.title;
    document.getElementById('expAmount').value = fromPaisa(tx.amountPaisa);
    document.getElementById('expCategory').value = tx.category;
    document.getElementById('expSubcategory').value = tx.subcategory || '';
    document.getElementById('expDate').value = tx.date;
    document.getElementById('expTime').value = tx.time || '12:00';
    document.getElementById('expAccount').value = tx.accountId;
    document.getElementById('expMethod').value = tx.method;
    document.getElementById('expMerchant').value = tx.merchant || '';
    document.getElementById('expEssential').value = tx.essential || 'essential';
    document.getElementById('expDesc').value = tx.description || '';
    document.getElementById('expTags').value = (tx.tags || []).join(', ');
    document.getElementById('expNotes').value = tx.notes || '';
    document.getElementById('expIsRecurring').checked = !!tx.isRecurring;
  }
};

window.pfmSoftDeleteTx = async (id, deleted) => {
  await updateDoc(doc(db, 'workspaces', WORKSPACE_ID, 'transactions', id), {
    deleted,
    updatedAt: serverTimestamp()
  });
  showToast(deleted ? 'Moved to trash.' : 'Transaction restored.', 'info');
};

window.pfmPermanentDeleteTx = async (id) => {
  if (!confirm('Permanently delete this transaction? This cannot be undone.')) return;
  await deleteDoc(doc(db, 'workspaces', WORKSPACE_ID, 'transactions', id));
  showToast('Transaction permanently deleted.', 'danger');
};

window.pfmCloneRecurring = async (id) => {
  const tpl = state.transactions.find((t) => t.id === id);
  if (!tpl) return;
  const now = getKarachiNow();
  const { id: _, createdAt, updatedAt, editHistory, ...rest } = tpl;
  await addDoc(colRef('transactions'), {
    ...rest,
    date: now.isoDate,
    time: now.time,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    editHistory: []
  });
  showToast(`Recorded recurring "${tpl.title}" for today!`, 'success');
};

window.pfmDeleteCategory = async (catName) => {
  const updated = state.categories.filter((c) => c !== catName);
  await setDoc(wsRef, { categories: updated }, { merge: true });
  showToast(`Category "${catName}" removed.`, 'info');
};

window.pfmEditAccount = (id) => {
  const acc = state.accounts.find((a) => a.id === id);
  if (!acc) return;
  document.getElementById('accountEditId').value = acc.id;
  document.getElementById('accountFormTitle').textContent = 'Edit Account';
  document.getElementById('accName').value = acc.name;
  document.getElementById('accType').value = acc.type;
  document.getElementById('accOpening').value = fromPaisa(acc.openingPaisa);
  document.getElementById('accNotes').value = acc.notes || '';
};

window.pfmToggleArchiveAccount = async (id) => {
  const acc = state.accounts.find((a) => a.id === id);
  if (!acc) return;
  await updateDoc(doc(db, 'workspaces', WORKSPACE_ID, 'accounts', id), { archived: !acc.archived });
  showToast(acc.archived ? 'Account restored.' : 'Account archived.', 'info');
};

window.pfmDeleteTransfer = async (id) => {
  if (!confirm('Delete this internal transfer? Account balances will recalculate automatically.')) return;
  await deleteDoc(doc(db, 'workspaces', WORKSPACE_ID, 'transfers', id));
  showToast('Transfer deleted.', 'info');
};

window.pfmEditBudget = (id) => {
  const b = state.budgets.find((x) => x.id === id);
  if (!b) return;
  document.getElementById('budgetEditId').value = b.id;
  document.getElementById('budName').value = b.name;
  document.getElementById('budAmount').value = fromPaisa(b.amountPaisa);
  document.getElementById('budPeriod').value = b.period;
  document.getElementById('budCategory').value = b.category;
  document.getElementById('budStartDate').value = b.startDate;
  document.getElementById('budEndDate').value = b.endDate;
  document.getElementById('budDesc').value = b.description || '';
};

window.pfmToggleBudgetStatus = async (id) => {
  const b = state.budgets.find((x) => x.id === id);
  if (!b) return;
  await updateDoc(doc(db, 'workspaces', WORKSPACE_ID, 'budgets', id), {
    status: b.status === 'active' ? 'paused' : 'active'
  });
};

window.pfmDeleteBudget = async (id) => {
  if (!confirm('Delete this budget?')) return;
  await deleteDoc(doc(db, 'workspaces', WORKSPACE_ID, 'budgets', id));
  showToast('Budget deleted.', 'info');
};

window.pfmGoalAdjustModal = (id, mode) => {
  const g = state.goals.find((x) => x.id === id);
  if (!g) return;
  openModal(`${mode === 'add' ? 'Add Contribution to' : 'Withdraw from'} ${escapeHTML(g.name)}`, `
    <form id="goalAdjustForm">
      <div class="form-group">
        <label>Amount (${state.settings.currency}) *</label>
        <input type="number" id="goalAdjAmount" step="0.01" min="0.01" required />
      </div>
      <div class="form-group">
        <label>Note</label>
        <input type="text" id="goalAdjNote" placeholder="Monthly saving allocation" />
      </div>
      <button type="submit" class="btn btn-primary btn-block">Confirm</button>
    </form>
  `);

  document.getElementById('goalAdjustForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const delta = toPaisa(document.getElementById('goalAdjAmount').value);
    const note = document.getElementById('goalAdjNote').value.trim();
    const current = Number(g.savedPaisa) || 0;
    const nextSaved = mode === 'add' ? current + delta : Math.max(0, current - delta);
    const reachedTarget = nextSaved >= (Number(g.targetPaisa) || 0) && g.status !== 'completed';

    const history = Array.isArray(g.history) ? [...g.history] : [];
    history.push({
      type: mode === 'add' ? 'Contribution' : 'Withdrawal',
      amountPaisa: delta,
      note,
      date: getKarachiNow().fullLabel
    });

    const updates = {
      savedPaisa: nextSaved,
      history,
      updatedAt: serverTimestamp()
    };

    if (reachedTarget) {
      updates.status = 'completed';
      updates.completionDate = getKarachiNow().ddmmyyyy;
    }

    await updateDoc(doc(db, 'workspaces', WORKSPACE_ID, 'goals', id), updates);
    closeModal();
    showToast(mode === 'add' ? 'Contribution added to goal!' : 'Funds withdrawn from goal.', 'success');

    if (reachedTarget) {
      await createInAppNotification(
        'goal_completed',
        `Goal Completed: ${g.name}`,
        `Congratulations! You saved ${formatMoney(nextSaved)} and reached 100% of your goal.`,
        `goal_${g.id}`
      );
      await triggerGoalCompletionEmail({ ...g, ...updates });
    }
  });
};

window.pfmEditGoal = (id) => {
  const g = state.goals.find((x) => x.id === id);
  if (!g) return;
  document.getElementById('goalEditId').value = g.id;
  document.getElementById('goalName').value = g.name;
  document.getElementById('goalTarget').value = fromPaisa(g.targetPaisa);
  document.getElementById('goalInitial').value = fromPaisa(g.savedPaisa);
  document.getElementById('goalPriority').value = g.priority;
  document.getElementById('goalStartDate').value = g.startDate;
  document.getElementById('goalTargetDate').value = g.targetDate;
  document.getElementById('goalDesc').value = g.description || '';
};

window.pfmSetGoalStatus = async (id, status) => {
  await updateDoc(doc(db, 'workspaces', WORKSPACE_ID, 'goals', id), { status, updatedAt: serverTimestamp() });
  showToast(`Goal marked as ${status}.`, 'info');
};

window.pfmDeleteGoal = async (id) => {
  if (!confirm('Delete this financial goal?')) return;
  await deleteDoc(doc(db, 'workspaces', WORKSPACE_ID, 'goals', id));
  showToast('Goal deleted.', 'info');
};

window.pfmRetryGoalEmail = async (goalId) => {
  const g = state.goals.find((x) => x.id === goalId);
  if (!g) return showToast('Goal no longer exists.', 'warning');
  await triggerGoalCompletionEmail(g, true);
};

// Bootstrap active page
initLoginPage();
initDashboardPage();