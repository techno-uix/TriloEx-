import { z } from "zod";
import { NextResponse } from "next/server";
import { getCurrentUserProfile } from "@/lib/auth";
import { getFirebaseAdminDb } from "@/lib/firebase/admin";
import { normalizeRegistrationKey } from "@/lib/job-cards/visit-domain";
import { normalizeVehicleRegistration, VEHICLE_REGISTRATION_PATTERN } from "@/lib/transaction-config";
import { normalizeVehicleCardDocument } from "@/lib/job-cards/records";

type RouteContext = { params: Promise<{ id: string }> };

const vehicleSchema = z.object({
  vehicle_number: z.string().trim().max(80),
  vehicle_model: z.string().trim().min(1).max(80),
  vehicle_brand: z.string().trim().max(80).optional().default(""),
  vehicle_type: z.string().trim().max(80).optional().default(""),
  chassis_number: z.string().trim().max(60).optional().default(""),
  engine_number: z.string().trim().max(60).optional().default(""),
  customer_title: z.enum(["", "Mr.", "Mrs.", "Ms."]).optional().default(""),
  customer_name: z.string().trim().min(2).max(100),
  customer_address: z.string().trim().max(2000).optional().default(""),
  phone_office: z.string().trim().max(30).optional().default(""),
  phone_residence: z.string().trim().max(30).optional().default(""),
  mobile_number: z.string().trim().min(10).max(30),
  update_vehicle_owner: z.boolean().optional().default(false),
});

export async function PUT(request: Request, { params }: RouteContext) {
  const profile = await getCurrentUserProfile();
  if (!profile) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return NextResponse.json({ error: "Request body must be valid JSON." }, { status: 400 });
  }
  const parsed = vehicleSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json({ error: "Check the vehicle details.", fields: parsed.error.flatten().fieldErrors }, { status: 422 });
  }
  const raw = parsed.data;
  const registration = normalizeVehicleRegistration(raw.vehicle_number || `TEMP-${id}`);
  if (!VEHICLE_REGISTRATION_PATTERN.test(registration) && !/^TEMP-[A-Z0-9-]{1,120}$/.test(registration)) {
    return NextResponse.json({ error: "Enter a valid registration or a TEMP placeholder." }, { status: 422 });
  }
  const normalizedMobile = raw.mobile_number.replace(/\D/g, "").replace(/^91(?=[6-9]\d{9}$)/, "");
  if (!/^[6-9]\d{9}$/.test(normalizedMobile)) {
    return NextResponse.json({ error: "Enter a valid Indian mobile number." }, { status: 422 });
  }

  const db = getFirebaseAdminDb();
  const vehicleRef = db.collection("vehicle_cards").doc(id);
  const oldSnapshot = await vehicleRef.get();
  if (!oldSnapshot.exists) return NextResponse.json({ error: "Vehicle card not found." }, { status: 404 });
  const oldRegistration = String(oldSnapshot.data()?.vehicle_number ?? "");
  const oldRegistryRef = db.collection("vehicleCardRegistryV2").doc(normalizeRegistrationKey(oldRegistration));
  const newRegistryRef = db.collection("vehicleCardRegistryV2").doc(normalizeRegistrationKey(registration));
  try {
    const updated = await db.runTransaction(async (transaction) => {
      const [current, newRegistry, matches, chassisMatches, engineMatches] = await Promise.all([
        transaction.get(vehicleRef),
        transaction.get(newRegistryRef),
        transaction.get(db.collection("vehicle_cards").where("vehicle_number", "==", registration).limit(10)),
        raw.chassis_number
          ? transaction.get(db.collection("vehicle_cards").where("chassis_number", "==", raw.chassis_number).limit(10))
          : Promise.resolve(null),
        raw.engine_number
          ? transaction.get(db.collection("vehicle_cards").where("engine_number", "==", raw.engine_number).limit(10))
          : Promise.resolve(null),
      ]);
      if (!current.exists || current.data()?.merged_into) throw new Error("VEHICLE_CARD_NOT_FOUND");
      const indexedId = newRegistry.data()?.vehicle_card_id;
      if (indexedId && indexedId !== id) throw new Error("REGISTRATION_IN_USE");
      if (matches.docs.some((document) => document.id !== id && document.data().is_active !== false)) {
        throw new Error("REGISTRATION_IN_USE");
      }
      const now = new Date().toISOString();
      const previous = current.data() ?? {};
      const oldOwner = {
        customer_title: previous.customer_title ?? "",
        customer_name: previous.customer_name ?? "",
        customer_address: previous.customer_address ?? "",
        phone_office: previous.phone_office ?? "",
        phone_residence: previous.phone_residence ?? "",
        mobile_number: previous.mobile_number ?? previous.phone_number ?? "",
      };
      const ownerChanged = oldOwner.customer_name !== raw.customer_name ||
        oldOwner.mobile_number !== normalizedMobile;
      const updateOwner = raw.update_vehicle_owner && ownerChanged;
      const ownerHistory = Array.isArray(previous.owner_history) ? [...previous.owner_history] : [];
      if (updateOwner) ownerHistory.push(oldOwner);
      const fields: Record<string, unknown> = {
        vehicle_number: registration,
        vehicle_model: raw.vehicle_model,
        vehicle_brand: raw.vehicle_brand,
        vehicle_type: raw.vehicle_type,
        chassis_number: raw.chassis_number,
        engine_number: raw.engine_number,
        updated_at: now,
      };
      if (updateOwner) Object.assign(fields, {
        customer_title: raw.customer_title,
        customer_name: raw.customer_name,
        customer_address: raw.customer_address,
        phone_office: raw.phone_office,
        phone_residence: raw.phone_residence,
        mobile_number: normalizedMobile,
        phone_number: normalizedMobile,
        owner_history: ownerHistory,
      });
      transaction.update(vehicleRef, fields);
      if (normalizeRegistrationKey(oldRegistration) !== normalizeRegistrationKey(registration)) {
        transaction.set(oldRegistryRef, { is_active: false }, { merge: true });
      }
      transaction.set(newRegistryRef, {
        vehicle_number: registration,
        vehicle_card_id: id,
        is_active: true,
        updated_at: now,
      }, { merge: true });
      const warnings: string[] = [];
      if (raw.chassis_number && chassisMatches?.docs.some((document) => document.id !== id)) {
        warnings.push("Chassis number is already recorded on another vehicle.");
      }
      if (raw.engine_number && engineMatches?.docs.some((document) => document.id !== id)) {
        warnings.push("Engine number is already recorded on another vehicle.");
      }
      return {
        data: normalizeVehicleCardDocument(id, {
          ...previous,
          ...fields,
          ...(updateOwner ? {
            customer_title: raw.customer_title,
            customer_name: raw.customer_name,
            customer_address: raw.customer_address,
            phone_office: raw.phone_office,
            phone_residence: raw.phone_residence,
            mobile_number: normalizedMobile,
            phone_number: normalizedMobile,
            owner_history: ownerHistory,
          } : {}),
        }),
        warnings,
      };
    });
    return NextResponse.json({ ok: true, data: updated.data, warnings: updated.warnings });
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (message === "VEHICLE_CARD_NOT_FOUND") return NextResponse.json({ error: "Vehicle card not found." }, { status: 404 });
    if (message === "REGISTRATION_IN_USE") return NextResponse.json({ error: "That normalized registration already belongs to another vehicle card." }, { status: 409 });
    console.error("Unable to update vehicle details:", profile.id, id, error);
    return NextResponse.json({ error: "Unable to update vehicle details." }, { status: 500 });
  }
}
