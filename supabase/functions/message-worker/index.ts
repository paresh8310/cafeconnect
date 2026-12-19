import { withSupabase } from 'npm:@supabase/server@1'

type MessageKind = 'welcome' | 'birthday' | 'winback'

type ClaimedMessage = {
  message_id: string
  kind: MessageKind
  mobile: string
  template_vars: string[]
  attempts: number
  marketing_consent: boolean
}

const token = Deno.env.get('WHATSAPP_ACCESS_TOKEN')
const phoneNumberId = Deno.env.get('WHATSAPP_PHONE_NUMBER_ID')
const apiVersion = Deno.env.get('WHATSAPP_API_VERSION') ?? 'v27.0'
const templateLanguage = Deno.env.get('WHATSAPP_TEMPLATE_LANGUAGE') ?? 'en'
const templateNames: Record<MessageKind, string> = {
  welcome: Deno.env.get('WHATSAPP_WELCOME_TEMPLATE') ?? 'cafeconnect_welcome',
  birthday: Deno.env.get('WHATSAPP_BIRTHDAY_TEMPLATE') ?? 'cafeconnect_birthday',
  winback: Deno.env.get('WHATSAPP_WINBACK_TEMPLATE') ?? 'cafeconnect_winback',
}

async function sendTemplate(message: ClaimedMessage): Promise<{ ok: true } | { ok: false; error: string }> {
  const vars = Array.isArray(message.template_vars) ? message.template_vars : []
  if (vars.length !== 4) {
    return { ok: false, error: 'Message template data is not valid.' }
  }

  const body = {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: message.mobile.replace(/^\+/, ''),
    type: 'template',
    template: {
      name: templateNames[message.kind],
      language: { code: templateLanguage },
      components: [
        {
          type: 'body',
          parameters: vars.map((text) => ({ type: 'text', text: String(text) })),
        },
      ],
    },
  }

  try {
    const response = await fetch(
      `https://graph.facebook.com/${apiVersion}/${phoneNumberId}/messages`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      },
    )

    const text = await response.text()
    let json: Record<string, unknown> = {}
    try {
      json = JSON.parse(text) as Record<string, unknown>
    } catch {
      // Keep the raw text for the error message below.
    }

    if (!response.ok) {
      const apiError = json.error as { message?: string } | undefined
      return {
        ok: false,
        error: `WhatsApp API ${response.status}: ${apiError?.message ?? text ?? 'Unknown error'}`.slice(0, 500),
      }
    }

    return { ok: true }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}

export default {
  fetch: withSupabase({ auth: 'secret' }, async (_req, ctx) => {
    const admin = ctx.supabaseAdmin

    const { data: recoveredData, error: recoverError } = await admin.rpc('recover_stuck_messages')
    if (recoverError) {
      console.error('Could not recover stuck messages:', recoverError.message)
      return Response.json({ error: recoverError.message }, { status: 500 })
    }
    const recovered = Number(recoveredData ?? 0)

    // No WhatsApp keys: leave rows pending. Do not use an attempt or fail them.
    if (!token || !phoneNumberId) {
      const { data: waitingData, error: noteError } = await admin.rpc('note_whatsapp_not_setup')
      if (noteError) {
        console.error('Could not note missing WhatsApp setup:', noteError.message)
        return Response.json({ error: noteError.message }, { status: 500 })
      }

      return Response.json({
        configured: false,
        recovered,
        waiting: Number(waitingData ?? 0),
        claimed: 0,
        sent: 0,
        retry_scheduled: 0,
        failed: 0,
        skipped_no_consent: 0,
        log_errors: 0,
      })
    }

    const { data, error } = await admin.rpc('claim_message_batch', { p_limit: 20 })
    if (error) {
      console.error('Could not claim messages:', error.message)
      return Response.json({ error: error.message }, { status: 500 })
    }

    const messages = (data ?? []) as ClaimedMessage[]
    const summary = {
      configured: true,
      recovered,
      claimed: messages.length,
      sent: 0,
      retry_scheduled: 0,
      failed: 0,
      skipped_no_consent: 0,
      log_errors: 0,
    }

    for (const message of messages) {
      const now = new Date()
      const nowIso = now.toISOString()
      let patch: Record<string, unknown>

      if (message.marketing_consent !== true) {
        // Safety check: never send an offer without clear consent.
        patch = {
          status: 'failed',
          error: 'Customer has not agreed to offers.',
          next_try_at: null,
          sending_at: null,
          sent_at: null,
          updated_at: nowIso,
        }
        summary.skipped_no_consent += 1
      } else {
        const result = await sendTemplate(message)

        if (result.ok) {
          patch = {
            status: 'sent',
            error: null,
            next_try_at: null,
            sending_at: null,
            sent_at: nowIso,
            updated_at: nowIso,
          }
          summary.sent += 1
        } else if (message.attempts >= 3) {
          patch = {
            status: 'failed',
            error: result.error,
            next_try_at: null,
            sending_at: null,
            sent_at: null,
            updated_at: nowIso,
          }
          summary.failed += 1
        } else {
          // After try 1 wait 5 minutes. After try 2 wait 30 minutes. Try 3 is the last try.
          const waitMinutes = message.attempts === 1 ? 5 : 30
          patch = {
            status: 'pending',
            error: result.error,
            next_try_at: new Date(now.getTime() + waitMinutes * 60 * 1000).toISOString(),
            sending_at: null,
            sent_at: null,
            updated_at: nowIso,
          }
          summary.retry_scheduled += 1
        }
      }

      const { error: updateError } = await admin
        .from('messages')
        .update(patch)
        .eq('id', message.message_id)

      if (updateError) {
        summary.log_errors += 1
        console.error(`Could not update message ${message.message_id}:`, updateError.message)
      }
    }

    return Response.json(summary)
  }),
}
