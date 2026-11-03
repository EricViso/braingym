// Internal company dashboard (/company.html): the monthly programme schedule,
// revenue, programme costing and vendor payments, in one place.
//
// Two record kinds, both kept by storage.js like everything else:
//   - programmes: one scheduled session or engagement, carrying its own
//     revenue (what the client pays) and cost lines (what WIP pays out, each
//     to a vendor, with its own due date and paid status)
//   - entries: income or expenses that belong to no programme (a grant,
//     rent, software, a facilitator retainer)
// Approved WIP Harmoni Circles are read straight from the events list, so
// they show in the schedule and their collected ticket sales count as revenue
// without anyone keying them in twice.
//
// Amounts are RM. Dates are plain YYYY-MM-DD (Malaysian calendar days), so a
// programme's month is just the first seven characters of its date.

const crypto = require("crypto");

const CURRENCY = "RM";
const TZ = "Asia/Kuala_Lumpur";

const SEGMENTS = {
  corporate: "Corporate",
  community: "Community",
  school: "School / university",
  government: "Government / NGO",
  event: "Festival / event",
  other: "Other",
};

const PROGRAMME_STATUSES = {
  planned: "Planned",
  confirmed: "Confirmed",
  completed: "Completed",
  cancelled: "Cancelled",
};

// What the client side owes: quoted (not yet agreed), invoiced, paid.
const REVENUE_STATUSES = { quoted: "Quoted", invoiced: "Invoiced", paid: "Paid" };

const COST_CATEGORIES = {
  facilitator: "Facilitator fee",
  materials: "Art materials",
  venue: "Venue",
  fnb: "Food & drinks",
  transport: "Transport",
  equipment: "Equipment",
  marketing: "Marketing & print",
  admin: "Admin & software",
  rent: "Rent & utilities",
  staff: "Staff & payroll",
  other: "Other",
};

const INCOME_CATEGORIES = {
  grant: "Grant",
  sponsorship: "Sponsorship",
  donation: "Donation",
  membership: "Membership",
  merchandise: "Merchandise",
  other: "Other income",
};

// ---------- validation ----------

const round2 = (n) => Math.round(n * 100) / 100;

function text(v, field, max, required = false) {
  if (v === undefined || v === null) v = "";
  if (typeof v !== "string") throw new Error(`${field} must be text`);
  const s = v.trim();
  if (required && !s) throw new Error(`${field} is required`);
  if (s.length > max) throw new Error(`${field} is too long (max ${max})`);
  return s;
}

function amount(v, field) {
  if (v === undefined || v === null || v === "") return 0;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0 || n > 100_000_000) throw new Error(`${field} must be an amount in ${CURRENCY}`);
  return round2(n);
}

function day(v, field, required = false) {
  if (v === undefined || v === null || v === "") {
    if (required) throw new Error(`${field} is required`);
    return null;
  }
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(v + "T00:00:00Z"))) {
    throw new Error(`${field} must be a date`);
  }
  return v;
}

function time(v, field) {
  if (v === undefined || v === null || v === "") return "";
  if (typeof v !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(v)) throw new Error(`${field} must be a time like 14:30`);
  return v;
}

function oneOf(v, options, field, fallback) {
  if ((v === undefined || v === null || v === "") && fallback !== undefined) return fallback;
  if (!Object.prototype.hasOwnProperty.call(options, v)) throw new Error(`Pick a ${field}`);
  return v;
}

// A cost line, as sent by the page. Ids are kept so "mark paid" can find it.
function costLine(c, i) {
  if (!c || typeof c !== "object") throw new Error(`Cost line ${i + 1} is empty`);
  const label = `Cost line ${i + 1}`;
  const paid = c.status === "paid";
  return {
    id: typeof c.id === "string" && /^[\w-]{1,40}$/.test(c.id) ? c.id : crypto.randomUUID(),
    category: oneOf(c.category, COST_CATEGORIES, `${label} category`, "other"),
    description: text(c.description, `${label} description`, 200),
    vendor: text(c.vendor, `${label} vendor`, 120),
    amount: amount(c.amount, `${label} amount`),
    dueDate: day(c.dueDate, `${label} due date`),
    status: paid ? "paid" : "unpaid",
    paidAt: paid ? day(c.paidAt, `${label} paid date`) || today() : null,
    reference: text(c.reference, `${label} reference`, 120),
  };
}

