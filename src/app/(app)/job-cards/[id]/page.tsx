import Link from "next/link";
import { notFound } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { requireRole } from "@/lib/auth";
import { getFirebaseAdminDb } from "@/lib/firebase/admin";
import { normalizeJobCardDocument } from "@/lib/job-cards/migration";
import { normalizeJobVisitDocument, normalizeVehicleCardDocument, printableJobCard } from "@/lib/job-cards/records";
import { JOB_STATUS_OPTIONS } from "@/lib/types";
import { VEHICLE_CHECKLIST_ITEMS } from "@/lib/job-cards/types";
import { calculateJobCardTotal, formatJobDateTime } from "@/lib/job-cards/job-order";
import { formatHumanDate, money } from "@/lib/utils";

export default async function JobCardDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireRole(["MASTER", "USER"]);
  const { id } = await params;
  const db = getFirebaseAdminDb();
  const filters = await searchParams;
  const from = typeof filters?.from === "string" ? filters.from : "";
  const to = typeof filters?.to === "string" ? filters.to : "";
  const statusFilter = typeof filters?.status === "string" ? filters.status : "";
  const vehicleSnapshot = await db.collection("vehicle_cards").doc(id).get();
  if (vehicleSnapshot.exists) {
    const vehicle = normalizeVehicleCardDocument(id, vehicleSnapshot.data() ?? {});
    const visitsSnapshot = await db.collection("jobCardVisits")
      .where("job_card_id", "==", id)
      .orderBy("date", "desc")
      .limit(1000)
      .get();
    const allVisits = visitsSnapshot.docs
      .filter((document) => !document.data().deleted_at)
      .map((document) => {
        const visit = normalizeJobVisitDocument(document.id, document.data());
        return printableJobCard(vehicle, visit);
      });
    const visits = allVisits.filter((visit) => {
      const date = visit.date.slice(0, 10);
      return (!from || date >= from) && (!to || date <= to) && (!statusFilter || visit.status === statusFilter);
    });
    const lifetimeTotal = Number(vehicleSnapshot.data()?.lifetime_billed ?? 0);

    return <main className="job-card-typography mx-auto max-w-6xl space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs uppercase tracking-[0.16em] text-app-muted">Techno Car Service · Vehicle Card</p>
          <h1 className="mt-1 text-3xl font-semibold">{vehicle.vehicle_number || "Temporary vehicle"}</h1>
          <p className="mt-2 text-sm text-app-muted">{vehicle.customer_title} {vehicle.customer_name} · {vehicle.vehicle_model} · {vehicle.kilometers.toLocaleString("en-IN")} km</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href="/job-cards"><Button type="button" variant="ghost">Back to list</Button></Link>
          <Link href={`/job-cards?job=${encodeURIComponent(id)}&visit=new`}><Button type="button">Add new visit</Button></Link>
          <a className="glass inline-flex items-center justify-center rounded-md px-4 py-2 text-sm font-semibold" href={`/api/job-cards/${encodeURIComponent(id)}/history.pdf`} target="_blank" rel="noreferrer">Preview history PDF</a>
          <a className="inline-flex items-center justify-center rounded-md bg-app-primary px-4 py-2 text-sm font-semibold text-black" href={`/api/job-cards/${encodeURIComponent(id)}/history.pdf?download=1`}>Export history PDF</a>
          <a className="rounded-md border border-app-border px-4 py-2 text-sm font-semibold" href={`/api/job-cards/${encodeURIComponent(id)}/history.pdf?download=1&includeForms=1`}>History + visit forms</a>
        </div>
      </header>

      <section className="grid gap-3 sm:grid-cols-3">
        <article className="rounded-xl border border-app-border p-4"><p className="text-sm text-app-muted">Visits</p><p className="mt-1 text-2xl font-semibold">{vehicle.visit_count}</p></article>
        <article className="rounded-xl border border-app-border p-4"><p className="text-sm text-app-muted">Lifetime billed</p><p className="mt-1 text-2xl font-semibold">{money(lifetimeTotal)}</p></article>
        <article className="rounded-xl border border-app-border p-4"><p className="text-sm text-app-muted">Active visits</p><p className="mt-1 text-2xl font-semibold">{vehicle.active_visit_ids.length}</p></article>
      </section>

      <section className="rounded-xl border border-app-border p-4">
        <h2 className="mb-3 font-semibold">Vehicle and current owner</h2>
        <dl className="grid gap-2 text-sm sm:grid-cols-2 lg:grid-cols-4">
          <dt>Registration</dt><dd>{vehicle.vehicle_number || "—"}</dd>
          <dt>Model</dt><dd>{vehicle.vehicle_model || "—"}</dd>
          <dt>Chassis</dt><dd>{vehicle.chassis_number || "—"}</dd>
          <dt>Engine</dt><dd>{vehicle.engine_number || "—"}</dd>
          <dt>Customer</dt><dd>{vehicle.customer_title} {vehicle.customer_name}</dd>
          <dt>Mobile</dt><dd>{vehicle.mobile_number || "—"}</dd>
          <dt>Phone (O)</dt><dd>{vehicle.phone_office || "—"}</dd>
          <dt>Phone (R)</dt><dd>{vehicle.phone_residence || "—"}</dd>
          <dt>Address</dt><dd className="whitespace-pre-line">{vehicle.customer_address || "—"}</dd>
        </dl>
      </section>

      <section className="rounded-xl border border-app-border p-4">
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="font-semibold">Visit history</h2>
          <p className="text-xs text-app-muted">{visits.length} of {allVisits.length} visits</p>
        </div>
        <form className="mb-4 grid gap-2 sm:grid-cols-4" method="get">
          <label className="text-sm">From<Input type="date" name="from" defaultValue={from} /></label>
          <label className="text-sm">To<Input type="date" name="to" defaultValue={to} /></label>
          <label className="text-sm">Status
            <Select name="status" defaultValue={statusFilter}>
              <option value="">All statuses</option>
              {JOB_STATUS_OPTIONS.map((status) => <option key={status} value={status}>{status}</option>)}
            </Select>
          </label>
          <div className="flex items-end gap-2"><Button type="submit">Filter</Button><Link className="rounded-md border border-app-border px-3 py-2 text-sm" href={`/job-cards/${encodeURIComponent(id)}`}>Clear</Link></div>
        </form>
        <ol className="space-y-3">
          {visits.map((visit) => <li key={visit.visit_id ?? visit.job_number} className="rounded-lg border border-app-border/70 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="font-semibold text-red-700">Job Order {visit.job_number}</p>
                <p className="text-xs text-app-muted">{formatHumanDate(visit.date)} · {visit.job_order_time} · {visit.kilometers.toLocaleString("en-IN")} km · {visit.status}</p>
              </div>
              <div className="flex items-center gap-2">
                <p className="font-semibold">{money(calculateJobCardTotal(visit.work_done_items))}</p>
                <Link className="rounded border border-app-border px-2 py-1 text-sm" href={`/job-cards?job=${encodeURIComponent(id)}&editVisit=${encodeURIComponent(visit.visit_id ?? "")}`}>Edit</Link>
                <a className="rounded border border-app-border px-2 py-1 text-sm" href={`/api/visits/${encodeURIComponent(visit.visit_id ?? "")}/pdf`} target="_blank" rel="noreferrer">Preview PDF</a>
                <a className="rounded border border-app-border px-2 py-1 text-sm" href={`/api/visits/${encodeURIComponent(visit.visit_id ?? "")}/pdf?download=1`}>Export PDF</a>
              </div>
            </div>
            {visit.demanded_repairs.length > 0 && <p className="mt-2 text-sm">{visit.demanded_repairs.join(" · ")}</p>}
            {visit.work_done_items.length > 0 && <p className="mt-1 text-xs text-app-muted">{visit.work_done_items.map((item) => `${item.work_done} (${money(item.amount)})`).join(" · ")}</p>}
          </li>)}
          {!visits.length && <li className="p-6 text-center text-sm text-app-muted">No visits match these filters.</li>}
        </ol>
      </section>
    </main>;
  }

  const ref = db.collection("job_cards").doc(id);
  const snapshot = await ref.get();
  if (!snapshot.exists) notFound();
  const raw = snapshot.data() as Record<string, unknown>;
  const job = normalizeJobCardDocument(id, raw);
  if (job.deleted_at || job.vehicle_card_archive_id) notFound();
  const visitsSnapshot = await ref.collection("visits").orderBy("archived_at", "desc").get();
  const visits = visitsSnapshot.docs.map((visit) => {
    const data = visit.data();
    return {
      ...normalizeJobCardDocument(id, data),
      archived_at: String(data.archived_at ?? ""),
      visit_number: Number(data.visit_number ?? 1),
    };
  });
  const total = calculateJobCardTotal(job.work_done_items);

  return <main className="job-card-typography mx-auto max-w-5xl space-y-5">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <p className="text-xs uppercase tracking-[0.16em] text-app-muted">Techno Car Service · Job Card</p>
        <h1 className="mt-1 text-3xl font-semibold">Job Order <span className="text-red-700">{job.job_number || "—"}</span></h1>
        <p className="mt-2 text-sm text-app-muted">Vehicle card · Visit {job.visit_count ?? visits.length + 1} · {job.status} · {formatHumanDate(job.date)} · {job.job_order_time}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Link href="/job-cards"><Button type="button" variant="ghost">Back to list</Button></Link>
        <Link href={`/job-cards?job=${encodeURIComponent(job.id)}`}><Button type="button" variant="ghost">Edit</Button></Link>
        {(job.status === "Delivered" || job.status === "Cancelled") && <Link href={`/job-cards?job=${encodeURIComponent(job.id)}&visit=new`}><Button type="button">Start next visit</Button></Link>}
        <a className="glass inline-flex items-center justify-center rounded-md px-4 py-2 text-sm font-semibold" href={`/api/job-cards/${encodeURIComponent(job.id)}/pdf`} target="_blank" rel="noreferrer">
          Preview PDF
        </a>
        <a className="inline-flex items-center justify-center rounded-md bg-app-primary px-4 py-2 text-sm font-semibold text-black" href={`/api/job-cards/${encodeURIComponent(job.id)}/pdf?download=1`}>
          Export PDF
        </a>
      </div>
    </header>

    {visits.length > 0 && <section className="rounded-xl border border-app-border p-4">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-semibold">Previous visits</h2>
        <p className="text-xs text-app-muted">{visits.length} completed visit{visits.length === 1 ? "" : "s"} on this vehicle card</p>
      </div>
      <ol className="space-y-3">
        {visits.map((visit) => <li key={`${visit.date}-${visit.visit_number}`} className="rounded-lg border border-app-border/70 p-3">
          <div className="flex flex-wrap justify-between gap-2">
            <div>
              <p className="font-medium">Visit {visit.visit_number} · {visit.status}</p>
              <p className="text-xs text-app-muted">{formatHumanDate(visit.date)} · {visit.job_order_time} · {visit.kilometers.toLocaleString("en-IN")} km</p>
            </div>
            <p className="text-sm font-semibold">{money(calculateJobCardTotal(visit.work_done_items))}</p>
          </div>
          {visit.demanded_repairs.length > 0 && <p className="mt-2 text-sm">{visit.demanded_repairs.join(" · ")}</p>}
          {visit.work_done_items.length > 0 && <p className="mt-1 text-xs text-app-muted">{visit.work_done_items.map((item) => item.work_done).filter(Boolean).join(" · ")}</p>}
        </li>)}
      </ol>
    </section>}

    <section className="grid gap-4 md:grid-cols-2">
      <article className="rounded-xl border border-app-border p-4">
        <h2 className="mb-3 font-semibold">Customer</h2>
        <p>{job.customer_title} {job.customer_name}</p>
        <p className="whitespace-pre-line text-sm text-app-muted">{job.customer_address || "—"}</p>
        <dl className="mt-3 grid grid-cols-2 gap-2 text-sm">
          <dt>Mobile</dt><dd>{job.mobile_number || "—"}</dd>
          <dt>Phone (O)</dt><dd>{job.phone_office || "—"}</dd>
          <dt>Phone (R)</dt><dd>{job.phone_residence || "—"}</dd>
        </dl>
      </article>
      <article className="rounded-xl border border-app-border p-4">
        <h2 className="mb-3 font-semibold">Vehicle</h2>
        <dl className="grid grid-cols-2 gap-2 text-sm">
          <dt>Model</dt><dd>{job.vehicle_model || "—"}</dd>
          <dt>Registration</dt><dd>{job.vehicle_number || "—"}</dd>
          <dt>Chassis</dt><dd>{job.chassis_number || "—"}</dd>
          <dt>Engine</dt><dd>{job.engine_number || "—"}</dd>
          <dt>Kilometers</dt><dd>{job.kilometers.toLocaleString("en-IN")}</dd>
        </dl>
      </article>
    </section>

    <section className="grid gap-4 lg:grid-cols-2">
      <article className="rounded-xl border border-app-border p-4">
        <h2 className="mb-3 font-semibold">Demanded Repairs</h2>
        {job.demanded_repairs.length
          ? <ol className="list-inside list-decimal space-y-1">{job.demanded_repairs.map((repair, index) => <li key={index}>{repair}</li>)}</ol>
          : <p className="text-sm text-app-muted">No repair lines recorded.</p>}
      </article>
      <article className="space-y-3 rounded-xl border border-app-border p-4">
        <h2 className="font-semibold">Delivery Details</h2>
        <dl className="grid grid-cols-2 gap-2 text-sm">
          <dt>Dealer</dt><dd>{job.dealer_name || "—"}</dd>
          <dt>Dealer Date</dt><dd>{job.dealer_date || "—"}</dd>
          <dt>Fuel</dt><dd>{job.fuel_level}</dd>
          <dt>Frontman</dt><dd>{job.frontman_name || "—"}</dd>
        </dl>
        <ul className="grid gap-2 sm:grid-cols-2">
          {VEHICLE_CHECKLIST_ITEMS.map(([key, label]) => {
            const detail = job.vehicle_checklist_details[key];
            return <li key={key} className="rounded border border-app-border px-2 py-1 text-sm">
              <span>{job.vehicle_checklist[key] ? "☑" : "☐"} {label}</span>
              {(detail?.quantity || detail?.note) && <span className="block text-xs text-app-muted">{[detail.quantity, detail.note].filter(Boolean).join(" · ")}</span>}
            </li>;
          })}
        </ul>
        <p className="whitespace-pre-line text-sm"><b>Shortage / Damage:</b> {job.shortage_damage_notes || "—"}</p>
      </article>
    </section>

    <section className="grid gap-4 md:grid-cols-2">
      <article className="rounded-xl border border-app-border p-4">
        <h2 className="mb-3 font-semibold">Delivery</h2>
        <dl className="grid grid-cols-2 gap-2 text-sm">
          <dt>Promised</dt><dd>{formatJobDateTime(job.promised_delivery_at) || "—"}</dd>
          <dt>Actual</dt><dd>{formatJobDateTime(job.actual_delivery_at) || "—"}</dd>
        </dl>
      </article>
      <article className="rounded-xl border border-app-border p-4">
        <h2 className="mb-3 font-semibold">Additional Work Required / Work Done</h2>
        <table className="w-full text-sm">
          <thead><tr className="border-b border-app-border text-left"><th className="py-1">Work Done</th><th className="py-1 text-right">Amount (INR)</th></tr></thead>
          <tbody>{job.work_done_items.map((item, index) => <tr key={index} className="border-b border-app-border/60">
            <td className="py-1">{item.work_done}</td><td className="py-1 text-right">{money(item.amount)}</td>
          </tr>)}</tbody>
          <tfoot><tr><th className="pt-2 text-left">Total</th><th className="pt-2 text-right">{money(total)}</th></tr></tfoot>
        </table>
      </article>
    </section>
  </main>;
}
