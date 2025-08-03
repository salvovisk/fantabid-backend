import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { corsHeaders } from "../_shared/cors.ts";

Deno.serve(async (req) => {
  // Handle CORS preflight requests
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    // Create an admin client to bypass RLS
    const supabaseAdmin = createClient(
      Deno.env.get("SUPABASE_URL") ?? "",
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
      {
        auth: {
          autoRefreshToken: false,
          persistSession: false,
        },
      }
    );

    // 1. Get the authenticated user from the request headers
    const authHeader = req.headers.get("Authorization")!;
    const {
      data: { user },
      error: userError,
    } = await supabaseAdmin.auth.getUser(authHeader.replace("Bearer ", ""));
    if (userError) {
      throw new Response(JSON.stringify({ error: "Authentication failed" }), {
        status: 401,
      });
    }

    // 2. Get the league name from the request body
    const { name } = await req.json();
    if (!name) {
      throw new Error("League name is required.");
    }

    // 3. Generate a unique, user-friendly invite code
    const inviteCode = Math.random().toString(36).substring(2, 8).toUpperCase();

    // --- Database Operations ---
    // All of these actions must succeed. In a more advanced setup, you would wrap
    // these calls in a single database transaction using an RPC function.
    // For now, we execute them sequentially.

    // 4. Create the new league row
    const { data: league, error: leagueError } = await supabaseAdmin
      .from("leagues")
      .insert({
        name: name,
        admin_id: user.id,
        invite_code: inviteCode,
      })
      .select() // This returns the newly created league object
      .single();

    if (leagueError) throw leagueError;

    // 5. Add the creator as the first participant
    const { error: participantError } = await supabaseAdmin
      .from("league_participants")
      .insert({
        league_id: league.id,
        user_id: user.id,
      });

    if (participantError) throw participantError;

    // 6. Create the user's team for this league with starting credits
    const STARTING_CREDITS = 250; // Define your league's starting credits
    const { error: teamError } = await supabaseAdmin.from("teams").insert({
      league_id: league.id,
      user_id: user.id,
      credits_remaining: STARTING_CREDITS,
    });

    if (teamError) throw teamError;

    // 7. Initialize the live auction state for the new league
    const { error: auctionError } = await supabaseAdmin
      .from("auctions")
      .insert({
        league_id: league.id,
      });

    if (auctionError) throw auctionError;

    // 8. Return the new league data to the client
    return new Response(JSON.stringify(league), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
      status: 200,
    });
  } catch (error) {
    // Catch any errors and return a standard error response
    return new Response(JSON.stringify({ error: error.message }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
      status: 400,
    });
  }
});