function buildProgramme(b) {
  const costs = b.costs === undefined || b.costs === null ? [] : b.costs;
  if (!Array.isArray(costs)) throw new Error("Costs must be a list");
  if (costs.length > 60) throw new Error("Up to 60 cost lines per programme");
  const r = b.revenue && typeof b.revenue === "object" ? b.revenue : {};
  const revenueStatus = oneOf(r.status, REVENUE_STATUSES, "revenue status", "quoted");
  const pax = b.pax === undefined || b.pax === null || b.pax === "" ? null : Number(b.pax);
  if (pax !== null && (!Number.isInteger(pax) || pax < 0 || pax > 100000)) throw new Error("Participants must be a whole number");
  return {
    title: text(b.title, "Programme title", 160, true),
    programme: text(b.programme, "Programme", 80),
    segment: oneOf(b.segment, SEGMENTS, "segment", "other"),
    client: text(b.client, "Client", 160),
    date: day(b.date, "Date", true),
    startTime: time(b.startTime, "Start time"),
    endTime: time(b.endTime, "End time"),
    venue: text(b.venue, "Venue", 200),
    facilitator: text(b.facilitator, "Facilitator", 160),
    pax,
    status: oneOf(b.status, PROGRAMME_STATUSES, "status", "planned"),
    notes: text(b.notes, "Notes", 2000),
    revenue: {
      amount: amount(r.amount, "Revenue"),
      invoiceNo: text(r.invoiceNo, "Invoice number", 60),
      status: revenueStatus,
      paidAt: revenueStatus === "paid" ? day(r.paidAt, "Payment received date") || today() : null,
    },
    costs: costs.map(costLine),
  };
}

function buildEntry(b) {
  const kind = b.kind === "income" ? "income" : b.kind === "expense" ? "expense" : null;
  if (!kind) throw new Error("Pick income or expense");
  const paid = b.status === "paid";
  return {
    kind,
    date: day(b.date, "Date", true),
    category: oneOf(b.category, kind === "income" ? INCOME_CATEGORIES : COST_CATEGORIES, "category", "other"),
    party: text(b.party, kind === "income" ? "From" : "Vendor", 120, kind === "expense"),
    description: text(b.description, "Description", 200, true),
    amount: amount(b.amount, "Amount"),
    dueDate: day(b.dueDate, "Due date"),
    status: paid ? "paid" : "pending",
    paidAt: paid ? day(b.paidAt, "Paid date") || today() : null,
    reference: text(b.reference, "Reference", 120),
  };
}

// ---------- reading ----------

function today() {
  // en-CA formats as YYYY-MM-DD.
  return new Date().toLocaleDateString("en-CA", { timeZone: TZ });
}

