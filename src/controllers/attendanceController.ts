import { Request, Response } from "express";
import { pool } from "../config/database";


type TypZaznamu = "IN" | "OUT";

function parseTimestamp(rawTimestamp: unknown): Date {
  if (typeof rawTimestamp === "string" || typeof rawTimestamp === "number") {
    const parsed = new Date(rawTimestamp);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed;
    }
  }
  return new Date();
}

function normalizeUid(rawUid: unknown): string {
  if (typeof rawUid !== "string") return "";
  return rawUid.trim().toUpperCase().replace(/\s+/g, "");
}

// POST /api/attendance/tap
// Očekává JSON: { "cardId": "0411223344", "timestamp": "2026-11-27T08:00:00.000+01:00" } (timestamp je volitelný)
export async function handleTap(req: Request, res: Response) {
  const uid = normalizeUid(req.body?.cardId ?? req.body?.uid);
  const timestamp = parseTimestamp(req.body?.timestamp);

  if (!uid) {
    return res.status(400).json({ error: "Chybí platné ID karty (cardId)." });
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    //1. Spojuje kartu společně s jejím zaměstnancem a získává informace o zaměstnanci
    const cardResult = await client.query(
      `
      SELECT
        k.karta_id,
        k.uid,
        z.zamestnanec_id,
        z.jmeno,
        z.prijmeni,
        z.email
      FROM public.nfc_karta k
      JOIN public.zamestnanec z ON z.zamestnanec_id = k.zamestnanec_id
      WHERE UPPER(REPLACE(k.uid, ' ', '')) = $1
      `,
      [uid]
    );
    
    if (cardResult.rowCount === 0) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: `Karta s UID "${uid}" není registrována.` });
    }

    const row = cardResult.rows[0];

    // 2. Uzamknout zaměstnance a zjistit jeho poslední záznam docházky
    await client.query(
      "SELECT zamestnanec_id FROM public.zamestnanec WHERE zamestnanec_id = $1 FOR UPDATE",
      [row.zamestnanec_id]
    );

    const lastRecordResult = await client.query(
      `
      SELECT zaznam_id, typ, cas
      FROM public.dochazka_zaznam
      WHERE zamestnanec_id = $1
      ORDER BY cas DESC, zaznam_id DESC
      LIMIT 1
      `,
      [row.zamestnanec_id]
    );

    // Logika příchod odchod na základě posledního záznamu
    const lastTyp: TypZaznamu | undefined = lastRecordResult.rows[0]?.typ;
    const novyTyp: TypZaznamu = lastTyp === "IN" ? "OUT" : "IN";

    // 3. Uložit nový záznam do tabulky dochazka_zaznam
    const insertResult = await client.query(
      `
      INSERT INTO public.dochazka_zaznam (zamestnanec_id, karta_id, cas, typ)
      VALUES ($1, $2, $3, $4)
      RETURNING zaznam_id, zamestnanec_id, karta_id, cas, typ
      `,
      [row.zamestnanec_id, row.karta_id, timestamp.toISOString(), novyTyp]
    );

    await client.query("COMMIT");

    return res.status(201).json({
      // Převádíme typ záznamu na český text (následně použít k vypsáni na displej)
      message: `Zaznamenán ${novyTyp === "IN" ? "příchod" : "odchod"}.`,
      zamestnanec: {
        zamestnanec_id: row.zamestnanec_id,
        jmeno: row.jmeno,
        prijmeni: row.prijmeni,
      },
      zaznam: insertResult.rows[0],
    });
  } catch (err) {
    await client.query("ROLLBACK");
    console.error("Chyba při ukládání docházky:", err);
    return res.status(500).json({ error: "Interní chyba serveru." });
  } finally {
    client.release();
  }
}

// GET /api/attendance/daily-hours?employeeId=1&date=2026-11-27
export async function getDailyHours(req: Request, res: Response) {
  const employeeId = Number(req.query.employeeId);
  const dateStr = typeof req.query.date === "string" ? req.query.date : "";

  if (!Number.isInteger(employeeId) || employeeId <= 0) {
    return res.status(400).json({ error: "Parametr employeeId musí být kladné celé číslo." });
  }

  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    return res.status(400).json({ error: "Parametr date musí být ve formátu YYYY-MM-DD." });
  }

  try {
    const recordsResult = await pool.query(
      `
      SELECT zaznam_id, typ, cas
      FROM public.dochazka_zaznam
      WHERE zamestnanec_id = $1
        AND (cas AT TIME ZONE 'Europe/Prague')::date = $2::date
      ORDER BY cas ASC, zaznam_id ASC
      `,
      [employeeId, dateStr]
    );

    // Následně spočítáme celkový čas mezi páry IN a OUT záznamů porovnáním hodnot z databáze.
    let totalMs = 0;
    let activeArrivalMs: number | null = null;
    const pairs: Array<{ prichod: string; odchod: string; hodiny: number }> = [];

    for (const rec of recordsResult.rows) {
      const recMs = new Date(rec.cas).getTime();
      if (rec.typ === "IN") {
        activeArrivalMs = recMs;
      } else if (rec.typ === "OUT" && activeArrivalMs !== null) {
        const diffMs = Math.max(0, recMs - activeArrivalMs);
        totalMs += diffMs;
        pairs.push({
          prichod: new Date(activeArrivalMs).toISOString(),
          odchod: new Date(recMs).toISOString(),
          hodiny: Number((diffMs / (1000 * 60 * 60)).toFixed(2)),
        });
        activeArrivalMs = null;
      }
    }

    const totalHours = Number((totalMs / (1000 * 60 * 60)).toFixed(2));

    return res.json({
      employeeId,
      date: dateStr,
      totalHours,
      openShift: activeArrivalMs !== null,
      pairs,
      recordsCount: recordsResult.rowCount,
    });
  } catch (err) {
    console.error("Chyba při výpočtu odpracovaných hodin:", err);
    return res.status(500).json({ error: "Interní chyba serveru." });
  }
}