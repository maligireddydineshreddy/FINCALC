#!/usr/bin/env node
// Interest calculator tests — run with: node test.js
// Tests the spec rules: 30/360 day count with capping, FLOOR(amount/100)×rate,
// simple / compound yearly / no interest, and the outstanding-balance repayment method.

let passed = 0, failed = 0;

function assert(label, actual, expected, tolerance = 0.005) {
  const ok = Math.abs(actual - expected) <= tolerance;
  if (ok) {
    console.log(`  ✓ ${label}`);
    passed++;
  } else {
    console.log(`  ✗ ${label}: expected ${expected}, got ${actual}`);
    failed++;
  }
}

// ── Core helpers ────────────────────────────────────────────
const hundreds = A => Math.floor(Math.round(A * 100) / 10000);

// 30/360 day count: cap both day-of-month values at 30
function days360(y1, m1, d1, y2, m2, d2) {
  return (y2 - y1) * 360
       + (m2 - m1) * 30
       + Math.min(d2, 30) - Math.min(d1, 30);
}

function simpleInterest(amount, totalDays, rate) {
  return hundreds(amount) * rate * totalDays / 30;
}

function compoundInterest(amount, totalDays, rate) {
  const full = Math.floor(totalDays / 360), rem = totalDays - full * 360;
  let running = amount, totalI = 0;
  for (let yr = 1; yr <= full; yr++) {
    const yI = hundreds(running) * rate * 12;
    totalI += yI; running += yI;
  }
  if (rem > 0) totalI += hundreds(running) * rate * rem / 30;
  return totalI;
}

// Outstanding-balance net calculation
function netOutstanding(P, rate, type, loanDate, calcDate, repayments) {
  const [ly, lm, ld] = loanDate.split('-').map(Number);
  const [cy, cm, cd] = calcDate.split('-').map(Number);
  const totalDays = days360(ly, lm, ld, cy, cm, cd);
  if (totalDays <= 0) return null;

  function entryI(amount, days) {
    if (days <= 0 || type === 'none') return 0;
    return type === 'simple' ? simpleInterest(amount, days, rate) : compoundInterest(amount, days, rate);
  }

  const principalInterest = entryI(P, totalDays);
  let totalRepaid = 0, totalRepaidInterest = 0;

  repayments.forEach(rep => {
    const [ry, rm, rd] = rep.date.split('-').map(Number);
    // Default: interest from repayment date to calc date
    let fromY = ry, fromM = rm, fromD = rd;

    // Predates loan start → use loan start as effective date
    if (days360(ry, rm, rd, ly, lm, ld) > 0) { fromY = ly; fromM = lm; fromD = ld; }

    // After calc date → zero interest
    if (days360(cy, cm, cd, ry, rm, rd) > 0) {
      totalRepaid += rep.amount;
      return;
    }

    const repDays = days360(fromY, fromM, fromD, cy, cm, cd);
    totalRepaid += rep.amount;
    totalRepaidInterest += entryI(rep.amount, repDays);
  });

  return (P + principalInterest) - (totalRepaid + totalRepaidInterest);
}

// ── 1. Day count ─────────────────────────────────────────────
console.log('\n1. Day count (30/360 with capping)');
assert('1 Jan to 1 Feb = 30 days',   days360(2025,1,1, 2025,2,1),   30);
assert('1 Jan to 1 Jul = 180 days',  days360(2025,1,1, 2025,7,1),   180);
assert('1 Jan to 1 Jan+1yr = 360',   days360(2025,1,1, 2026,1,1),   360);
assert('28 Feb to 26 Nov = 268 days',days360(2025,2,28, 2025,11,26), 268);
// Day-30 capping: 31 Jan to 1 Feb should be 1 day (min(1,30)-min(31,30) = 1-30 = -29, +30 borrow → 1)
assert('31 Jan to 1 Feb = 1 day',    days360(2025,1,31, 2025,2,1),   1);
// 31st treated as 30th: 31 Jan to 31 Jan+1yr
assert('31 Jan to 31 Jan+1yr = 360', days360(2025,1,31, 2026,1,31), 360);

// ── 2. Simple interest ───────────────────────────────────────
console.log('\n2. Simple interest');
assert('₹1,00,000 × 2%/mo × 12 mo = ₹24,000', simpleInterest(100000, 360, 2), 24000);
assert('₹30,000 × 2%/mo × 6 mo = ₹3,600',      simpleInterest(30000, 180, 2), 3600);
assert('₹99 (< 100) earns ₹0',                  simpleInterest(99, 360, 2), 0);
assert('₹199 earns same as ₹100 (1 hundred)',    simpleInterest(199, 360, 2), simpleInterest(100, 360, 2));

