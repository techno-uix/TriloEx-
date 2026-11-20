"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { JobCardSuggestInput } from "@/components/job-cards/job-card-suggest-input";
import { JOB_STATUS_OPTIONS } from "@/lib/types";
import { calculateJobCardTotal, jobDateTimeInputValue } from "@/lib/job-cards/job-order";
import { jobCardSchema } from "@/lib/job-cards/validation";
import {
  VEHICLE_CHECKLIST_ITEMS,
  type FuelLevel,
  type JobCard,
  type JobCardFormValues,
  type VehicleCard,
  type VehicleChecklistKey,
} from "@/lib/job-cards/types";
import { formatHumanDate, money } from "@/lib/utils";
import { normalizeVehicleRegistration } from "@/lib/transaction-config";
import { deriveServiceDueHint, normalizeRegistrationKey } from "@/lib/job-cards/visit-domain";

function indiaToday() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function nowTime() {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date());
}

function blankDraft(frontmanName = ""): JobCardFormValues {
  return {
    date: indiaToday(),
    job_order_time: nowTime(),
    customer_title: "Mr.",
    customer_name: "",
    customer_address: "",
    phone_number: "",
    phone_office: "",
    phone_residence: "",
    mobile_number: "",
    vehicle_model: "",
    vehicle_number: "",
    vehicle_brand: "",
    vehicle_type: "",
    chassis_number: "",
    engine_number: "",
    kilometers: 0,
    demanded_repairs: [],
    complaint_description: "",
    dealer_name: "",
    dealer_date: "",
    delivery_date: "",
    fuel_level: "E",
    vehicle_checklist: Object.fromEntries(VEHICLE_CHECKLIST_ITEMS.map(([key]) => [key, false])) as JobCardFormValues["vehicle_checklist"],
    vehicle_checklist_details: Object.fromEntries(VEHICLE_CHECKLIST_ITEMS.map(([key]) => [
      key,
      { checked: false, note: "", quantity: "" },
    ])) as JobCardFormValues["vehicle_checklist_details"],
    shortage_damage_notes: "",
    frontman_name: frontmanName,
    promised_delivery_at: "",
    actual_delivery_at: "",
    authorization_accepted: false,
    customer_signature_data_url: "",
    frontman_signature_data_url: "",
    work_done_items: [],
    estimated_cost: 0,
    status: "Draft",
  };
}

function vehicleFromRow(row: JobCard): VehicleCard {
  return {
    id: row.id,
    vehicle_number: row.vehicle_number,
    vehicle_model: row.vehicle_model,
    vehicle_brand: row.vehicle_brand,
    vehicle_type: row.vehicle_type,
    chassis_number: row.chassis_number,
    engine_number: row.engine_number,
    customer_title: row.customer_title,
    customer_name: row.customer_name,
    customer_address: row.customer_address,
    phone_number: row.phone_number,
    phone_office: row.phone_office,
    phone_residence: row.phone_residence,
    mobile_number: row.mobile_number,
    kilometers: row.kilometers,
    created_at: row.created_at,
    updated_at: row.updated_at ?? "",
    is_active: !row.deleted_at,
    latest_visit_id: row.latest_visit_id ?? "",
    active_visit_ids: row.active_visit_ids ?? [],
    visit_count: row.visit_count ?? 1,
    owner_history: [],
  };
}

function draftFromRow(row: JobCard, frontmanName = ""): JobCardFormValues {
  const excluded = new Set([
    "id",
    "job_number",
    "job_order_no",
    "assigned_mechanic_id",
    "created_at",
    "updated_at",
    "deleted_at",
    "vehicle_card_archive_id",
    "visit_count",
  ]);
  const values = Object.fromEntries(
    Object.entries(row).filter(([key]) => !excluded.has(key)),
  );
  return { ...blankDraft(frontmanName), ...values };
}

function formatStatus(status: string) {
  return status;
}

function SignaturePad({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);

  useEffect(() => {
    if (!value || !canvasRef.current) return;
    const image = new Image();
    image.onload = () => {
      const canvas = canvasRef.current;
      const context = canvas?.getContext("2d");
      if (canvas && context) context.drawImage(image, 0, 0, canvas.width, canvas.height);
    };
    image.src = value;
  }, [value]);

  const point = useCallback((event: React.PointerEvent<HTMLCanvasElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    return {
      x: (event.clientX - bounds.left) * (event.currentTarget.width / bounds.width),
      y: (event.clientY - bounds.top) * (event.currentTarget.height / bounds.height),
    };
  }, []);

  return <div className="space-y-1">
    <p className="text-sm font-medium">{label}</p>
    <canvas
      ref={canvasRef}
      width={480}
      height={120}
      aria-label={`${label} signature pad`}
      className="h-28 w-full touch-none rounded-lg border border-app-border bg-white"
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId);
        const context = event.currentTarget.getContext("2d");
        if (!context) return;
        const location = point(event);
        context.beginPath();
        context.moveTo(location.x, location.y);
        context.lineWidth = 2;
        context.lineCap = "round";
        context.strokeStyle = "#111827";
        drawing.current = true;
      }}
      onPointerMove={(event) => {
        if (!drawing.current) return;
        const context = event.currentTarget.getContext("2d");
        if (!context) return;
        const location = point(event);
        context.lineTo(location.x, location.y);
        context.stroke();
      }}
      onPointerUp={(event) => {
        if (!drawing.current) return;
        drawing.current = false;
        onChange(event.currentTarget.toDataURL("image/png"));
      }}
      onPointerCancel={() => { drawing.current = false; }}
    />
    <button type="button" className="text-xs text-app-muted underline" onClick={() => {
      const canvas = canvasRef.current;
      canvas?.getContext("2d")?.clearRect(0, 0, canvas.width, canvas.height);
      onChange("");
    }}>Clear signature</button>
  </div>;
}

