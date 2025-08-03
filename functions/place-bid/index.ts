// supabase/functions/place-bid/index.ts

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { corsHeaders } from "../_shared/cors.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const supabaseAdmin = createClient(
      Deno.env.get("SUPABASE_URL") ?? "",
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? ""
    );

    // 1. Authenticate the user
    const userRes = await supabaseAdmin.auth.getUser(
      req.headers.get("Authorization")!.replace("Bearer ", "")
    );
    if (userRes.error) throw userRes.error;
    const user = userRes.data.user;

    // 2. Get the league_id from the request body
    const { league_id } = await req.json();
    if (!league_id) throw new Error("Missing required field: league_id");

    // 3. === SERVER-SIDE VALIDATION ===
    // Get current auction state and bidder's team info in parallel
    const [auctionRes, teamRes] = await Promise.all([
      supabaseAdmin
        .from("auctions")
        .select("*")
        .eq("league_id", league_id)
        .single(),
      supabaseAdmin
        .from("teams")
        .select("credits_remaining")
        .eq("league_id", league_id)
        .eq("user_id", user.id)
        .single(),
    ]);

    if (auctionRes.error) throw new Error("Auction not found.");
    if (teamRes.error)
      throw new Error("You do not have a team in this league.");

    const auction = auctionRes.data;
    const team = teamRes.data;

    // Check if the auction has expired
    if (new Date() > new Date(auction.auction_timer_ends_at)) {
      return new Response(JSON.stringify({ error: "The auction has ended." }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
        status: 409, // Conflict
      });
    }

    // Check if the bidder is already the highest bidder
    if (auction.highest_bidder_id === user.id) {
      return new Response(
        JSON.stringify({ error: "You are already the highest bidder." }),
        {
          headers: { ...corsHeaders, "Content-Type": "application/json" },
          status: 409, // Conflict
        }
      );
    }

    // Check if the user has enough credits
    const newBidAmount = auction.current_bid + 1;
    if (team.credits_remaining < newBidAmount) {
      return new Response(
        JSON.stringify({
          error: "You do not have enough credits for this bid.",
        }),
        {
          headers: { ...corsHeaders, "Content-Type": "application/json" },
          status: 403, // Forbidden
        }
      );
    }

    // 4. All checks passed. Update the auction state.
    const newTimerEndsAt = new Date(Date.now() + 10 * 1000).toISOString(); // Reset timer

    const { data: updatedAuction, error: updateError } = await supabaseAdmin
      .from("auctions")
      .update({
        current_bid: newBidAmount,
        highest_bidder_id: user.id,
        auction_timer_ends_at: newTimerEndsAt, // Reset the timer!
        last_updated: new Date().toISOString(),
      })
      .eq("league_id", league_id)
      .select();

    if (updateError) throw updateError;

    return new Response(JSON.stringify(updatedAuction), {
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
