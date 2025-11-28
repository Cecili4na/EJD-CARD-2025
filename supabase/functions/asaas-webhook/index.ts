import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

// Edge Function: Asaas Webhook
// Recebe notificações do Asaas sobre pagamentos e atualiza o banco
// Variaveis de ambiente esperadas:
// - ASAAS_WEBHOOK_SECRET (opcional, para validar assinatura)
// - SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY (obrigatorias)

const ASAAS_WEBHOOK_SECRET = Deno.env.get('ASAAS_WEBHOOK_SECRET') || ''
const SUPABASE_URL = Deno.env.get('SUPABASE_URL') || ''
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || ''

const supabaseAdmin = SUPABASE_URL && SUPABASE_SERVICE_ROLE_KEY
  ? createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    })
  : null

type AsaasEvent =
  | 'PAYMENT_CREATED'
  | 'PAYMENT_UPDATED'
  | 'PAYMENT_RECEIVED'
  | 'PAYMENT_CONFIRMED'
  | 'PAYMENT_OVERDUE'
  | 'PAYMENT_DELETED'
  | 'PAYMENT_RESTORED'
  | 'PAYMENT_REFUNDED'
  | 'PAYMENT_REFUND_FAILED'
  | 'PAYMENT_ANTICIPATED'
  | string

interface AsaasWebhookPayload {
  event?: AsaasEvent
  payment?: {
    id: string
    status?: string
    netValue?: number
    value?: number
    description?: string
    externalReference?: string
    pixTransaction?: {
      payload?: string
      encodedImage?: string
      qrCode?: string
      endToEndIdentifier?: string
    }
  }
}

async function verifyWebhookSignature(rawBody: string, signature: string | null): Promise<boolean> {
  if (!ASAAS_WEBHOOK_SECRET) return true // Se não configurou secret, aceita tudo
  if (!signature) return false

  const encoder = new TextEncoder()
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(ASAAS_WEBHOOK_SECRET),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  )
  const signatureBuffer = await crypto.subtle.sign('HMAC', key, encoder.encode(rawBody))
  const expected = Array.from(new Uint8Array(signatureBuffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')

  return signature === expected
}

export default async function handler(req: Request): Promise<Response> {
  // Webhook não precisa de CORS (é chamado pelo servidor do Asaas)
  const headers = { 'Content-Type': 'application/json' }

  if (req.method === 'OPTIONS') {
    return new Response('ok', { status: 200, headers })
  }

  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), {
      status: 405,
      headers,
    })
  }

  const rawBody = await req.text()
  const signature = req.headers.get('asaas-signature') || req.headers.get('x-asaas-signature')

  const isValid = await verifyWebhookSignature(rawBody, signature)
  if (!isValid) {
    return new Response(JSON.stringify({ error: 'Invalid signature' }), {
      status: 401,
      headers,
    })
  }

  try {
    const payload: AsaasWebhookPayload = JSON.parse(rawBody || '{}')
    
    console.log(JSON.stringify({
      source: 'asaas-webhook',
      event: payload?.event,
      status: payload?.payment?.status,
      paymentId: payload?.payment?.id,
    }))

    if (!supabaseAdmin) {
      return new Response(
        JSON.stringify({ ok: true, message: 'Webhook recebido. Supabase admin não configurado.' }),
        { status: 200, headers }
      )
    }

    const paymentId = payload?.payment?.id
    if (!paymentId) {
      return new Response(JSON.stringify({ error: 'payment.id ausente no webhook' }), {
        status: 400,
        headers,
      })
    }

    const asaasStatus = (payload.payment?.status || '').toLowerCase()
    const statusMap: Record<string, string> = {
      confirmed: 'confirmed',
      received: 'confirmed',
      pending: 'pending',
      overdue: 'failed',
      refunded: 'cancelled',
      deleted: 'cancelled',
      cancelled: 'cancelled',
    }
    const mappedStatus = statusMap[asaasStatus] || 'pending'

    // Buscar pagamento existente pelo external_id (paymentId do Asaas)
    const { data: existing, error: fetchErr } = await supabaseAdmin
      .from('pix_payments')
      .select('id, card_id, amount')
      .eq('external_id', paymentId)
      .maybeSingle()

    if (fetchErr) {
      console.error('pix_payments fetch error', fetchErr.message)
    }

    if (!existing) {
      return new Response(
        JSON.stringify({ ok: true, message: 'payment não encontrado em pix_payments' }),
        { status: 200, headers }
      )
    }

    // Atualizar status do pagamento
    const { error: updateErr } = await supabaseAdmin
      .from('pix_payments')
      .update({
        status: mappedStatus,
        webhook_data: payload,
        confirmed_at: mappedStatus === 'confirmed' ? new Date().toISOString() : null,
        updated_at: new Date().toISOString(),
      })
      .eq('external_id', paymentId)

    if (updateErr) {
      console.error('pix_payments update error', updateErr.message)
    }

    // Se confirmado, creditar saldo no cartão e registrar transação
    if (mappedStatus === 'confirmed') {
      // Buscar saldo atual do cartão
      const { data: cardRow, error: cardErr } = await supabaseAdmin
        .from('cards')
        .select('balance')
        .eq('id', existing.card_id)
        .maybeSingle()

      if (!cardErr && cardRow) {
        const currentBalance = Number(cardRow.balance || 0)
        const amountToAdd = Number(existing.amount || 0)
        const newBalance = currentBalance + amountToAdd

        // Atualizar saldo do cartão
        const { error: balanceErr } = await supabaseAdmin
          .from('cards')
          .update({ 
            balance: newBalance, 
            updated_at: new Date().toISOString() 
          })
          .eq('id', existing.card_id)

        if (balanceErr) {
          console.error('cards balance update error', balanceErr.message)
        } else {
          console.log(`Saldo atualizado: cartão ${existing.card_id}, +${amountToAdd}, novo saldo: ${newBalance}`)
        }
      }

      // Registrar transação de crédito
      const { error: txErr } = await supabaseAdmin
        .from('transactions')
        .insert({
          card_id: existing.card_id,
          amount: existing.amount,
          type: 'credit',
          description: 'Abastecimento via PIX (Asaas)',
          created_by: 'asaas_webhook',
        })

      if (txErr) {
        console.error('transactions insert error', txErr.message)
      }
    }

    return new Response(JSON.stringify({ ok: true }), { status: 200, headers })
  } catch (error: any) {
    console.error('asaas-webhook error', { message: error?.message })
    return new Response(
      JSON.stringify({ error: error?.message || 'Erro ao processar webhook' }),
      { status: 500, headers }
    )
  }
}

