import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

// Edge Function: Asaas PIX Checkout
// Cria cliente e pagamento PIX no Asaas e retorna copia-e-cola/QR
// Variaveis de ambiente esperadas:
// - ASAAS_API_KEY (obrigatoria)
// - ASAAS_API_URL (opcional, default sandbox)
// - EDGE_ALLOWED_ORIGINS (opcional, CSV de origens)
// - EDGE_PIX_SECRET (opcional, header x-edge-secret)
// - SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY (opcional, para registrar em pix_payments)

const ASAAS_API_KEY = Deno.env.get('ASAAS_API_KEY') || ''
const ASAAS_API_URL = Deno.env.get('ASAAS_API_URL') || 'https://sandbox.asaas.com/api/v3'
const EDGE_ALLOWED_ORIGINS = (Deno.env.get('EDGE_ALLOWED_ORIGINS') || 'http://localhost:3000,http://localhost:5173')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean)
const EDGE_PIX_SECRET = Deno.env.get('EDGE_PIX_SECRET') || ''
const SUPABASE_URL = Deno.env.get('SUPABASE_URL') || Deno.env.get('VITE_SUPABASE_URL') || ''
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || ''
const supabaseAdmin = SUPABASE_URL && SUPABASE_SERVICE_ROLE_KEY
  ? createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    })
  : null

const corsHeaders = (origin: string | null) => ({
  'Access-Control-Allow-Origin': origin || '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, x-edge-secret',
})

interface InputPayload {
  name: string
  email?: string
  cpfCnpj: string
  phone?: string
  amount: number
  description?: string
  cardId?: string
  userId?: string
}

function assertEdgeSecret(req: Request) {
  if (!EDGE_PIX_SECRET) return
  const provided = req.headers.get('x-edge-secret') || ''
  if (provided !== EDGE_PIX_SECRET) {
    throw new Error('Unauthorized: missing or invalid x-edge-secret')
  }
}

async function createAsaasCustomer(
  body: { name: string; email?: string; cpfCnpj: string; phone?: string },
  idempotencyKey: string
) {
  const res = await fetch(`${ASAAS_API_URL}/customers`, {
    method: 'POST',
    headers: {
      accept: 'application/json',
      'content-type': 'application/json',
      access_token: ASAAS_API_KEY,
      'X-Idempotency-Key': idempotencyKey,
    },
    body: JSON.stringify(body),
  })
  if (!res.ok) {
    const err = await res.json().catch(() => ({}))
    throw new Error(err?.errors?.[0]?.description || err?.message || 'Erro ao criar cliente Asaas')
  }
  return res.json()
}

async function createAsaasPayment(body: any, idempotencyKey: string) {
  const res = await fetch(`${ASAAS_API_URL}/payments`, {
    method: 'POST',
    headers: {
      accept: 'application/json',
      'content-type': 'application/json',
      access_token: ASAAS_API_KEY,
      'X-Idempotency-Key': idempotencyKey,
    },
    body: JSON.stringify(body),
  })
  if (!res.ok) {
    const err = await res.json().catch(() => ({}))
    throw new Error(err?.errors?.[0]?.description || err?.message || 'Erro ao criar pagamento Asaas')
  }
  return res.json()
}

async function fetchPixQrCode(paymentId: string) {
  const attempts = [
    { endpoint: `${ASAAS_API_URL}/pix/qrCodes`, body: { payment: paymentId } },
    { endpoint: `${ASAAS_API_URL}/pix/qrCodes`, body: { paymentId } },
    { endpoint: `${ASAAS_API_URL}/payments/${paymentId}/pixQrCode`, body: {} },
  ]
  for (const attempt of attempts) {
    try {
      const res = await fetch(attempt.endpoint, {
        method: 'POST',
        headers: {
          accept: 'application/json',
          'content-type': 'application/json',
          access_token: ASAAS_API_KEY,
        },
        body: Object.keys(attempt.body).length ? JSON.stringify(attempt.body) : undefined,
      })
      if (!res.ok) continue
      const data = await res.json()
      if (data?.payload || data?.encodedImage || data?.qrCode) {
        return data
      }
    } catch (_e) {
      // tenta proxima
    }
  }
  return null
}