const localDay = (iso) => new Date(iso).toLocaleDateString("en-CA", { timeZone: TZ });
const localTime = (iso) =>
  new Date(iso).toLocaleTimeString("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hour12: false });

// An approved or completed Harmoni Circle, shaped like a programme. Revenue
// is ticket money from RSVPs the team has marked paid; the host's costs and
// the facilitator share are settled outside this dashboard, so they're shown
// for reference but not counted as WIP costs.
function circleAsProgramme(ev) {
  const d = ev.data || {};
  const going = (Array.isArray(d.rsvps) ? d.rsvps : []).filter((r) => r.status === "going" && !r.waitlisted);
  const seats = going.reduce((s, r) => s + (Number(r.pax) || 0), 0);
  const paidSeats = going.filter((r) => r.paymentStatus === "paid").reduce((s, r) => s + (Number(r.pax) || 0), 0);
  const price = Number(d.ticketPrice) || 0;
  const collected = round2(paidSeats * price);
  const expected = round2(seats * price);
  const past = new Date(d.dateTime) < new Date();
  return {
    id: "circle:" + ev.id,
    source: "circle",
    readOnly: true,
    title: d.title || "Harmoni Circle",
    programme: "WIP Harmoni Circle",
    segment: "community",
    client: "Members (Harmoni Circle)",
    date: localDay(d.dateTime),
    startTime: localTime(d.dateTime),
    endTime: "",
    venue: d.venueMode === "online" ? "Online" : d.venueName || "",
    facilitator: d.contactName || (d.createdBy && d.createdBy.name) || "",
    pax: seats,
    status: ev.status === "completed" || past ? "completed" : "confirmed",
    notes: "",
    revenue: {
      // Booked seats are the revenue; paid seats are what's been collected.
      amount: expected,
      collected,
      invoiceNo: "",
      status: expected > 0 && collected >= expected ? "paid" : "invoiced",
      paidAt: null,
      note: price ? `${paidSeats} of ${seats} seat${seats === 1 ? "" : "s"} paid × ${CURRENCY} ${price}` : "Free Circle",
    },
    costs: [],
    circle: {
      ticketPrice: price,
      seats,
      paidSeats,
      hostCosts: (d.financials && d.financials.totalCost) || 0,
      facilitatorShare: (d.financials && d.financials.facilitatorShare) ?? null,
    },
  };
}

const live = (r) => r && !r.deleted;
const inYear = (date, year) => typeof date === "string" && date.startsWith(String(year));

// Revenue a programme contributes. Cancelled programmes only count money that
// actually came in (a cancellation fee); quotes count as pipeline, not revenue.
function programmeRevenue(p) {
  const r = p.revenue || {};
  if (p.status === "cancelled" && r.status !== "paid") return { booked: 0, collected: 0, pipeline: 0 };
  const amt = Number(r.amount) || 0;
  if (r.status === "quoted") return { booked: 0, collected: 0, pipeline: amt };
  // `collected` is only set on Harmoni Circles, which get paid seat by seat.
  return { booked: amt, collected: r.status === "paid" ? amt : Number(r.collected) || 0, pipeline: 0 };
}

const costTotal = (p) => round2((p.costs || []).reduce((s, c) => s + (Number(c.amount) || 0), 0));

// Every payment WIP owes or has made to someone: programme cost lines and
// expense entries, flattened into one list for the vendor payments table.
function vendorPayments(programmes, entries, now = today()) {
  const out = [];
  for (const p of programmes) {
    for (const c of p.costs || []) {
      out.push({
        source: "programme",
        id: p.id,
        costId: c.id,
        vendor: c.vendor || "(no vendor)",
        description: c.description || COST_CATEGORIES[c.category] || "Cost",
        category: c.category,
        programme: p.title,
        date: p.date,
        dueDate: c.dueDate || p.date,
        amount: Number(c.amount) || 0,
        status: c.status === "paid" ? "paid" : "unpaid",
        paidAt: c.paidAt || null,
        reference: c.reference || "",
      });
    }
  }
  for (const e of entries) {
    if (e.kind !== "expense") continue;
    out.push({
      source: "entry",
      id: e.id,
      costId: null,
      vendor: e.party || "(no vendor)",
      description: e.description,
      category: e.category,
      programme: null,
      date: e.date,
      dueDate: e.dueDate || e.date,
      amount: Number(e.amount) || 0,
      status: e.status === "paid" ? "paid" : "unpaid",
      paidAt: e.paidAt || null,
      reference: e.reference || "",
    });
  }
  for (const v of out) v.overdue = v.status === "unpaid" && Boolean(v.dueDate) && v.dueDate < now;
  return out.sort((a, b) => String(a.dueDate).localeCompare(String(b.dueDate)));
}

// Month-by-month totals for one year. Each month index 0-11.
function summarise(programmes, entries, year) {
  const months = Array.from({ length: 12 }, (_, i) => ({
    month: `${year}-${String(i + 1).padStart(2, "0")}`,
    programmes: 0,
    revenue: 0,
    collected: 0,
    pipeline: 0,
    otherIncome: 0,
    programmeCosts: 0,
    overheads: 0,
    costs: 0,
    profit: 0,
  }));
  const monthOf = (date) => (inYear(date, year) ? Number(date.slice(5, 7)) - 1 : -1);

  for (const p of programmes) {
    const m = monthOf(p.date);
    if (m < 0) continue;
    const r = programmeRevenue(p);
    if (p.status !== "cancelled") months[m].programmes += 1;
    months[m].revenue += r.booked;
    months[m].collected += r.collected;
    months[m].pipeline += r.pipeline;
    months[m].programmeCosts += costTotal(p);
  }
  for (const e of entries) {
    const m = monthOf(e.date);
    if (m < 0) continue;
    const amt = Number(e.amount) || 0;
    if (e.kind === "income") {
      months[m].otherIncome += amt;
      months[m].revenue += amt;
      if (e.status === "paid") months[m].collected += amt;
    } else {
      months[m].overheads += amt;
    }
  }
  for (const m of months) {
    m.costs = m.programmeCosts + m.overheads;
    m.profit = m.revenue - m.costs;
    for (const k of Object.keys(m)) if (typeof m[k] === "number") m[k] = round2(m[k]);
  }
  const total = months.reduce(
    (t, m) => {
      for (const k of Object.keys(t)) t[k] = round2(t[k] + m[k]);
      return t;
    },
    { programmes: 0, revenue: 0, collected: 0, pipeline: 0, otherIncome: 0, programmeCosts: 0, overheads: 0, costs: 0, profit: 0 }
  );
  return { months, total };
}

// ---------- routes ----------

function mount(app, { storage, requireStaff }) {
  const canEdit = requireStaff("manager");

  async function guardWrite(res, name) {
    if (!storage.ready) {
      res.status(500).json({ error: storage.reason });
      return false;
    }
    const notWritable = await storage.writableCompany(name);
    if (notWritable) {
      res.status(500).json({ error: notWritable });
      return false;
    }
    return true;
  }

  const stamp = (req) => ({ at: new Date().toISOString(), by: req.staff.email || "team password" });

  // Everything the dashboard shows for one year. Small enough (a few hundred
  // records a year) to send whole and let the page filter by month.
  app.get("/api/company/overview", requireStaff(), async (req, res) => {
    try {
      const year = /^\d{4}$/.test(req.query.year || "") ? Number(req.query.year) : Number(today().slice(0, 4));
      const [programmes, entries, events] = await Promise.all([
        storage.loadProgrammes(),
        storage.loadEntries(),
        storage.loadEvents(),
      ]);
      const circles = events
        .filter((ev) => (ev.status === "approved" || ev.status === "completed") && ev.data && ev.data.dateTime)
        .map(circleAsProgramme);
      const own = programmes.filter(live).map((p) => ({ ...p, source: "programme" }));
      const allProgrammes = [...own, ...circles];
      const liveEntries = entries.filter(live);

      const yearProgrammes = allProgrammes.filter((p) => inYear(p.date, year));
      const yearEntries = liveEntries.filter((e) => inYear(e.date, year));
      const payments = vendorPayments(own, liveEntries);

      res.json({
        year,
        today: today(),
        summary: summarise(yearProgrammes, yearEntries, year),
        programmes: yearProgrammes.sort((a, b) => (a.date + a.startTime).localeCompare(b.date + b.startTime)),
        entries: yearEntries.sort((a, b) => a.date.localeCompare(b.date)),
        // Payables from every year: an unpaid bill from December still
        // matters in January.
        payments: payments.filter((v) => inYear(v.dueDate, year) || v.status === "unpaid"),
        staff: req.staff,
        canEdit: ["manager", "admin"].includes(req.staff.role),
        options: {
          currency: CURRENCY,
          segments: SEGMENTS,
          statuses: PROGRAMME_STATUSES,
          revenueStatuses: REVENUE_STATUSES,
          costCategories: COST_CATEGORIES,
          incomeCategories: INCOME_CATEGORIES,
        },
      });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  app.post("/api/company/programmes", canEdit, async (req, res) => {
    if (!(await guardWrite(res, "programmes"))) return;
    try {
      const s = stamp(req);
      const record = { id: crypto.randomUUID(), ...buildProgramme(req.body || {}), createdAt: s.at, createdBy: s.by };
      await storage.appendProgramme(record);
      res.json({ ok: true, id: record.id });
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });

  app.put("/api/company/programmes/:id", canEdit, async (req, res) => {
    if (!(await guardWrite(res, "programmes"))) return;
    try {
      const all = await storage.loadProgrammes();
      const index = all.findIndex((p) => p.id === req.params.id && live(p));
      if (index < 0) return res.status(404).json({ error: "Programme not found" });
      const s = stamp(req);
      const old = all[index];
      const record = { id: old.id, ...buildProgramme(req.body || {}), createdAt: old.createdAt, createdBy: old.createdBy, updatedAt: s.at, updatedBy: s.by };
      await storage.updateProgramme(index, record);
      res.json({ ok: true });
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });

  // Soft delete: the record stays in storage (lists are append/update only)
  // but drops out of every view and total.
  app.delete("/api/company/programmes/:id", canEdit, async (req, res) => {
    if (!(await guardWrite(res, "programmes"))) return;
    try {
      const all = await storage.loadProgrammes();
      const index = all.findIndex((p) => p.id === req.params.id && live(p));
      if (index < 0) return res.status(404).json({ error: "Programme not found" });
      const s = stamp(req);
      await storage.updateProgramme(index, { ...all[index], deleted: true, deletedAt: s.at, deletedBy: s.by });
      res.json({ ok: true });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  app.post("/api/company/entries", canEdit, async (req, res) => {
    if (!(await guardWrite(res, "entries"))) return;
    try {
      const s = stamp(req);
      const record = { id: crypto.randomUUID(), ...buildEntry(req.body || {}), createdAt: s.at, createdBy: s.by };
      await storage.appendEntry(record);
      res.json({ ok: true, id: record.id });
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });

  app.put("/api/company/entries/:id", canEdit, async (req, res) => {
    if (!(await guardWrite(res, "entries"))) return;
    try {
      const all = await storage.loadEntries();
      const index = all.findIndex((x) => x.id === req.params.id && live(x));
      if (index < 0) return res.status(404).json({ error: "Entry not found" });
      const s = stamp(req);
      const old = all[index];
      const record = { id: old.id, ...buildEntry(req.body || {}), createdAt: old.createdAt, createdBy: old.createdBy, updatedAt: s.at, updatedBy: s.by };
      await storage.updateEntry(index, record);
      res.json({ ok: true });
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });

  app.delete("/api/company/entries/:id", canEdit, async (req, res) => {
    if (!(await guardWrite(res, "entries"))) return;
    try {
      const all = await storage.loadEntries();
      const index = all.findIndex((x) => x.id === req.params.id && live(x));
      if (index < 0) return res.status(404).json({ error: "Entry not found" });
      const s = stamp(req);
      await storage.updateEntry(index, { ...all[index], deleted: true, deletedAt: s.at, deletedBy: s.by });
      res.json({ ok: true });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  // One-click "mark paid" from the vendor payments table:
  // { source: "programme" | "entry", id, costId?, paid: boolean }.
  app.post("/api/company/payments/mark", canEdit, async (req, res) => {
    const b = req.body || {};
    const name = b.source === "entry" ? "entries" : "programmes";
    if (!(await guardWrite(res, name))) return;
    try {
      const paid = b.paid === true;
      const s = stamp(req);
      const paidAt = paid ? day(b.paidAt, "Paid date") || today() : null;
      if (b.source === "entry") {
        const all = await storage.loadEntries();
        const index = all.findIndex((x) => x.id === b.id && live(x) && x.kind === "expense");
        if (index < 0) return res.status(404).json({ error: "Payment not found" });
        await storage.updateEntry(index, { ...all[index], status: paid ? "paid" : "pending", paidAt, updatedAt: s.at, updatedBy: s.by });
      } else {
        const all = await storage.loadProgrammes();
        const index = all.findIndex((p) => p.id === b.id && live(p));
        const cost = index < 0 ? null : (all[index].costs || []).find((c) => c.id === b.costId);
        if (!cost) return res.status(404).json({ error: "Payment not found" });
        cost.status = paid ? "paid" : "unpaid";
        cost.paidAt = paidAt;
        await storage.updateProgramme(index, { ...all[index], updatedAt: s.at, updatedBy: s.by });
      }
      res.json({ ok: true });
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });
}

module.exports = { mount, summarise, vendorPayments, programmeRevenue, buildProgramme, buildEntry };
