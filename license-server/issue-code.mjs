const base = process.env.LICENSE_SERVER_URL || 'http://localhost:8787';
const key = process.env.LICENSE_ADMIN_KEY;
const kind = process.argv[2] === 'paid' ? 'paid' : 'trial';
const days = Number(process.argv[3] || (kind === 'trial' ? 7 : 365));
if (!key) throw new Error('Set LICENSE_ADMIN_KEY before issuing a trial code.');
const response = await fetch(`${base}/v1/admin/codes`, {
  method: 'POST', headers: { 'content-type': 'application/json', 'x-admin-key': key },
  body: JSON.stringify({ kind, days }),
});
const result = await response.json();
if (!response.ok) throw new Error(result.error || `Server returned ${response.status}`);
console.log(`${result.kind} code (${result.days} days): ${result.code}`);
