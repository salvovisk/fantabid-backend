// supabase/functions/nominate-player/index.ts

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { corsHeaders } from '../_shared/cors.ts'

Deno.serve(async (req) => {
  // This is needed for the browser to be able to make a request to the function
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    // Create a Supabase client with the SERVICE_ROLE key
    const supabaseAdmin = createClient(
      Deno.env.get("SUPABASE_URL") ?? "",
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? ""
    );

    // 1. Get the user's details from the JWT
    const userRes = await supabaseAdmin.auth.getUser(
      req.headers.get("Authorization")!.replace("Bearer ", "")
    );
    if (userRes.error) throw userRes.error;
    const user = userRes.data.user;

    // 2. Get the league_id and player_id from the request body
    const { league_id, player_id } = await req.json();
    if (!league_id || !player_id) {
      throw new Error("Missing required fields: league_id and player_id");
    }

    // 3. === SERVER-SIDE VALIDATION ===
    // Check if the user is a participant in the league
    const { data: participant, error: participantError } = await supabaseAdmin
      .from("league_participants")
      .select("user_id")
      .eq("league_id", league_id)
      .eq("user_id", user.id)
      .single();

    if (participantError || !participant) {
      return new Response(
        JSON.stringify({ error: "You are not a member of this league." }),
        {
          headers: { ...corsHeaders, "Content-Type": "application/json" },
          status: 403, // Forbidden
        }
      );
    }

    // Check if an auction is already active in this league
    const { data: activeAuction, error: auctionError } = await supabaseAdmin
      .from("auctions")
      .select("current_player_id")
      .eq("league_id", league_id)
      .single();

    if (auctionError) throw auctionError;
    if (activeAuction.current_player_id !== null) {
      return new Response(
        JSON.stringify({ error: "An auction is already in progress." }),
        {
          headers: { ...corsHeaders, "Content-Type": "application/json" },
          status: 409, // Conflict
        }
      );
    }

    // 4. Update the auction state
    const timerEndsAt = new Date(Date.now() + 10 * 1000).toISOString(); // 10 seconds from now

    const { data: newAuctionState, error: updateError } = await supabaseAdmin
      .from("auctions")
      .update({
        current_player_id: player_id,
        current_bid: 1, // Starting bid
        highest_bidder_id: null,
        auction_timer_ends_at: timerEndsAt,
        last_updated: new Date().toISOString(),
      })
      .eq("league_id", league_id)
      .select();

    if (updateError) throw updateError;

    return new Response(JSON.stringify(newAuctionState), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
      status: 200,
    });
  } catch (error) {
    return new Response(JSON.stringify({ error: error.message }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
      status: 400,
    });
  }
});
