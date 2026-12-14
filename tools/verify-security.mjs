import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(__dirname, '..')
const BASE_URL = (process.argv[2] || process.env.API_URL || 'http://localhost:5000').replace(/\/+$/, '')

const results = []
function record(layer, check, passed, detail) {
  results.push({ layer, check, status: passed ? 'PASS' : 'FAIL', detail })
}

async function req(urlPath, options = {}) {
  const res = await fetch(`${BASE_URL}${urlPath}`, options)
  const text = await res.text()
  let json = null
  try {
    json = JSON.parse(text)
  } catch {
    // non-json response
  }
  return { status: res.status, headers: res.headers, text, json }
}

async function main() {
  console.log(`Running 10-layer security check against: ${BASE_URL}\n`)

  // 1. Layer 2: Rate Limiting headers & decrement check (run BEFORE WAF checks)
  const r1 = await req('/api/danh-muc')
  const r2 = await req('/api/danh-muc')
  const rem1 = Number(r1.headers.get('ratelimit-remaining'))
  const rem2 = Number(r2.headers.get('ratelimit-remaining'))
  const limit = Number(r1.headers.get('ratelimit-limit'))
  record(
    '2. DDoS / Rate Limit',
    'RateLimit header hoạt động & giảm dần',
    limit === 120 && Number.isFinite(rem1) && rem2 < rem1,
    `limit=${limit}, remaining: ${rem1} -> ${rem2}`
  )

  // 2. Layer 3: Strong Password Policy on /api/auth/register
  const weakPw = await req('/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ho_ten: 'Security Test',
      email: `sec_test_${Date.now()}@example.com`,
      mat_khau: '123456',
    }),
  })
  record(
    '3. Bảo vệ tài khoản',
    'Từ chối mật khẩu yếu (<13 ký tự)',
    weakPw.status === 400,
    `HTTP ${weakPw.status}: ${weakPw.json?.message || weakPw.json?.error || weakPw.text}`
  )

  // 3. Layer 4: RBAC / Least Privilege (Admin endpoints without token & with invalid token)
  const noTok = await req('/api/nguoi-dung')
  record('4. RBAC / Phân quyền', 'Chặn /api/nguoi-dung khi thiếu token', noTok.status === 401, `HTTP ${noTok.status}`)

  const badTok = await req('/api/thong-ke', {
    headers: { Authorization: 'Bearer invalid.jwt.token' },
  })
  record('4. RBAC / Phân quyền', 'Chặn /api/thong-ke khi token giả', badTok.status === 401, `HTTP ${badTok.status}`)

  // 4. Layer 9: Security Headers (helmet) & CORS evil origin
  const rootRes = await req('/')
  const hasHelmet =
    Boolean(rootRes.headers.get('content-security-policy')) &&
    rootRes.headers.get('x-content-type-options') === 'nosniff'
  record(
    '9. Headers & CORS',
    'Helmet Security Headers (CSP, nosniff)',
    hasHelmet,
    `CSP=${Boolean(rootRes.headers.get('content-security-policy'))}, nosniff=${rootRes.headers.get('x-content-type-options')}`
  )

  const evilCors = await req('/', { headers: { Origin: 'https://evil-attacker.example.com' } })
  record('9. Headers & CORS', 'Chặn Origin lạ (CORS)', evilCors.status === 403, `HTTP ${evilCors.status}`)

  // 5. Layer 9 (static): Check mixed content http:// (non-localhost) in frontend/src and index.html
  const feFiles = []
  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (/\.(js|jsx|html|css)$/i.test(entry.name)) feFiles.push(full)
    }
  }
  walk(path.join(REPO_ROOT, 'frontend/src'))
  feFiles.push(path.join(REPO_ROOT, 'frontend/index.html'))

  const mixedHits = []
  for (const f of feFiles) {
    const content = fs.readFileSync(f, 'utf8')
    const matches = content.match(/http:\/\/(?!localhost|127\.0\.0\.1|www\.w3\.org)[A-Za-z0-9.-]+/g)
    if (matches) mixedHits.push(`${path.relative(REPO_ROOT, f)}: ${matches.join(', ')}`)
  }
  record(
    '9. Mixed Content',
    'Không có URL http:// cứng ngoài localhost',
    mixedHits.length === 0,
    mixedHits.length === 0 ? '0 mixed-content URLs' : mixedHits.join(' | ')
  )

  // 6. Layer 8: Security Policy & Privacy route present
  const hasPolicyDoc = fs.existsSync(path.join(REPO_ROOT, 'SECURITY.md'))
  const appJsx = fs.readFileSync(path.join(REPO_ROOT, 'frontend/src/App.jsx'), 'utf8')
  const hasPrivacyRoute = appJsx.includes('/chinh-sach-bao-mat')
  record(
    '8. Chính sách bảo mật',
    'Có SECURITY.md & route /chinh-sach-bao-mat',
    hasPolicyDoc && hasPrivacyRoute,
    `SECURITY.md=${hasPolicyDoc}, route=${hasPrivacyRoute}`
  )

  // 7. Layer 1: WAF (XSS, SQLi, Path Traversal) - run LAST (5 violations within 15m triggers IP ban)
  const xss = await req('/api/san-pham/search?q=' + encodeURIComponent('<script>alert(1)</script>'))
  record('1. WAF', 'Chặn XSS (<script>)', xss.status === 403, `HTTP ${xss.status}: ${xss.json?.message || xss.text}`)

  const sqli = await req('/api/san-pham/search?q=' + encodeURIComponent("' UNION SELECT * FROM NguoiDung --"))
  record('1. WAF', 'Chặn SQLi (UNION SELECT)', sqli.status === 403, `HTTP ${sqli.status}: ${sqli.json?.message || sqli.text}`)

  const traversal = await req('/api/san-pham/search?q=' + encodeURIComponent('../../../../etc/passwd'))
  record('1. WAF', 'Chặn Path Traversal (../../)', traversal.status === 403, `HTTP ${traversal.status}: ${traversal.json?.message || traversal.text}`)

  console.table(results)
  const failed = results.filter((r) => r.status !== 'PASS')
  if (failed.length > 0) {
    process.exitCode = 1
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
