const { PrismaClient } = require('@prisma/client')
require('dotenv').config()

function withPoolParams(rawUrl) {
  const poolLimit = Math.max(parseInt(process.env.DB_POOL_LIMIT || '30', 10) || 30, 5)
  const sep = rawUrl.includes('?') ? '&' : '?'
  const extra = []
  const needsSsl = process.env.DB_SSL === 'true' || /tidbcloud\.com/i.test(rawUrl)
  if (needsSsl && !/[?&]sslaccept=/i.test(rawUrl)) extra.push('sslaccept=strict')
  if (!/[?&]connection_limit=/i.test(rawUrl)) extra.push(`connection_limit=${poolLimit}`)
  if (!/[?&]pool_timeout=/i.test(rawUrl)) extra.push('pool_timeout=20')
  return extra.length ? `${rawUrl}${sep}${extra.join('&')}` : rawUrl
}

function buildDatabaseUrl() {
  if (process.env.DATABASE_URL && process.env.DATABASE_URL.trim()) {
    return withPoolParams(process.env.DATABASE_URL.trim())
  }
  const host = process.env.DB_HOST || '127.0.0.1'
  const port = process.env.DB_PORT || '3306'
  const db = process.env.DB_NAME || 'AetherPlant'
  const user = encodeURIComponent(process.env.DB_USER || 'root')
  const pass = process.env.DB_PASSWORD ? `:${encodeURIComponent(process.env.DB_PASSWORD)}` : ''
  const ssl = process.env.DB_SSL === 'true' ? '?sslaccept=strict' : ''
  return withPoolParams(`mysql://${user}${pass}@${host}:${port}/${db}${ssl}`)
}

const databaseUrl = buildDatabaseUrl()
if (!process.env.DATABASE_URL) {
  process.env.DATABASE_URL = databaseUrl
}

const prisma = new PrismaClient({
  datasources: {
    db: { url: databaseUrl },
  },
})

function prepareNamedSql(sqlString, params = {}) {
  const values = []
  let out = ''
  let inSingleQuote = false

  for (let i = 0; i < sqlString.length; i++) {
    const ch = sqlString[i]
    if (ch === "'") {
      if (inSingleQuote && sqlString[i + 1] === "'") {
        out += "''"
        i++
        continue
      }
      inSingleQuote = !inSingleQuote
      out += ch
      continue
    }

    if (!inSingleQuote && ch === '@' && sqlString[i + 1] !== '@') {
      const match = sqlString.slice(i + 1).match(/^[A-Za-z_][A-Za-z0-9_]*/)
      if (match) {
        const key = match[0]
        if (Object.prototype.hasOwnProperty.call(params, key)) {
          let val = params[key]
          if (val === undefined) val = null
          values.push(val)
          out += '?'
          i += key.length
          continue
        }
      }
    }

    out += ch
  }

  return { sql: out, values }
}

async function query(sqlString, params = {}) {
  const { sql: preparedSql, values } = prepareNamedSql(sqlString, params)
  const trimmed = preparedSql.trim().toUpperCase()
  const isSelect = trimmed.startsWith('SELECT') || trimmed.startsWith('WITH') || trimmed.startsWith('SHOW')

  if (isSelect) {
    const rows = await prisma.$queryRawUnsafe(preparedSql, ...values)
    const normalized = rows.map((row) => {
      const out = {}
      for (const [k, v] of Object.entries(row)) {
        out[k] = typeof v === 'bigint' ? Number(v) : v
      }
      return out
    })
    return { recordset: normalized, rowsAffected: [normalized.length], insertId: null }
  }

  if (trimmed.startsWith('INSERT')) {
    const { affected, insertId } = await prisma.$transaction(async (tx) => {
      const count = await tx.$executeRawUnsafe(preparedSql, ...values)
      const rows = await tx.$queryRawUnsafe('SELECT LAST_INSERT_ID() AS id')
      const rawId = rows?.[0]?.id
      const parsedId = rawId !== undefined && rawId !== null ? Number(rawId) : null
      return {
        affected: Number(count) || 0,
        insertId: Number.isFinite(parsedId) && parsedId > 0 ? parsedId : null,
      }
    })
    return { recordset: [], rowsAffected: [affected], insertId }
  }

  const affected = await prisma.$executeRawUnsafe(preparedSql, ...values)
  return { recordset: [], rowsAffected: [Number(affected) || 0], insertId: null }
}

module.exports = { prisma, query, buildDatabaseUrl }