// ── 3. Compound interest ─────────────────────────────────────
console.log('\n3. Compound interest (360-day periods)');
// Year 1: floor(100000/100)*2*12 = 24000; Year 2: floor(124000/100)*2*12 = 29760
assert('₹1,00,000 compound 2 yrs = ₹53,760', compoundInterest(100000, 720, 2), 53760);
// First year only
assert('₹1,00,000 compound 1 yr = ₹24,000',  compoundInterest(100000, 360, 2), 24000);
// Partial: 180 days after 1 year
// After yr1: 124000; 180 days = 6 months: floor(124000/100)*2*6 = 1240*12 = 14880
assert('₹1,00,000 compound 1.5 yrs = ₹38,880', compoundInterest(100000, 540, 2), 38880);

// ── 4. Spec acceptance check ─────────────────────────────────
console.log('\n4. Spec acceptance check');
// ₹1,00,000 simple @ 2%/mo, loan 1 Jan 2025, repayment ₹30,000 on 1 Jul 2025, calc 1 Jan 2026
const net = netOutstanding(100000, 2, 'simple', '2025-1-1', '2026-1-1',
  [{ date: '2025-7-1', amount: 30000 }]);
assert('Net outstanding = ₹90,400', net, 90400);

// Verify component breakdown
const pI = simpleInterest(100000, 360, 2);
assert('  Principal interest = ₹24,000', pI, 24000);
const rI = simpleInterest(30000, 180, 2);
assert('  Repayment interest credit = ₹3,600', rI, 3600);
assert('  Net = (1,00,000+24,000) − (30,000+3,600) = ₹90,400',
  (100000 + pI) - (30000 + rI), 90400);

// ── 5. Edge cases ─────────────────────────────────────────────
console.log('\n5. Edge cases');
// No repayments: net = P + interest
const noRep = netOutstanding(100000, 2, 'simple', '2025-1-1', '2026-1-1', []);
assert('No repayments: net = ₹1,24,000', noRep, 124000);

// Repayment predates loan: use loan start → same as paying at start
const preDateRep = netOutstanding(100000, 2, 'simple', '2025-1-1', '2026-1-1',
  [{ date: '2024-6-1', amount: 10000 }]);
// Effective from loan start → 360 days: floor(10000/100)*2*360/30 = 100*2*12 = 2400
const preDateExpected = (100000 + 24000) - (10000 + 2400);
assert('Pre-date repayment uses loan start: ₹1,11,600', preDateRep, preDateExpected);

// Repayment after calc date: included with zero interest
const postDateRep = netOutstanding(100000, 2, 'simple', '2025-1-1', '2026-1-1',
  [{ date: '2026-6-1', amount: 10000 }]);
// 10000 deducted with zero interest
const postDateExpected = (100000 + 24000) - (10000 + 0);
assert('Post-date repayment: zero interest credit', postDateRep, postDateExpected);

// No interest type
const noInterest = netOutstanding(100000, 2, 'none', '2025-1-1', '2026-1-1',
  [{ date: '2025-7-1', amount: 30000 }]);
assert('No interest type: net = ₹70,000', noInterest, 70000);

// Overpaid
const overpaid = netOutstanding(100000, 2, 'simple', '2025-1-1', '2026-1-1',
  [{ date: '2025-1-1', amount: 200000 }]);
assert('Overpaid: negative net outstanding', overpaid < 0, true, 0);

// ── 6. FLOOR rule ────────────────────────────────────────────
console.log('\n6. FLOOR rule (whole hundreds only)');
assert('₹100 earns interest',   hundreds(100), 1);
assert('₹199 = 1 hundred',      hundreds(199), 1);
assert('₹200 = 2 hundreds',     hundreds(200), 2);
assert('₹99 = 0 hundreds',      hundreds(99), 0);
// Float guard: ₹100.0000001 should still floor to 1 (round to paise first)
assert('Float guard: ₹100 + tiny noise = 1 hundred', hundreds(100 + 1e-10), 1);

// ── Summary ──────────────────────────────────────────────────
console.log(`\n${'─'.repeat(40)}`);
console.log(`Passed: ${passed}  Failed: ${failed}`);
if (failed > 0) process.exit(1);
