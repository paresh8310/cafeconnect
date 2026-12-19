import { withSupabase } from 'npm:@supabase/server@1'

// The 9 AM job only adds rows to the messages queue. It does not call WhatsApp.
export default {
  fetch: withSupabase({ auth: 'secret' }, async (_req, ctx) => {
    const { data, error } = await ctx.supabaseAdmin.rpc('enqueue_daily_messages')
    if (error) {
      console.error('Could not enqueue daily messages:', error.message)
      return Response.json({ error: error.message }, { status: 500 })
    }

    return Response.json(data)
  }),
}
