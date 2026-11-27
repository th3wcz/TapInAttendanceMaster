const BASE_URL = process.env.API_URL || "http://localhost:3000";

async function simulateTap(cardId: string, timestamp?: string) {
  const res = await fetch(`${BASE_URL}/api/attendance/tap`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ cardId, timestamp }),
  });
  const data = await res.json();
  console.log("TAP:", cardId, timestamp ?? "NOW", "->", res.status, data);
}

async function checkDailyHours(employeeId: number, date: string) {
  const res = await fetch(
    `${BASE_URL}/api/attendance/daily-hours?employeeId=${employeeId}&date=${date}`
  );
  const data = await res.json();
  console.log("DAILY HOURS:", data);
}

async function runDemo() {
  const cardId = "0411223344";
  const employeeId = 2;
  const demoDate = "2026-11-27";

  await simulateTap(cardId, `${demoDate}T08:00:00.000+01:00`); // Příchod
  await simulateTap(cardId, `${demoDate}T12:00:00.000+01:00`); // Odchod na oběd
  await simulateTap(cardId, `${demoDate}T12:30:00.000+01:00`); // Příchod z oběda
  await simulateTap(cardId, `${demoDate}T16:30:00.000+01:00`); // Odchod domů

  await checkDailyHours(employeeId, demoDate);
}

runDemo().catch(console.error);