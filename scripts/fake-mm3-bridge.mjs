// A stand-in for the MM3-Zoho bridge, for local tests. The real bridge only talks to
// live MM3, so every real call creates a real member; point the app here instead:
//
//   node scripts/fake-mm3-bridge.mjs            # listens on http://localhost:3999
//   MM3_ENABLED=1 MM3_BRIDGE_URL=http://localhost:3999 MM3_BRIDGE_KEY=test npm run dev
//
// FAKE_MM3_409=1 makes new-mm3-member answer 409 (duplicate name + email), as MM3 can.
// FAKE_MM3_DUP_EMAIL=1 answers what the real bridge sent on Dec 18 2026 for an email MM3
// already had: HTTP 500 "New member failed" wrapping "Duplicate user found" (reason email).
// A body with "testing": true creates nothing, as the real bridge does. What the real one
// answers then isn't known yet; this one answers { testing: true }.
import http from "node:http";

const port = Number(process.env.PORT || 3999);
let next = 90000 + Math.floor(Math.random() * 9000);

http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${port}`);
  const key = url.searchParams.get("zproxy_key");
  const send = (status, body, type = "application/json") => {
    res.writeHead(status, { "Content-Type": type });
    res.end(typeof body === "string" ? body : JSON.stringify(body));
  };
  if (!key) return send(401, { error: "missing zproxy_key" });

  if (req.method === "GET" && url.pathname === "/new-member-number") {
    const n = String(next++);
    console.log("new-member-number →", n);
    return send(200, n, "text/plain");
  }
  if (req.method === "POST" && url.pathname === "/new-mm3-member") {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    let body;
    try { body = JSON.parse(raw); } catch { return send(400, { error: "body is not JSON" }); }
    console.log("new-mm3-member ←", body);
    if (!body.zoho_id || !body.member_number) return send(400, { error: "zoho_id and member_number are required" });
    if (process.env.FAKE_MM3_409 === "1") return send(409, { error: "Duplicate" });
    if (process.env.FAKE_MM3_DUP_EMAIL === "1") return send(500, { result: "error", message: "New member failed", original: JSON.stringify({ message: "Duplicate user found", reason: "email", result: "error" }) + "\n" });
    if (body.testing === true) return send(200, { testing: true });
    return send(200, { mm3_id: `FAKE-${body.member_number}`, username: `fake${body.member_number}` });
  }
  send(404, { error: "not found" });
}).listen(port, () => console.log(`Fake MM3 bridge on http://localhost:${port}`));
