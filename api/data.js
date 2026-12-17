// Bộ nhớ đệm trên Vercel: trả dữ liệu ngay, tự làm mới ngầm
const GAS_URL = "https://script.google.com/macros/s/AKfycby0PTjG5Dureb1komzO6FmZljOQ2krq6t9kypiA54scJ5SEvly6XV-lkSncZ-Q5wHdVlA/exec";
const ACTIONS = ["getTabData", "getShiftMonth"];

export default async function handler(req, res) {
  const action = String(req.query.action || "");
  if (!ACTIONS.includes(action)) {
    return res.status(400).json({ __error: "Action không hợp lệ" });
  }
  try {
    const reply = await fetch(GAS_URL + "?action=" + action);
    const data = await reply.json();
    if (data.__error) throw new Error(data.__error);
    data.fetchedAt = Date.now();
    res.setHeader("Cache-Control", "public, max-age=0, s-maxage=60, stale-while-revalidate=86400");
    return res.status(200).json(data);
  } catch (err) {
    res.setHeader("Cache-Control", "no-store");
    return res.status(502).json({ __error: err.message });
  }
}