export default async function handler(req: Request): Promise<Response> {
  const origin = req.headers.get('origin')
  const allowedOrigin = origin && EDGE_ALLOWED_ORIGINS.includes(origin) ? origin : origin ? '' : '*'

  if (req.method === 'OPTIONS') {
    return new Response('ok', { status: 200, headers: corsHeaders(allowedOrigin) })
  }

  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), {
      status: 405,
      headers: { ...corsHeaders(allowedOrigin), 'Content-Type': 'application/json' },
    })
  }

  if (!ASAAS_API_KEY) {
    return new Response(JSON.stringify({ error: 'ASAAS_API_KEY nao configurada' }), {
      status: 500,
      headers: { ...corsHeaders(allowedOrigin), 'Content-Type': 'application/json' },
    })
  }

  try {
    assertEdgeSecret(req)

    const body: InputPayload = await req.json()
    const name = (body.name || '').trim()
    const email = (body.email || '').trim().toLowerCase()
    const phone = (body.phone || '').trim()
    const amount = Number(body.amount || 0)
    const cpfCnpj = String(body.cpfCnpj || '').replace(/\D/g, '')

    if (!name || !cpfCnpj || !(cpfCnpj.length === 11 || cpfCnpj.length === 14) || amount <= 0) {
      return new Response(JSON.stringify({ error: 'Dados invalidos (nome, CPF/CNPJ e valor sao obrigatorios)' }), {
        status: 400,
        headers: { ...corsHeaders(allowedOrigin), 'Content-Type': 'application/json' },
      })
    }

    const custIdempotency = `cust:${cpfCnpj}:${email || 'no-email'}`
    const customer = await createAsaasCustomer(
      { name, email: email || undefined, cpfCnpj, phone: phone || undefined },
      custIdempotency
    )

    const payIdempotency = `pay:${customer.id}:${amount}:${body.description || 'pix'}`
    const payment = await createAsaasPayment(
      {
        customer: customer.id,
        billingType: 'PIX',
        value: amount,
        description: body.description || 'Pagamento PIX',
        dueDate: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
        externalReference: body.description || undefined,
      },
      payIdempotency
    )

    let pixCopyPasteKey =
      payment?.pixCopyPasteKey ||
      payment?.payload ||
      payment?.pixTransaction?.payload ||
      ''
    let pixQrCodeImage =
      payment?.pixQrCodeImage ||
      payment?.encodedImage ||
      payment?.qrCode ||
      payment?.pixTransaction?.encodedImage ||
      payment?.pixTransaction?.qrCode ||
      ''

    if (!pixCopyPasteKey || !pixQrCodeImage) {
      const extra = await fetchPixQrCode(payment.id)
      if (extra) {
        pixCopyPasteKey = pixCopyPasteKey || extra.payload || ''
        pixQrCodeImage = pixQrCodeImage || extra.encodedImage || extra.qrCode || ''
      }
    }

    if (supabaseAdmin && body.cardId) {
      try {
        await supabaseAdmin.from('pix_payments').insert({
          card_id: body.cardId,
          amount,
          pix_code: pixCopyPasteKey,
          qr_code_url: pixQrCodeImage,
          status: payment.status || 'pending',
          payment_method: 'asaas',
          external_id: payment.id,
          webhook_data: payment,
          created_by: body.userId || 'pix_edge',
        })
      } catch (e) {
        console.error('pix_payments insert error', (e as Error)?.message)
      }
    }

    return new Response(
      JSON.stringify({
        paymentId: payment.id,
        status: payment.status,
        charges: {
          pixCopyPasteKey,
          pixQrCodeImage,
          payload: payment.payload || payment.pixTransaction?.payload,
          encodedImage: payment.encodedImage || payment.pixTransaction?.encodedImage,
        },
        raw: payment,
      }),
      { status: 201, headers: { ...corsHeaders(allowedOrigin), 'Content-Type': 'application/json' } }
    )
  } catch (err: any) {
    console.error('asaas-pix error', err?.message || err)
    return new Response(JSON.stringify({ error: err?.message || 'Erro inesperado' }), {
      status: 500,
      headers: { ...corsHeaders(allowedOrigin), 'Content-Type': 'application/json' },
    })
  }
}