export function JobCardsPanel({
  initialData,
  initialSearch,
  initialFrontman = "",
}: {
  initialData: JobCard[];
  initialSearch: string;
  initialFrontman?: string;
}) {
  const [rows, setRows] = useState(initialData);
  const [draft, setDraft] = useState<JobCardFormValues>(() => blankDraft(initialFrontman));
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingVisitId, setEditingVisitId] = useState<string | null>(null);
  const [visitCardId, setVisitCardId] = useState<string | null>(null);
  const [editingVehicleId, setEditingVehicleId] = useState<string | null>(null);
  const [vehicleContext, setVehicleContext] = useState<VehicleCard | null>(null);
  const [lookupResult, setLookupResult] = useState<{ vehicle: VehicleCard; latestVisit: JobCard | null; legacy?: boolean } | null>(null);
  const [lookupBusy, setLookupBusy] = useState(false);
  const [previousVisit, setPreviousVisit] = useState<JobCard | null>(null);
  const [visitHistory, setVisitHistory] = useState<JobCard[]>([]);
  const [checklistSuggestions, setChecklistSuggestions] = useState<VehicleChecklistKey[]>([]);
  const [activeVisitLink, setActiveVisitLink] = useState("");
  const [suggestedAmount, setSuggestedAmount] = useState<{ index: number; amount: number; source: string } | null>(null);
  const [editingNumber, setEditingNumber] = useState("");
  const [search, setSearch] = useState(initialSearch);
  const [statusFilter, setStatusFilter] = useState("");
  const [dateFilter, setDateFilter] = useState("");
  const [saving, setSaving] = useState(false);
  const [expandedForm, setExpandedForm] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const workTotal = calculateJobCardTotal(draft.work_done_items);
  const serviceDue = deriveServiceDueHint(visitHistory, Number(draft.kilometers));
  const suggestionContext = {
    job_card_id: vehicleContext?.id ?? visitCardId ?? "",
    customer_name: draft.customer_name,
    mobile: draft.mobile_number,
    model: draft.vehicle_model,
    regn: draft.vehicle_number,
  };
  const currentLookupResult = lookupResult &&
    normalizeRegistrationKey(lookupResult.vehicle.vehicle_number) === normalizeRegistrationKey(draft.vehicle_number)
    ? lookupResult
    : null;
  const showLookupBusy = lookupBusy && Boolean(normalizeVehicleRegistration(draft.vehicle_number));
  const visibleRows = useMemo(() => {
    const query = search.trim().toLocaleLowerCase("en-IN");
    return rows.filter((row) =>
      (!query || [
        row.job_number,
        row.customer_name,
        row.mobile_number,
        row.vehicle_number,
        row.vehicle_model,
      ].some((value) => String(value ?? "").toLocaleLowerCase("en-IN").includes(query))) &&
      (!statusFilter || row.status === statusFilter) &&
      (!dateFilter || row.date.slice(0, 10) === dateFilter),
    );
  }, [rows, search, statusFilter, dateFilter]);
  const duplicateTargets = useMemo(() => {
    const targets = new Map<string, JobCard>();
    rows.forEach((row) => {
      const key = normalizeRegistrationKey(row.vehicle_number);
      if (!key) return;
      const existing = targets.get(key);
      if (!existing || String(row.updated_at ?? row.created_at).localeCompare(String(existing.updated_at ?? existing.created_at)) > 0) {
        targets.set(key, row);
      }
    });
    return new Map([...targets].map(([key, row]) => [key, row.id]));
  }, [rows]);

  function upsertLocalJobCard(row: JobCard) {
    setRows((current) => [
      row,
      ...current.filter((item) => item.id !== row.id),
    ].sort((left, right) => right.date.localeCompare(left.date)).slice(0, 100));
  }

  function update<K extends keyof JobCardFormValues>(key: K, value: JobCardFormValues[K]) {
    setDraft((current) => ({ ...current, [key]: value }));
  }

  function beginEdit(row: JobCard) {
    if (row.latest_visit_id) {
      void fetch(`/api/visits/${encodeURIComponent(row.latest_visit_id)}`, { cache: "no-store" })
        .then(async (response) => {
          const result = await response.json() as { data?: JobCard; error?: string };
          if (!response.ok || !result.data) throw new Error(result.error || "Could not load the latest visit.");
          setEditingVisitId(row.latest_visit_id ?? null);
          setEditingId(null);
          setVisitCardId(null);
          setEditingVehicleId(null);
          setVehicleContext(vehicleFromRow(row));
          setEditingNumber(result.data.job_number);
          setDraft(draftFromRow(result.data, initialFrontman));
          setExpandedForm(true);
          window.scrollTo({ top: 0, behavior: "smooth" });
        })
        .catch((error: unknown) => toast.error(error instanceof Error ? error.message : "Could not load the visit."));
      return;
    }
    setEditingVisitId(null);
    setEditingId(row.id);
    setVisitCardId(null);
    setEditingVehicleId(null);
    setVehicleContext(vehicleFromRow(row));
    setEditingNumber(row.job_number);
    setDraft(draftFromRow(row, initialFrontman));
    setExpandedForm(true);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function beginNextVisit(row: JobCard | VehicleCard) {
    const vehicle = "job_number" in row ? vehicleFromRow(row) : row;
    setEditingVisitId(null);
    setEditingId(null);
    setEditingVehicleId(null);
    setVisitCardId(row.id);
    setVehicleContext(vehicle);
    setEditingNumber("");
    setLookupResult(null);
    setPreviousVisit(null);
    setVisitHistory([]);
    setChecklistSuggestions([]);
    setSuggestedAmount(null);
    setDraft({
      ...blankDraft(initialFrontman),
      customer_title: vehicle.customer_title || "Mr.",
      customer_name: vehicle.customer_name,
      customer_address: vehicle.customer_address,
      phone_number: vehicle.phone_number,
      phone_office: vehicle.phone_office,
      phone_residence: vehicle.phone_residence,
      mobile_number: vehicle.mobile_number,
      vehicle_model: vehicle.vehicle_model,
      vehicle_number: vehicle.vehicle_number,
      vehicle_brand: vehicle.vehicle_brand,
      vehicle_type: vehicle.vehicle_type,
      chassis_number: vehicle.chassis_number,
      engine_number: vehicle.engine_number,
      kilometers: vehicle.kilometers,
    });
    void fetch(`/api/job-cards/${encodeURIComponent(row.id)}/visits`, { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) return;
        const result = await response.json() as { visits?: JobCard[] };
        setVisitHistory(result.visits ?? []);
        const latest = result.visits?.[0] ?? null;
        setPreviousVisit(latest);
        const selected = (Object.keys(latest?.vehicle_checklist ?? {}) as VehicleChecklistKey[])
          .filter((key) => latest?.vehicle_checklist[key]);
        setChecklistSuggestions(selected);
      })
      .catch(() => { setPreviousVisit(null); setVisitHistory([]); setChecklistSuggestions([]); });
    setExpandedForm(true);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function beginVehicleEdit(vehicle: VehicleCard) {
    setEditingVisitId(null);
    setEditingId(null);
    setVisitCardId(null);
    setEditingVehicleId(vehicle.id);
    setVehicleContext(vehicle);
    setEditingNumber("");
    setDraft({
      ...blankDraft(initialFrontman),
      customer_title: vehicle.customer_title || "Mr.",
      customer_name: vehicle.customer_name,
      customer_address: vehicle.customer_address,
      phone_number: vehicle.phone_number,
      phone_office: vehicle.phone_office,
      phone_residence: vehicle.phone_residence,
      mobile_number: vehicle.mobile_number,
      vehicle_number: vehicle.vehicle_number,
      vehicle_model: vehicle.vehicle_model,
      vehicle_brand: vehicle.vehicle_brand,
      vehicle_type: vehicle.vehicle_type,
      chassis_number: vehicle.chassis_number,
      engine_number: vehicle.engine_number,
      kilometers: vehicle.kilometers,
    });
    setExpandedForm(true);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  useEffect(() => {
    if (!expandedForm || editingId || visitCardId || editingVehicleId) return;
    const registration = normalizeVehicleRegistration(draft.vehicle_number);
    if (!registration) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setLookupBusy(true);
      fetch(`/api/job-cards/lookup?regn=${encodeURIComponent(registration)}`, {
        signal: controller.signal,
        cache: "no-store",
      })
        .then(async (response) => {
          if (!response.ok) return null;
          return await response.json() as {
            existing?: boolean;
            vehicle?: VehicleCard;
            latestVisit?: JobCard | null;
            legacy?: boolean;
          };
        })
        .then((result) => {
          if (controller.signal.aborted) return;
          setLookupResult(result?.existing && result.vehicle ? {
            vehicle: result.vehicle,
            latestVisit: result.latestVisit ?? null,
            legacy: result.legacy,
          } : null);
        })
        .catch(() => { if (!controller.signal.aborted) setLookupResult(null); })
        .finally(() => { if (!controller.signal.aborted) setLookupBusy(false); });
    }, 200);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [draft.vehicle_number, editingId, editingVehicleId, expandedForm, visitCardId]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const jobId = params.get("job");
    const visitId = params.get("editVisit");
    if (!jobId) return;
    let active = true;
    const existing = rows.find((row) => row.id === jobId);
    const open = (row: JobCard) => {
      if (active) {
        if (params.get("visit") === "new") beginNextVisit(row);
        else beginEdit(row);
      }
      params.delete("job");
      params.delete("visit");
      const query = params.toString();
      window.history.replaceState(null, "", `${window.location.pathname}${query ? `?${query}` : ""}`);
    };
    if (visitId) {
      fetch(`/api/visits/${encodeURIComponent(visitId)}`, { cache: "no-store" })
        .then(async (response) => {
          const result = await response.json() as { data?: JobCard; vehicle?: VehicleCard; visit?: { id: string; job_number: string }; error?: string };
          if (!response.ok || !result.data || !result.vehicle || !result.visit) {
            throw new Error(result.error || "Could not open the selected visit.");
          }
          if (active) {
            setEditingVisitId(result.visit.id);
            setEditingId(null);
            setVisitCardId(null);
            setEditingVehicleId(null);
            setVehicleContext(result.vehicle);
            setEditingNumber(result.visit.job_number);
            setDraft(draftFromRow(result.data, initialFrontman));
            setExpandedForm(true);
            window.scrollTo({ top: 0, behavior: "smooth" });
          }
          params.delete("job");
          params.delete("editVisit");
          const query = params.toString();
          window.history.replaceState(null, "", `${window.location.pathname}${query ? `?${query}` : ""}`);
        })
        .catch((error: unknown) => toast.error(error instanceof Error ? error.message : "Could not open the selected visit."));
      return () => { active = false; };
    }
    if (existing) {
      open(existing);
      return () => { active = false; };
    }
    fetch(`/api/job-cards/${encodeURIComponent(jobId)}`, { cache: "no-store" })
      .then(async (response) => {
        const payload = await response.json() as { data?: JobCard; error?: string };
        if (!response.ok || !payload.data) throw new Error(payload.error || "Job card not found.");
        open(payload.data);
      })
      .catch((error: unknown) => toast.error(error instanceof Error ? error.message : "Could not open job card."));
    return () => { active = false; };
  // Deep links are intentionally consumed once on mount.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function saveJob(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const input = {
      ...draft,
      vehicle_number: normalizeVehicleRegistration(draft.vehicle_number),
      demanded_repairs: draft.demanded_repairs.filter((item) => item.trim()),
      work_done_items: draft.work_done_items.filter((item) => item.work_done.trim() || item.amount > 0),
      estimated_cost: Number(draft.estimated_cost || 0),
      phone_number: draft.mobile_number,
      mobile_number: draft.mobile_number,
    };
    const parsed = jobCardSchema.safeParse(input);
    if (!parsed.success) {
      toast.error(parsed.error.issues[0]?.message ?? "Check the job card details.");
      return;
    }
    setSaving(true);
    try {
      const ownerChanged = Boolean(vehicleContext &&
        (vehicleContext.customer_name !== parsed.data.customer_name ||
          vehicleContext.mobile_number !== parsed.data.mobile_number));
      const updateOwner = ownerChanged && window.confirm("Update owner on vehicle card? The visit will keep its own customer snapshot either way.");
      const body = {
        ...parsed.data,
        update_vehicle_owner: updateOwner,
      };
      if (editingVehicleId) {
        const response = await fetch(`/api/job-cards/${encodeURIComponent(editingVehicleId)}/vehicle`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        const payload = await response.json() as { error?: string; warnings?: string[] };
        if (!response.ok) throw new Error(payload.error || "Could not update vehicle details.");
        toast.success("Vehicle details updated.");
        payload.warnings?.forEach((warning) => toast.warning(warning));
        setEditingVehicleId(null);
        setVehicleContext(null);
        setExpandedForm(false);
        setDraft(blankDraft(initialFrontman));
        return;
      }

      const targetId = editingVisitId ?? visitCardId ?? editingId;
      const url = editingVisitId
        ? `/api/visits/${encodeURIComponent(editingVisitId)}`
        : targetId
        ? `/api/job-cards/${encodeURIComponent(targetId)}${visitCardId ? "/visits" : ""}`
        : "/api/job-cards";
      const method = editingVisitId || (targetId && !visitCardId) ? "PUT" : "POST";
      const send = (requestBody: Record<string, unknown>) => fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(requestBody),
      });
      let response = await send(body);
      let payload = await response.json() as {
        error?: string;
        job_number?: string;
        data?: JobCard;
        existing?: boolean;
        legacy?: boolean;
        vehicle?: VehicleCard;
        latestVisit?: JobCard | null;
        warning?: string;
        activeVisitId?: string;
        activeVisitUrl?: string;
      };
      if (response.status === 409 && payload.activeVisitId) {
        setActiveVisitLink(payload.activeVisitUrl || `/job-cards/${encodeURIComponent(targetId ?? "")}`);
        if (window.confirm("This vehicle has an active visit. Continue anyway and allow a second active visit?")) {
          response = await send({ ...body, override_open_visit: true });
          payload = await response.json();
        } else {
          toast.error("Visit not created. Open the active visit to continue.", {
            action: {
              label: "Open visit",
              onClick: () => window.location.assign(payload.activeVisitUrl || `/job-cards/${encodeURIComponent(targetId ?? "")}`),
            },
          });
          return;
        }
      }
      if (payload.existing && payload.vehicle) {
        setLookupResult({
          vehicle: payload.vehicle,
          latestVisit: payload.latestVisit ?? null,
          legacy: payload.legacy,
        });
        if (payload.legacy) {
          toast.error(payload.error || "This vehicle's legacy records must be migrated before adding a visit.");
        } else {
          toast.info("Existing vehicle found. Choose Add new visit to continue.");
        }
        return;
      }
      if (!response.ok) throw new Error(payload.error || "Could not save job card.");
      if (!payload.data) throw new Error("The saved job card was not returned.");
      upsertLocalJobCard(payload.data);
      if (payload.warning) toast.warning(payload.warning);
      else toast.success(editingId ? "Visit updated." : `Job Order ${payload.job_number ?? payload.data.job_number} saved.`);
      setEditingId(null);
      setEditingVisitId(null);
      setVisitCardId(null);
      setEditingVehicleId(null);
      setVehicleContext(null);
      setEditingNumber("");
      setExpandedForm(false);
      setDraft(blankDraft(initialFrontman));
      setLookupResult(null);
      setPreviousVisit(null);
      setChecklistSuggestions([]);
      setActiveVisitLink("");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not save job card.");
    } finally {
      setSaving(false);
    }
  }

  async function deleteJobCard(row: JobCard) {
    if (!window.confirm(`Move job order ${row.job_number} to deleted job cards? The record will be retained.`)) return;
    setDeletingId(row.id);
    try {
      const response = await fetch(`/api/job-cards/${encodeURIComponent(row.id)}`, { method: "DELETE" });
      const payload = await response.json() as { error?: string };
      if (!response.ok) throw new Error(payload.error || "Could not delete job card.");
      setRows((current) => current.filter((item) => item.id !== row.id));
      toast.success("Job card moved to deleted records.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not delete job card.");
    } finally {
      setDeletingId(null);
    }
  }

  async function mergeDuplicate(sourceId: string, targetId: string) {
    if (!window.confirm("Merge this duplicate vehicle card into the newer card? All visits and Job Order Nos. will be retained.")) return;
    try {
      const response = await fetch("/api/job-cards/merge", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ source_id: sourceId, target_id: targetId }),
      });
      const payload = await response.json() as { error?: string; moved_visit_count?: number };
      if (!response.ok) throw new Error(payload.error || "Could not merge vehicle cards.");
      setRows((current) => current.filter((row) => row.id !== sourceId));
      toast.success(`Merged ${payload.moved_visit_count ?? 0} visits. Original Job Order Nos. were retained.`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not merge vehicle cards.");
    }
  }

  function moveRepair(index: number, offset: -1 | 1) {
    const next = [...draft.demanded_repairs];
    const target = index + offset;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target], next[index]];
    update("demanded_repairs", next);
  }

  function moveWorkRow(index: number, offset: -1 | 1) {
    const next = [...draft.work_done_items];
    const target = index + offset;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target], next[index]];
    update("work_done_items", next);
    setSuggestedAmount(null);
  }

  function openPdf(id: string) {
    window.open(`/api/job-cards/${encodeURIComponent(id)}/pdf`, "_blank", "noopener,noreferrer");
  }

  function setChecklist(key: VehicleChecklistKey, checked: boolean) {
    update("vehicle_checklist", { ...draft.vehicle_checklist, [key]: checked });
    update("vehicle_checklist_details", {
      ...draft.vehicle_checklist_details,
      [key]: { ...draft.vehicle_checklist_details[key], checked },
    });
  }

  return <div className="job-card-typography space-y-5">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <p className="mb-2 text-xs uppercase tracking-[0.16em] text-app-muted">Workshop floor</p>
        <h1 className="text-3xl font-semibold tracking-tight">Job cards</h1>
        <p className="mt-2 text-sm text-app-muted">Techno Car Service · paper-form job orders and service tracking.</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="ghost" onClick={() => window.open("/api/job-cards/blank-pdf", "_blank", "noopener,noreferrer")}>Blank form PDF</Button>
        <Button type="button" onClick={() => {
          setEditingId(null);
          setEditingVisitId(null);
          setEditingVehicleId(null);
          setVisitCardId(null);
          setVehicleContext(null);
          setLookupResult(null);
          setEditingNumber("");
          setDraft(blankDraft(initialFrontman));
          setExpandedForm((value) => !value);
        }}>{expandedForm ? "Close form" : "New Job Order"}</Button>
      </div>
    </header>

    {expandedForm && <Card>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-xl font-semibold">{editingVehicleId ? "Edit vehicle details" : visitCardId ? "New Visit · Job Order assigned on save" : editingVisitId || editingId ? `Edit Job Order ${editingNumber}` : "New Vehicle Card"}</h2>
          <p className="text-sm text-app-muted">TECHNO CAR SERVICE · Near Hospital Junction, Kundara</p>
        </div>
        {editingId && <Button type="button" variant="ghost" onClick={() => openPdf(editingId)}>Preview / Export PDF</Button>}
      </div>
      <form className="space-y-6" onSubmit={(event) => void saveJob(event)}>
        <section className="space-y-3">
          <h3 className="border-b border-app-border pb-2 font-semibold">Header</h3>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <label className="space-y-1 text-sm">Job Order No.
              <Input value={editingNumber || "Assigned when saved"} readOnly className={editingNumber ? "font-bold text-red-700" : ""} />
            </label>
            <label className="space-y-1 text-sm">Date<Input type="date" value={draft.date} onChange={(event) => update("date", event.target.value)} required /></label>
            <label className="space-y-1 text-sm">Time<Input type="time" value={draft.job_order_time} onChange={(event) => update("job_order_time", event.target.value)} required /></label>
            <label className="space-y-1 text-sm">Status
              <Select value={draft.status} onChange={(event) => update("status", event.target.value as JobCardFormValues["status"])}>
                {JOB_STATUS_OPTIONS.map((status) => <option key={status} value={status}>{formatStatus(status)}</option>)}
              </Select>
            </label>
          </div>
        </section>

        <section className="space-y-3">
          <h3 className="border-b border-app-border pb-2 font-semibold">Customer</h3>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <label className="space-y-1 text-sm">Title
              <Select value={draft.customer_title} onChange={(event) => update("customer_title", event.target.value as JobCardFormValues["customer_title"])}>
                <option value="Mr.">Mr.</option><option value="Mrs.">Mrs.</option><option value="Ms.">Ms.</option>
              </Select>
            </label>
            <label className="space-y-1 text-sm">Name
              <JobCardSuggestInput field="customer_name" value={draft.customer_name} onChange={(value) => update("customer_name", value)} context={suggestionContext} onSelect={(suggestion) => {
                const extra = suggestion.extra;
                update("customer_address", typeof extra.address === "string" ? extra.address : draft.customer_address);
                update("phone_office", typeof extra.phone_office === "string" ? extra.phone_office : draft.phone_office);
                update("phone_residence", typeof extra.phone_residence === "string" ? extra.phone_residence : draft.phone_residence);
                update("mobile_number", typeof extra.mobile_number === "string" ? extra.mobile_number : draft.mobile_number);
                if (typeof extra.registration === "string") update("vehicle_number", extra.registration);
              }} required />
            </label>
            <label className="space-y-1 text-sm">Phone (O) — Office
              <JobCardSuggestInput field="phone" value={draft.phone_office} onChange={(value) => update("phone_office", value)} context={suggestionContext} onSelect={(suggestion) => {
                update("customer_name", typeof suggestion.extra.customer_name === "string" ? suggestion.extra.customer_name : draft.customer_name);
                update("customer_address", typeof suggestion.extra.address === "string" ? suggestion.extra.address : draft.customer_address);
                update("phone_residence", typeof suggestion.extra.phone_residence === "string" ? suggestion.extra.phone_residence : draft.phone_residence);
                update("mobile_number", typeof suggestion.extra.mobile_number === "string" ? suggestion.extra.mobile_number : draft.mobile_number);
                update("phone_office", suggestion.value);
              }} />
            </label>
            <label className="space-y-1 text-sm">Phone (R) — Residence
              <JobCardSuggestInput field="phone" value={draft.phone_residence} onChange={(value) => update("phone_residence", value)} context={suggestionContext} onSelect={(suggestion) => {
                update("customer_name", typeof suggestion.extra.customer_name === "string" ? suggestion.extra.customer_name : draft.customer_name);
                update("customer_address", typeof suggestion.extra.address === "string" ? suggestion.extra.address : draft.customer_address);
                update("phone_office", typeof suggestion.extra.phone_office === "string" ? suggestion.extra.phone_office : draft.phone_office);
                update("mobile_number", typeof suggestion.extra.mobile_number === "string" ? suggestion.extra.mobile_number : draft.mobile_number);
                update("phone_residence", suggestion.value);
              }} />
            </label>
            <label className="space-y-1 text-sm">Mobile
              <JobCardSuggestInput field="phone" type="tel" autoComplete="tel" value={draft.mobile_number} onChange={(value) => update("mobile_number", value)} context={suggestionContext} onSelect={(suggestion) => {
                update("customer_name", typeof suggestion.extra.customer_name === "string" ? suggestion.extra.customer_name : draft.customer_name);
                update("customer_address", typeof suggestion.extra.address === "string" ? suggestion.extra.address : draft.customer_address);
                update("phone_office", typeof suggestion.extra.phone_office === "string" ? suggestion.extra.phone_office : draft.phone_office);
                update("phone_residence", typeof suggestion.extra.phone_residence === "string" ? suggestion.extra.phone_residence : draft.phone_residence);
                update("mobile_number", typeof suggestion.extra.mobile_number === "string" ? suggestion.extra.mobile_number : suggestion.value);
              }} required />
            </label>
          </div>
          <label className="block space-y-1 text-sm">Address
            <JobCardSuggestInput field="address" multiline value={draft.customer_address} onChange={(value) => update("customer_address", value)} context={suggestionContext} />
          </label>
        </section>

        <section className="space-y-3">
          <h3 className="border-b border-app-border pb-2 font-semibold">Vehicle</h3>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <label className="space-y-1 text-sm">Model
              <JobCardSuggestInput field="model" value={draft.vehicle_model} onChange={(value) => update("vehicle_model", value)} context={suggestionContext} required />
            </label>
            <label className="space-y-1 text-sm">Vehicle Regn. No.
              <JobCardSuggestInput field="vehicle_registration" value={draft.vehicle_number} onChange={(value) => update("vehicle_number", value)} context={suggestionContext} onSelect={(suggestion) => {
                if (typeof suggestion.extra.vehicle_id === "string") {
                  toast.info("Vehicle found. Choose Add new visit below to reuse its card.");
                }
              }} required />
            </label>
            <label className="space-y-1 text-sm">Chassis No.
              <JobCardSuggestInput field="chassis" value={draft.chassis_number} onChange={(value) => update("chassis_number", value)} context={suggestionContext} onSelect={(suggestion) => {
                if (typeof suggestion.extra.warning === "string") toast.warning(suggestion.extra.warning);
              }} />
            </label>
            <label className="space-y-1 text-sm">Engine No.
              <JobCardSuggestInput field="engine" value={draft.engine_number} onChange={(value) => update("engine_number", value)} context={suggestionContext} onSelect={(suggestion) => {
                if (typeof suggestion.extra.warning === "string") toast.warning(suggestion.extra.warning);
              }} />
            </label>
            <label className="space-y-1 text-sm">Kilometers<Input type="number" min="0" step="1" value={draft.kilometers} onChange={(event) => update("kilometers", Number(event.target.value))} /></label>
          </div>
          {vehicleContext && <div className="space-y-1 text-sm text-app-muted">
            {previousVisit && <p>Last visit: {Number(previousVisit.kilometers).toLocaleString("en-IN")} km on {formatHumanDate(previousVisit.date)}.</p>}
            {serviceDue && <p className="rounded-md bg-amber-50 px-3 py-2 text-amber-900">{serviceDue.work} last done at {serviceDue.lastKilometers.toLocaleString("en-IN")} km ({serviceDue.kilometersSince.toLocaleString("en-IN")} km ago; usual interval about {serviceDue.usualInterval.toLocaleString("en-IN")} km).</p>}
          </div>}
          {showLookupBusy && <p className="text-sm text-app-muted">Checking for an existing vehicle…</p>}
          {currentLookupResult && <div className="rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm text-blue-950">
            <p className="font-semibold">Existing vehicle found · {normalizeVehicleRegistration(currentLookupResult.vehicle.vehicle_number)}</p>
            <p>{currentLookupResult.vehicle.customer_name} · {currentLookupResult.vehicle.vehicle_model} · {currentLookupResult.latestVisit ? `${formatHumanDate(currentLookupResult.latestVisit.date)} · ${Number(currentLookupResult.latestVisit.kilometers).toLocaleString("en-IN")} km` : "No visits yet"}</p>
            {currentLookupResult.legacy
              ? <p className="mt-1">This legacy card must be migrated before another visit can be added.</p>
              : <div className="mt-2 flex flex-wrap gap-2">
                {(currentLookupResult.vehicle.active_visit_ids?.length ?? 0) > 0 && <p className="self-center text-amber-800">An active visit exists; adding another requires confirmation.</p>}
                <Button type="button" onClick={() => beginNextVisit(currentLookupResult.vehicle)}>Add new visit</Button>
                <Button type="button" variant="ghost" onClick={() => beginVehicleEdit(currentLookupResult.vehicle)}>Edit vehicle details</Button>
              </div>}
          </div>}
        </section>

        <section className="space-y-3">
          <div className="flex items-center justify-between border-b border-app-border pb-2">
            <h3 className="font-semibold">Demanded Repairs</h3>
            <Button type="button" variant="ghost" onClick={() => update("demanded_repairs", [...draft.demanded_repairs, ""])}>Add line</Button>
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            {draft.demanded_repairs.map((repair, index) => <div key={index} className="flex items-center gap-2">
              <span className="w-6 text-right text-xs text-app-muted">{index + 1}.</span>
              <JobCardSuggestInput className="flex-1" field="repair" aria-label={`Demanded repair ${index + 1}`} value={repair} context={suggestionContext} onChange={(value) => {
                const next = [...draft.demanded_repairs];
                next[index] = value;
                update("demanded_repairs", next);
              }} />
              <button type="button" aria-label={`Move repair ${index + 1} up`} disabled={index === 0} className="disabled:opacity-30" onClick={() => moveRepair(index, -1)}>↑</button>
              <button type="button" aria-label={`Move repair ${index + 1} down`} disabled={index === draft.demanded_repairs.length - 1} className="disabled:opacity-30" onClick={() => moveRepair(index, 1)}>↓</button>
              <button type="button" aria-label={`Remove repair ${index + 1}`} className="text-red-500" onClick={() => update("demanded_repairs", draft.demanded_repairs.filter((_, rowIndex) => rowIndex !== index))}>×</button>
            </div>)}
          </div>
          {previousVisit?.demanded_repairs.filter(Boolean).length ? <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="text-app-muted">Repeat last visit:</span>
            {previousVisit.demanded_repairs.filter(Boolean).map((repair, index) => <Button key={`${repair}-${index}`} type="button" variant="ghost" className="px-2 py-1" onClick={() => {
              if (!draft.demanded_repairs.includes(repair)) update("demanded_repairs", [...draft.demanded_repairs, repair]);
            }}>+ {repair}</Button>)}
          </div> : null}
        </section>

        <section className="space-y-3">
          <h3 className="border-b border-app-border pb-2 font-semibold">Delivery Details</h3>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <label className="space-y-1 text-sm">Dealer
              <JobCardSuggestInput field="dealer" value={draft.dealer_name} onChange={(value) => update("dealer_name", value)} context={suggestionContext} onSelect={() => update("dealer_date", "")} />
            </label>
            <label className="space-y-1 text-sm">Dealer Date<Input type="date" value={draft.dealer_date} onChange={(event) => update("dealer_date", event.target.value)} /></label>
            <label className="space-y-1 text-sm">Fuel level
              <Select value={draft.fuel_level} onChange={(event) => update("fuel_level", event.target.value as FuelLevel)}>
                {(["E", "1/4", "1/2", "3/4", "F"] as const).map((fuel) => <option key={fuel} value={fuel}>{fuel}</option>)}
              </Select>
            </label>
            <label className="space-y-1 text-sm">Promised Delivery<Input type="datetime-local" value={draft.promised_delivery_at} onChange={(event) => update("promised_delivery_at", event.target.value)} /></label>
            <label className="space-y-1 text-sm">Actual Delivery
              <Input type="datetime-local" value={jobDateTimeInputValue(draft.actual_delivery_at)} readOnly />
            </label>
            <label className="space-y-1 text-sm">Frontman name
              <JobCardSuggestInput field="frontman" value={draft.frontman_name} onChange={(value) => update("frontman_name", value)} context={suggestionContext} />
            </label>
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            {VEHICLE_CHECKLIST_ITEMS.map(([key, label]) => {
              const details = draft.vehicle_checklist_details[key];
              return <div key={key} className="grid items-center gap-2 rounded-lg border border-app-border p-2 sm:grid-cols-[1fr_110px_1fr]">
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={Boolean(draft.vehicle_checklist[key])} onChange={(event) => setChecklist(key, event.target.checked)} />
                  {label}
                </label>
                <Input aria-label={`${label} quantity`} placeholder="Qty" value={details?.quantity ?? ""} onChange={(event) => update("vehicle_checklist_details", {
                  ...draft.vehicle_checklist_details,
                  [key]: { ...details, checked: Boolean(draft.vehicle_checklist[key]), quantity: event.target.value },
                })} />
                <Input aria-label={`${label} note`} placeholder="Note" value={details?.note ?? ""} onChange={(event) => update("vehicle_checklist_details", {
                  ...draft.vehicle_checklist_details,
                  [key]: { ...details, checked: Boolean(draft.vehicle_checklist[key]), note: event.target.value },
                })} />
              </div>;
            })}
          </div>
          {checklistSuggestions.length > 0 && <div className="rounded-lg border border-app-border p-3 text-sm">
            <p className="mb-2 font-medium">Items checked on the last visit — select to confirm for this visit:</p>
            <div className="flex flex-wrap gap-2">{checklistSuggestions.map((key) => {
              const label = VEHICLE_CHECKLIST_ITEMS.find(([itemKey]) => itemKey === key)?.[1] ?? key;
              return <Button key={key} type="button" variant="ghost" className="px-2 py-1" onClick={() => {
                setChecklist(key, true);
                setChecklistSuggestions((current) => current.filter((item) => item !== key));
              }}>+ {label}</Button>;
            })}</div>
          </div>}
          <label className="block space-y-1 text-sm">Shortage / Damage
            <JobCardSuggestInput field="shortage_damage" multiline value={draft.shortage_damage_notes} onChange={(value) => update("shortage_damage_notes", value)} context={suggestionContext} />
          </label>
          {previousVisit?.shortage_damage_notes && <p className="text-sm text-amber-800">Previously noted: {previousVisit.shortage_damage_notes}</p>}
          <SignaturePad label="Signature of Frontaman" value={draft.frontman_signature_data_url} onChange={(value) => update("frontman_signature_data_url", value)} />
        </section>

        <section className="space-y-3">
          <h3 className="border-b border-app-border pb-2 font-semibold">Customer Authorisation</h3>
          <p className="rounded border border-app-border p-3 text-sm">I hereby authorise the job described to be executed using necessary material and parts at my cost. I authorise the vehicle to be stored, repaired, tested and driven for service and repair purpose at my risk.</p>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={draft.authorization_accepted} onChange={(event) => update("authorization_accepted", event.target.checked)} />
            Customer has authorised this work
          </label>
          <SignaturePad label="Customer Signature (optional; leave blank for wet signature)" value={draft.customer_signature_data_url} onChange={(value) => update("customer_signature_data_url", value)} />
        </section>

        <section className="space-y-3">
          <div className="flex items-center justify-between border-b border-app-border pb-2">
            <h3 className="font-semibold">Additional Work Required / Work Done</h3>
            <Button type="button" variant="ghost" onClick={() => update("work_done_items", [...draft.work_done_items, { work_done: "", amount: 0 }])}>Add row</Button>
          </div>
          {draft.work_done_items.map((item, index) => <div key={index} className="grid gap-2 sm:grid-cols-[1fr_180px_auto_auto_auto]">
            <JobCardSuggestInput field="work_done" aria-label={`Work done ${index + 1}`} placeholder="Work Done" value={item.work_done} context={suggestionContext} onChange={(value) => {
              const next = [...draft.work_done_items];
              next[index] = { ...item, work_done: value };
              update("work_done_items", next);
            }} onSelect={(suggestion) => {
              const amount = suggestion.extra.vehicle_last_amount ?? suggestion.extra.amount_suggestion;
              if (typeof amount === "number" && Number.isFinite(amount)) {
                setSuggestedAmount({ index, amount, source: String(suggestion.extra.amount_source ?? "Suggested") });
              }
            }} />
            <Input aria-label={`Amount ${index + 1}`} type="number" min="0" step="0.01" value={item.amount} onChange={(event) => {
              const next = [...draft.work_done_items];
              next[index] = { ...item, amount: Number(event.target.value) };
              update("work_done_items", next);
              if (suggestedAmount?.index === index) setSuggestedAmount(null);
            }} />
            <button type="button" aria-label={`Move work row ${index + 1} up`} disabled={index === 0} className="disabled:opacity-30" onClick={() => moveWorkRow(index, -1)}>↑</button>
            <button type="button" aria-label={`Move work row ${index + 1} down`} disabled={index === draft.work_done_items.length - 1} className="disabled:opacity-30" onClick={() => moveWorkRow(index, 1)}>↓</button>
            <Button type="button" variant="ghost" onClick={() => update("work_done_items", draft.work_done_items.filter((_, rowIndex) => rowIndex !== index))}>Remove</Button>
            {suggestedAmount?.index === index && <div className="text-xs text-app-muted sm:col-span-2">
              Suggested amount: {money(suggestedAmount.amount)} · {suggestedAmount.source}{" "}
              <button type="button" className="underline" onClick={() => {
                const next = [...draft.work_done_items];
                next[index] = { ...next[index], amount: suggestedAmount.amount };
                update("work_done_items", next);
                setSuggestedAmount(null);
              }}>Use suggestion</button>
            </div>}
          </div>)}
          <p className="text-right font-semibold">Total: {money(workTotal)}</p>
        </section>
        <div className="flex flex-wrap justify-end gap-2">
          {activeVisitLink && <Link className="self-center text-sm text-app-primary underline" href={activeVisitLink}>Open active visit</Link>}
          <Button type="button" variant="ghost" onClick={() => {
            setExpandedForm(false);
            setEditingId(null);
            setEditingVisitId(null);
            setVisitCardId(null);
            setEditingNumber("");
            setDraft(blankDraft(initialFrontman));
          }}>Cancel</Button>
          <Button type="submit" disabled={saving}>{saving ? "Saving…" : visitCardId ? "Start Next Visit" : editingId || editingVisitId ? "Save changes" : "Save Vehicle Card"}</Button>
        </div>
      </form>
    </Card>}

    <Card>
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div><h2 className="text-base font-semibold">Vehicle cards</h2><p className="mt-1 text-xs text-app-muted">{visibleRows.length} vehicles</p></div>
        <div className="grid gap-2 sm:grid-cols-3">
          <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Job #, customer, mobile, vehicle" aria-label="Search job cards" />
          <Select aria-label="Filter job status" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}>
            <option value="">All statuses</option>
            {JOB_STATUS_OPTIONS.map((status) => <option key={status} value={status}>{formatStatus(status)}</option>)}
          </Select>
          <Input aria-label="Filter by date" type="date" value={dateFilter} onChange={(event) => setDateFilter(event.target.value)} />
        </div>
      </div>
      <div className="overflow-x-auto">
        <table className="min-w-full text-left text-sm">
          <thead className="text-app-muted"><tr>
            <th className="p-2">Vehicle card / Last visit</th><th className="p-2">Customer</th><th className="p-2">Vehicle</th>
            <th className="p-2">Status</th><th className="p-2">Total</th><th className="p-2">Actions</th>
          </tr></thead>
          <tbody>{visibleRows.map((row) => <tr key={row.id} className="border-t border-app-border/70">
            <td className="p-2 font-bold text-red-700">{row.job_number || "—"}<span className="block text-xs font-normal text-app-muted">{formatHumanDate(row.date)} · {row.kilometers.toLocaleString("en-IN")} km · {row.visit_count ?? 1} visit{row.visit_count === 1 ? "" : "s"}</span></td>
            <td className="p-2">{row.customer_title ? `${row.customer_title} ` : ""}{row.customer_name}<span className="block text-xs text-app-muted">{row.mobile_number || row.phone_number}</span></td>
            <td className="p-2">{normalizeVehicleRegistration(row.vehicle_number)}<span className="block text-xs text-app-muted">{row.vehicle_model}</span></td>
            <td className="p-2">{formatStatus(row.status)}{(row.active_visit_count ?? row.active_visit_ids?.length ?? 0) > 0 && <span className="mt-1 block w-fit rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-900">Open visit</span>}</td>
            <td className="p-2">{money(row.work_done_items.length ? calculateJobCardTotal(row.work_done_items) : Number(row.estimated_cost ?? 0))}</td>
            <td className="p-2"><div className="flex flex-wrap gap-1">
              <Button type="button" variant="ghost" className="px-2 py-1" onClick={() => beginEdit(row)}>Edit</Button>
              <Link className="rounded px-2 py-1 text-sm hover:bg-app-muted/10" href={`/job-cards/${encodeURIComponent(row.id)}`}>View</Link>
              <Button type="button" variant="ghost" className="px-2 py-1" onClick={() => openPdf(row.id)}>Export PDF</Button>
              <Button type="button" variant="ghost" className="px-2 py-1" onClick={() => window.open(`/api/job-cards/${encodeURIComponent(row.id)}/history.pdf`, "_blank", "noopener,noreferrer")}>History PDF</Button>
              <Button type="button" variant="ghost" className="px-2 py-1" onClick={() => beginNextVisit(row)}>Next visit</Button>
              {duplicateTargets.get(normalizeRegistrationKey(row.vehicle_number)) && duplicateTargets.get(normalizeRegistrationKey(row.vehicle_number)) !== row.id &&
                <Button type="button" variant="ghost" className="px-2 py-1 text-amber-800" onClick={() => void mergeDuplicate(row.id, duplicateTargets.get(normalizeRegistrationKey(row.vehicle_number)) ?? "")}>Merge duplicate</Button>}
              <Button type="button" variant="ghost" className="px-2 py-1" onClick={() => window.location.assign(`/expenses?payJob=${encodeURIComponent(row.id)}`)}>Add payment</Button>
              <Button type="button" variant="ghost" className="px-2 py-1 text-red-600" disabled={deletingId === row.id} onClick={() => void deleteJobCard(row)}>{deletingId === row.id ? "Deleting…" : "Delete"}</Button>
            </div></td>
          </tr>)}
          {!visibleRows.length && <tr><td className="p-8 text-center text-app-muted" colSpan={6}>No job cards match your filters.</td></tr>}</tbody>
        </table>
      </div>
    </Card>
  </div>;
}
